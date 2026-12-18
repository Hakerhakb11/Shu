"""Модульные тесты слоя приложений (CartService)."""

from decimal import Decimal

import pytest

from app.application.services import CartService
from app.domain.exceptions import (
    CartLimitExceededError,
    CartStorageUnavailableError,
    InsufficientStockError,
    ItemNotFoundInCatalogError,
    ItemNotInCartError,
    ItemUnavailableError,
)
from app.domain.models import CatalogItemSnapshot, UnavailableReason
from tests.conftest import FakeCatalogClient, InMemoryCartRepository


def _snapshot(
    item_id: int,
    *,
    title: str = "Тестовая книга",
    author: str = "Автор",
    price: str = "500.00",
    status: str = "APPROVED",
    stock: int = 10,
    available: bool = True,
) -> CatalogItemSnapshot:
    return CatalogItemSnapshot(
        id=item_id,
        title=title,
        author=author,
        price=Decimal(price),
        image_url=None,
        status=status,
        stock=stock,
        available=available,
    )


@pytest.mark.asyncio
async def test_get_cart_empty_skips_catalog_call(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    cart = await cart_service.get_cart("user-empty")

    assert cart.user_id == "user-empty"
    assert cart.items == []
    assert cart.total_price == Decimal("0.00")
    assert cart.has_unavailable_items is False
    assert fake_catalog.called_with == []


@pytest.mark.asyncio
async def test_add_and_get_cart_with_deleted_item(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[10] = _snapshot(
        10,
        title="Мастер и Маргарита",
        author="Михаил Булгаков",
        price="750.00",
        stock=4,
    )
    fake_catalog.snapshots[999] = _snapshot(999, stock=3)

    res1 = await cart_service.add_item("user-1", item_id=10, quantity=2)
    res2 = await cart_service.add_item("user-1", item_id=999, quantity=1)
    assert res1.quantity == 2
    assert res2.quantity == 1

    # Имитируем удаление книги продавцом после добавления в корзину
    del fake_catalog.snapshots[999]

    cart = await cart_service.get_cart("user-1")
    assert len(cart.items) == 2
    assert cart.total_price == Decimal("1500.00")
    assert cart.has_unavailable_items is True

    deleted_item = next(item for item in cart.items if item.item_id == 999)
    assert deleted_item.available is False
    assert deleted_item.unavailable_reason == UnavailableReason.DELETED
    assert deleted_item.message == "Товар недоступен"


@pytest.mark.asyncio
async def test_add_item_missing_in_catalog_raises_error(cart_service: CartService) -> None:
    with pytest.raises(ItemNotFoundInCatalogError):
        await cart_service.add_item("user-1", item_id=404, quantity=1)


@pytest.mark.asyncio
async def test_add_item_not_approved_raises_error(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[15] = _snapshot(15, status="PENDING", stock=5, available=False)
    with pytest.raises(ItemUnavailableError):
        await cart_service.add_item("user-1", item_id=15, quantity=1)


@pytest.mark.asyncio
async def test_add_item_out_of_stock_raises_error(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[16] = _snapshot(16, status="APPROVED", stock=0, available=False)
    with pytest.raises(InsufficientStockError) as exc_info:
        await cart_service.add_item("user-1", item_id=16, quantity=1)
    assert exc_info.value.error_code == "OUT_OF_STOCK"
    assert exc_info.value.available_stock == 0


@pytest.mark.asyncio
async def test_add_item_exceeding_stock_raises_error_without_mutation(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
    fake_repo: InMemoryCartRepository,
) -> None:
    fake_catalog.snapshots[17] = _snapshot(17, stock=2)
    await cart_service.add_item("user-1", item_id=17, quantity=2)

    with pytest.raises(InsufficientStockError) as exc_info:
        await cart_service.add_item("user-1", item_id=17, quantity=1)

    assert exc_info.value.error_code == "INSUFFICIENT_STOCK"
    assert exc_info.value.available_stock == 2
    assert await fake_repo.get_item_quantity("user-1", 17) == 2


@pytest.mark.asyncio
async def test_add_item_exceeding_both_stock_and_limit_prefers_stock_bound(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[18] = _snapshot(18, stock=50)
    await cart_service.add_item("user-1", item_id=18, quantity=40)

    with pytest.raises(InsufficientStockError) as exc_info:
        await cart_service.add_item("user-1", item_id=18, quantity=70)

    assert exc_info.value.error_code == "INSUFFICIENT_STOCK"
    assert exc_info.value.available_stock == 50


@pytest.mark.asyncio
async def test_add_item_exceeding_limit_raises_error(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[10] = _snapshot(10, stock=200)
    await cart_service.add_item("user-1", item_id=10, quantity=90)
    with pytest.raises(CartLimitExceededError):
        await cart_service.add_item("user-1", item_id=10, quantity=15)


@pytest.mark.asyncio
async def test_remove_item_decrement_and_full_delete(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
) -> None:
    fake_catalog.snapshots[10] = _snapshot(10, stock=10)
    await cart_service.add_item("user-1", item_id=10, quantity=3)

    after_dec = await cart_service.remove_item("user-1", item_id=10, quantity=1)
    assert after_dec.quantity == 2

    after_del = await cart_service.remove_item("user-1", item_id=10)
    assert after_del.quantity == 0

    with pytest.raises(ItemNotInCartError):
        await cart_service.remove_item("user-1", item_id=10)


@pytest.mark.asyncio
async def test_clear_cart(
    cart_service: CartService,
    fake_catalog: FakeCatalogClient,
    fake_repo: InMemoryCartRepository,
) -> None:
    fake_catalog.snapshots[1] = _snapshot(1, stock=10)
    await cart_service.add_item("user-1", item_id=1, quantity=2)
    await cart_service.clear_cart("user-1")
    assert await fake_repo.get_items("user-1") == {}


@pytest.mark.asyncio
async def test_health_check_fails_when_redis_down(
    cart_service: CartService,
    fake_repo: InMemoryCartRepository,
) -> None:
    fake_repo.is_healthy = False
    with pytest.raises(CartStorageUnavailableError):
        await cart_service.check_health()
