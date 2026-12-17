"""Модульные тесты RedisCartRepository с имитацией поведения Redis и Lua-скриптов."""

import pytest
from redis.exceptions import RedisError

from app.domain.exceptions import CartStorageUnavailableError
from app.infrastructure.repositories.cart_repository import (
    _DECREMENT_OR_REMOVE_ITEM_LUA,
    _INCREMENT_ITEM_LUA,
    RedisCartRepository,
)


class FakeRedisClient:
    """Лёгкая in-memory заглушка Redis с поддержкой Lua-скриптов корзины."""

    def __init__(self) -> None:
        self.hashes: dict[str, dict[str, str]] = {}
        self.ttls: dict[str, int] = {}
        self.should_fail: bool = False
        self.eval_calls: list[tuple[str, tuple[object, ...]]] = []

    async def hgetall(self, key: str) -> dict[str, str]:
        if self.should_fail:
            raise RedisError("connection error")
        return dict(self.hashes.get(key, {}))

    async def hget(self, key: str, field: str) -> str | None:
        if self.should_fail:
            raise RedisError("connection error")
        return self.hashes.get(key, {}).get(field)

    async def delete(self, key: str) -> int:
        if self.should_fail:
            raise RedisError("connection error")
        existed = key in self.hashes
        self.hashes.pop(key, None)
        self.ttls.pop(key, None)
        return 1 if existed else 0

    async def ping(self) -> bool:
        if self.should_fail:
            raise RedisError("connection error")
        return True

    async def eval(self, script: str, numkeys: int, *keys_and_args: object) -> list[int]:
        if self.should_fail:
            raise RedisError("connection error")
        self.eval_calls.append((script, keys_and_args))
        assert numkeys == 1
        key = str(keys_and_args[0])
        field = str(keys_and_args[1])

        if script == _INCREMENT_ITEM_LUA:
            delta = int(str(keys_and_args[2]))
            max_qty = int(str(keys_and_args[3]))
            ttl = int(str(keys_and_args[4]))

            bucket = self.hashes.get(key, {})
            current = int(bucket[field]) if field in bucket else 0
            if current < 0:
                current = 0
            new_qty = current + delta
            if max_qty > 0 and new_qty > max_qty:
                return [0, current]
            self.hashes.setdefault(key, {})[field] = str(new_qty)
            self.ttls[key] = ttl
            return [1, new_qty]

        if script == _DECREMENT_OR_REMOVE_ITEM_LUA:
            delta = int(str(keys_and_args[2]))
            ttl = int(str(keys_and_args[3]))

            bucket = self.hashes.get(key)
            if not bucket or field not in bucket:
                return [0, 0]
            current = int(bucket[field])
            if current <= 0:
                del bucket[field]
                if bucket:
                    self.ttls[key] = ttl
                return [0, 0]
            if delta <= 0 or current - delta <= 0:
                del bucket[field]
                if bucket:
                    self.ttls[key] = ttl
                else:
                    self.hashes.pop(key, None)
                return [1, 0]
            new_qty = current - delta
            bucket[field] = str(new_qty)
            self.ttls[key] = ttl
            return [1, new_qty]

        raise AssertionError("Unexpected Lua script")


@pytest.mark.asyncio
async def test_increment_item_enforces_limit_and_refreshes_ttl() -> None:
    redis = FakeRedisClient()
    repo = RedisCartRepository(redis_client=redis, cart_ttl_seconds=3600)  # type: ignore[arg-type]

    applied, qty = await repo.increment_item("u1", 10, delta=2, max_quantity=3)
    assert (applied, qty) == (True, 2)
    assert redis.ttls["cart:u1"] == 3600

    # Превышает max_quantity=3 -> Redis не меняется
    applied_over, current_qty = await repo.increment_item("u1", 10, delta=2, max_quantity=3)
    assert (applied_over, current_qty) == (False, 2)
    assert await repo.get_item_quantity("u1", 10) == 2


@pytest.mark.asyncio
async def test_decrement_and_remove_item_refreshes_ttl() -> None:
    redis = FakeRedisClient()
    repo = RedisCartRepository(redis_client=redis, cart_ttl_seconds=7200)  # type: ignore[arg-type]

    await repo.increment_item("u1", 10, delta=3, max_quantity=10)
    await repo.increment_item("u1", 20, delta=1, max_quantity=10)
    redis.ttls["cart:u1"] = 100

    existed, rem = await repo.decrement_or_remove_item("u1", 10, quantity=1)
    assert (existed, rem) == (True, 2)
    assert redis.ttls["cart:u1"] == 7200

    # Удаляем позицию 20 целиком -> позиция 10 остаётся, TTL обновляется
    redis.ttls["cart:u1"] = 50
    removed = await repo.remove_item("u1", 20)
    assert removed is True
    assert redis.ttls["cart:u1"] == 7200

    # Повторное удаление отсутствующего товара
    existed_missing, rem_missing = await repo.decrement_or_remove_item("u1", 20, quantity=1)
    assert (existed_missing, rem_missing) == (False, 0)


@pytest.mark.asyncio
async def test_get_items_skips_corrupted_entries_and_maps_redis_errors() -> None:
    redis = FakeRedisClient()
    redis.hashes["cart:u1"] = {"10": "2", "bad": "1", "0": "3", "11": "-1"}
    repo = RedisCartRepository(redis_client=redis)  # type: ignore[arg-type]

    assert await repo.get_items("u1") == {10: 2}

    await repo.clear_cart("u1")
    assert await repo.get_items("u1") == {}

    redis.should_fail = True
    assert await repo.ping() is False

    with pytest.raises(CartStorageUnavailableError):
        await repo.get_items("u1")
    with pytest.raises(CartStorageUnavailableError):
        await repo.increment_item("u1", 10, delta=1)
    with pytest.raises(CartStorageUnavailableError):
        await repo.decrement_or_remove_item("u1", 10, quantity=1)
    with pytest.raises(CartStorageUnavailableError):
        await repo.clear_cart("u1")
