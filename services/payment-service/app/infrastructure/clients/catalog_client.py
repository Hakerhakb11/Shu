"""HTTP client for querying and granting photo-scan access in catalog-service."""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import httpx

from app.domain.exceptions import UpstreamServiceError


@dataclass(frozen=True, slots=True)
class ScanAllowanceSnapshot:
    remaining: int
    expires_at: datetime | None


class CatalogClientProtocol(Protocol):
    """Interface for managing seller scan grants in catalog-service."""

    async def get_scan_usage(self, seller_id: str) -> list[ScanAllowanceSnapshot]:
        """Return active scan allowances for a seller."""

    async def issue_scan_grant(
        self,
        *,
        seller_id: str,
        reference: str,
        capacity: int,
        expires_at: datetime | None,
    ) -> None:
        """Issue an idempotent scan grant in catalog-service."""


class HttpCatalogClient:
    """Async HTTP client talking to catalog-service internal scan-grant endpoints."""

    def __init__(self, http_client: httpx.AsyncClient, base_url: str, timeout: float = 10.0):
        self._http_client = http_client
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    async def get_scan_usage(self, seller_id: str) -> list[ScanAllowanceSnapshot]:
        url = f"{self._base_url}/catalog/internal/scan-grants/{seller_id}"
        try:
            response = await self._http_client.get(url, timeout=self._timeout)
        except httpx.HTTPError as exc:
            raise UpstreamServiceError("Сервис каталога временно недоступен") from exc

        if response.status_code != 200:
            raise UpstreamServiceError(
                f"Не удалось проверить доступ к генерации (HTTP {response.status_code})"
            )

        items: list[ScanAllowanceSnapshot] = []
        for raw in response.json():
            raw_exp = raw.get("expires_at")
            exp = (
                datetime.fromisoformat(raw_exp.replace("Z", "+00:00"))
                if isinstance(raw_exp, str) and raw_exp
                else None
            )
            items.append(ScanAllowanceSnapshot(remaining=int(raw["remaining"]), expires_at=exp))
        return items

    async def issue_scan_grant(
        self,
        *,
        seller_id: str,
        reference: str,
        capacity: int,
        expires_at: datetime | None,
    ) -> None:
        url = f"{self._base_url}/catalog/internal/scan-grants"
        payload: dict[str, object] = {
            "seller_id": seller_id,
            "reference": reference,
            "capacity": capacity,
            "expires_at": expires_at.isoformat() if expires_at else None,
        }
        try:
            response = await self._http_client.post(url, json=payload, timeout=self._timeout)
        except httpx.HTTPError as exc:
            raise UpstreamServiceError(
                "Не удалось активировать доступ к генерации в каталоге"
            ) from exc

        if response.status_code not in (200, 201):
            raise UpstreamServiceError(
                f"Ошибка активации генерации в каталоге (HTTP {response.status_code})"
            )
