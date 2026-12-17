"""HTTP client for fetching book metadata and seller ownership from catalog-service."""

from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

import httpx

from app.domain.exceptions import BookNotFoundError, UpstreamServiceError


@dataclass(frozen=True, slots=True)
class CatalogBookSnapshot:
    """Authoritative book data retrieved from catalog-service."""

    item_id: int
    seller_id: str
    status: str
    title: str
    image_url: str | None
    price: Decimal | None
    deal_type: str | None


class CatalogClientProtocol(Protocol):
    """Interface for querying book metadata."""

    async def get_book(self, item_id: int) -> CatalogBookSnapshot:
        """Fetch book details or raise BookNotFoundError / UpstreamServiceError."""


class HttpCatalogClient:
    """Async HTTP client talking to catalog-service."""

    def __init__(self, http_client: httpx.AsyncClient, base_url: str, timeout: float = 5.0):
        self._http_client = http_client
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    async def get_book(self, item_id: int) -> CatalogBookSnapshot:
        url = f"{self._base_url}/catalog/items/{item_id}"
        try:
            response = await self._http_client.get(url, timeout=self._timeout)
        except httpx.HTTPError as exc:
            raise UpstreamServiceError("Сервис каталога временно недоступен") from exc

        if response.status_code == 404:
            raise BookNotFoundError(f"Книга #{item_id} не найдена")
        if response.status_code >= 500:
            raise UpstreamServiceError("Сервис каталога вернул ошибку")
        if response.status_code != 200:
            raise UpstreamServiceError(f"Неожиданный ответ каталога (HTTP {response.status_code})")

        payload = response.json()
        raw_price = payload.get("price")
        price = Decimal(str(raw_price)) if raw_price is not None else None
        return CatalogBookSnapshot(
            item_id=int(payload["id"]),
            seller_id=str(payload["seller_id"]),
            status=str(payload.get("status", "")),
            title=str(payload["title"]),
            image_url=payload.get("image_url"),
            price=price,
            deal_type=payload.get("deal_type"),
        )
