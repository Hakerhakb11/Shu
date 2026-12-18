"""HTTP client for reading and clearing user cart in cart-service."""

from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

import httpx

from app.domain.exceptions import UpstreamServiceError


@dataclass(frozen=True, slots=True)
class CartItemSnapshot:
    item_id: int
    quantity: int
    available: bool
    title: str | None
    author: str | None
    image_url: str | None
    unit_price: Decimal
    line_total: Decimal


@dataclass(frozen=True, slots=True)
class CartSnapshot:
    user_id: str
    items: list[CartItemSnapshot]
    total_price: Decimal
    has_unavailable_items: bool


class CartClientProtocol(Protocol):
    """Interface for fetching and clearing user cart."""

    async def get_cart(self, user_id: str) -> CartSnapshot:
        """Load enriched cart for a user."""

    async def clear_cart(self, user_id: str) -> None:
        """Clear cart items after successful payment."""


class HttpCartClient:
    """Async HTTP client talking to cart-service."""

    def __init__(self, http_client: httpx.AsyncClient, base_url: str, timeout: float = 5.0):
        self._http_client = http_client
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    async def get_cart(self, user_id: str) -> CartSnapshot:
        url = f"{self._base_url}/cart"
        try:
            response = await self._http_client.get(
                url,
                headers={"X-User-Id": user_id},
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            raise UpstreamServiceError("Сервис корзины временно недоступен") from exc

        if response.status_code != 200:
            raise UpstreamServiceError(f"Не удалось получить корзину (HTTP {response.status_code})")

        payload = response.json()
        items: list[CartItemSnapshot] = []
        for raw in payload.get("items", []):
            raw_price = raw.get("price")
            raw_line = raw.get("line_total", 0)
            items.append(
                CartItemSnapshot(
                    item_id=int(raw["item_id"]),
                    quantity=int(raw["quantity"]),
                    available=bool(raw.get("available", False)),
                    title=raw.get("title"),
                    author=raw.get("author"),
                    image_url=raw.get("image_url"),
                    unit_price=Decimal(str(raw_price))
                    if raw_price is not None
                    else Decimal("0.00"),
                    line_total=Decimal(str(raw_line)),
                )
            )
        return CartSnapshot(
            user_id=str(payload.get("user_id", user_id)),
            items=items,
            total_price=Decimal(str(payload.get("total_price", 0))),
            has_unavailable_items=bool(payload.get("has_unavailable_items", False)),
        )

    async def clear_cart(self, user_id: str) -> None:
        url = f"{self._base_url}/cart"
        try:
            response = await self._http_client.delete(
                url,
                headers={"X-User-Id": user_id},
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            raise UpstreamServiceError("Не удалось очистить корзину") from exc

        if response.status_code not in (200, 204):
            raise UpstreamServiceError(f"Ошибка очистки корзины (HTTP {response.status_code})")
