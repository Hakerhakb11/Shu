"""Async client for YooKassa REST API v3 (test-only mode supported)."""

import logging
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

import httpx

from app.domain.exceptions import GatewayNotConfiguredError, UpstreamServiceError

logger = logging.getLogger("payment-service.yookassa")


@dataclass(frozen=True, slots=True)
class YooKassaPaymentResult:
    payment_id: str
    status: str
    paid: bool
    confirmation_url: str | None
    cancellation_reason: str | None


class YooKassaClientProtocol(Protocol):
    """Interface for creating and inspecting YooKassa payments."""

    async def create_payment(
        self,
        *,
        amount: Decimal,
        description: str,
        return_url: str,
        idempotency_key: str,
        metadata: dict[str, str],
        receipt_items: list[dict[str, object]] | None = None,
    ) -> YooKassaPaymentResult:
        """Create a payment in YooKassa and return redirect confirmation_url."""

    async def get_payment(self, payment_id: str) -> YooKassaPaymentResult:
        """Fetch current payment status from YooKassa."""


class HttpYooKassaClient:
    """HTTP client talking to https://api.yookassa.ru/v3."""

    def __init__(
        self,
        http_client: httpx.AsyncClient,
        *,
        api_url: str,
        shop_id: str,
        secret_key: str,
        test_only: bool = True,
        timeout: float = 25.0,
    ) -> None:
        self._http_client = http_client
        self._api_url = api_url.rstrip("/")
        self._shop_id = shop_id.strip()
        self._secret_key = secret_key.strip()
        self._test_only = test_only
        self._timeout = timeout

    def _require_credentials(self) -> tuple[str, str]:
        if not self._shop_id or not self._secret_key:
            raise GatewayNotConfiguredError(
                "Не настроены ключи тестового магазина ЮKassa "
                "(укажите YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY в .env)"
            )
        if self._test_only and not self._secret_key.startswith("test_"):
            raise GatewayNotConfiguredError(
                "Включён только тестовый режим ЮKassa: секретный ключ должен начинаться с test_"
            )
        return self._shop_id, self._secret_key

    @staticmethod
    def _extract_error_detail(response: httpx.Response) -> str:
        try:
            payload = response.json()
        except ValueError:
            return response.text.strip()[:300] or f"HTTP {response.status_code}"

        parts: list[str] = []
        desc = payload.get("description")
        param = payload.get("parameter")
        code = payload.get("code")
        if isinstance(desc, str) and desc:
            parts.append(desc)
        if isinstance(param, str) and param:
            parts.append(f"parameter={param}")
        elif isinstance(code, str) and code:
            parts.append(f"code={code}")
        return "; ".join(parts) if parts else f"HTTP {response.status_code}"

    @staticmethod
    def _parse_payment(data: dict[str, object]) -> YooKassaPaymentResult:
        confirmation = data.get("confirmation")
        confirmation_url: str | None = None
        if isinstance(confirmation, dict):
            raw_url = confirmation.get("confirmation_url")
            if isinstance(raw_url, str) and raw_url:
                confirmation_url = raw_url

        cancellation = data.get("cancellation_details")
        cancellation_reason: str | None = None
        if isinstance(cancellation, dict):
            raw_reason = cancellation.get("reason")
            if isinstance(raw_reason, str) and raw_reason:
                cancellation_reason = raw_reason

        return YooKassaPaymentResult(
            payment_id=str(data["id"]),
            status=str(data["status"]),
            paid=bool(data.get("paid", False)),
            confirmation_url=confirmation_url,
            cancellation_reason=cancellation_reason,
        )

    async def _post_payment(
        self,
        *,
        url: str,
        body: dict[str, object],
        auth: tuple[str, str],
        idempotency_key: str,
    ) -> httpx.Response:
        try:
            return await self._http_client.post(
                url,
                json=body,
                auth=auth,
                headers={"Idempotence-Key": idempotency_key},
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            logger.warning("YooKassa POST /payments network error: %r", exc)
            raise UpstreamServiceError(
                f"Не удалось соединиться с ЮKassa ({type(exc).__name__})"
            ) from exc

    async def create_payment(
        self,
        *,
        amount: Decimal,
        description: str,
        return_url: str,
        idempotency_key: str,
        metadata: dict[str, str],
        receipt_items: list[dict[str, object]] | None = None,
    ) -> YooKassaPaymentResult:
        auth = self._require_credentials()
        url = f"{self._api_url}/payments"
        body: dict[str, object] = {
            "amount": {
                "value": f"{amount:.2f}",
                "currency": "RUB",
            },
            "capture": True,
            "confirmation": {
                "type": "redirect",
                "return_url": return_url,
            },
            "description": description[:128],
            "metadata": metadata,
        }
        response = await self._post_payment(
            url=url,
            body=body,
            auth=auth,
            idempotency_key=idempotency_key,
        )

        if response.status_code == 400 and receipt_items and "receipt" in response.text.lower():
            logger.info("YooKassa requires 54-FZ receipt; retrying with receipt items.")
            body_with_receipt = {
                **body,
                "receipt": {
                    "customer": {"email": "test@shu.local"},
                    "items": receipt_items,
                },
            }
            response = await self._post_payment(
                url=url,
                body=body_with_receipt,
                auth=auth,
                idempotency_key=f"{idempotency_key}-r",
            )

        if response.status_code in (401, 403):
            logger.warning("YooKassa auth failed (%s): %s", response.status_code, response.text)
            raise GatewayNotConfiguredError(
                "ЮKassa отклонила ключи магазина (проверьте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY)"
            )
        if response.status_code not in (200, 201):
            detail = self._extract_error_detail(response)
            logger.warning(
                "YooKassa create_payment failed (HTTP %s): %s",
                response.status_code,
                response.text,
            )
            raise UpstreamServiceError(f"Ошибка ЮKassa (HTTP {response.status_code}): {detail}")

        return self._parse_payment(response.json())

    async def get_payment(self, payment_id: str) -> YooKassaPaymentResult:
        auth = self._require_credentials()
        url = f"{self._api_url}/payments/{payment_id}"
        try:
            response = await self._http_client.get(
                url,
                auth=auth,
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            logger.warning("YooKassa GET /payments/%s network error: %r", payment_id, exc)
            raise UpstreamServiceError(
                f"Не удалось соединиться с ЮKassa ({type(exc).__name__})"
            ) from exc

        if response.status_code in (401, 403):
            raise GatewayNotConfiguredError(
                "ЮKassa отклонила ключи магазина (проверьте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY)"
            )
        if response.status_code != 200:
            detail = self._extract_error_detail(response)
            logger.warning(
                "YooKassa get_payment failed (HTTP %s): %s",
                response.status_code,
                response.text,
            )
            raise UpstreamServiceError(
                f"Не удалось проверить статус платежа (HTTP {response.status_code}): {detail}"
            )

        return self._parse_payment(response.json())
