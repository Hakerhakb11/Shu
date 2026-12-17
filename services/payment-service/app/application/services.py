"""Application service orchestrating cart checkout, scan-plan checkout, and YooKassa sync."""

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from urllib.parse import urlsplit

from app.domain.exceptions import (
    EmptyCartError,
    ForbiddenError,
    InvalidPlanError,
    OrderNotFoundError,
    UnavailableCartItemsError,
    ZeroAmountOrderError,
)
from app.infrastructure.clients.cart_client import CartClientProtocol
from app.infrastructure.clients.catalog_client import CatalogClientProtocol
from app.infrastructure.clients.yookassa_client import (
    YooKassaClientProtocol,
    YooKassaPaymentResult,
)
from app.infrastructure.db.models import OrderItemModel, OrderModel, utc_now
from app.infrastructure.repositories.payment_repository import PaymentRepository

logger = logging.getLogger("payment-service")


@dataclass(frozen=True, slots=True)
class ScanPlanSpec:
    code: str
    title: str
    price: Decimal
    uses: int
    duration_days: int | None


SCAN_PLANS: dict[str, ScanPlanSpec] = {
    "SCAN_SINGLE": ScanPlanSpec(
        code="SCAN_SINGLE",
        title="20 генераций по фото",
        price=Decimal("49.00"),
        uses=20,
        duration_days=None,
    ),
    "SCAN_MONTH": ScanPlanSpec(
        code="SCAN_MONTH",
        title="Месяц генераций по фото",
        price=Decimal("299.00"),
        uses=1000,
        duration_days=30,
    ),
}


@dataclass(frozen=True, slots=True)
class ScanAccessSummary:
    has_access: bool
    total_remaining: int
    has_monthly_subscription: bool
    subscription_expires_at: datetime | None
    plans: list[ScanPlanSpec]


class PaymentService:
    """Core business rules for creating orders, scan plans, and syncing YooKassa payments."""

    def __init__(
        self,
        repository: PaymentRepository,
        cart_client: CartClientProtocol,
        catalog_client: CatalogClientProtocol,
        yookassa_client: YooKassaClientProtocol,
        default_return_url: str = "http://localhost:3000",
    ) -> None:
        self._repo = repository
        self._cart = cart_client
        self._catalog = catalog_client
        self._yookassa = yookassa_client
        self._default_return_url = default_return_url.rstrip("/")

    def _resolve_return_base(self, return_url_base: str | None) -> str:
        if return_url_base:
            parsed = urlsplit(return_url_base.strip())
            if parsed.scheme in ("http", "https") and parsed.netloc:
                return f"{parsed.scheme}://{parsed.netloc}"
        return self._default_return_url

    @staticmethod
    def _apply_payment_result(
        order: OrderModel, result: YooKassaPaymentResult
    ) -> tuple[OrderModel, bool]:
        became_paid = False
        now = utc_now()
        if result.status == "succeeded" or result.paid:
            if order.status != "PAID":
                became_paid = True
            order.status = "PAID"
            if order.paid_at is None:
                order.paid_at = now
            order.updated_at = now
        elif result.status == "canceled":
            order.status = "CANCELED"
            order.cancellation_reason = (
                result.cancellation_reason[:255] if result.cancellation_reason else None
            )
            order.updated_at = now
        return order, became_paid

    async def _issue_scan_grant_for_order(self, order: OrderModel) -> None:
        plan = SCAN_PLANS.get(order.plan_code or "")
        if plan is None:
            return
        paid_base = order.paid_at or utc_now()
        expires_at = (
            paid_base + timedelta(days=plan.duration_days)
            if plan.duration_days is not None
            else None
        )
        await self._catalog.issue_scan_grant(
            seller_id=order.user_id,
            reference=f"payment:{order.id}",
            capacity=plan.uses,
            expires_at=expires_at,
        )

    async def fulfill_post_commit(self, order: OrderModel) -> None:
        """Perform non-transactional cleanup after order commit (e.g., clear cart)."""
        if order.order_type == "CART":
            try:
                await self._cart.clear_cart(order.user_id)
            except Exception as exc:
                logger.warning(
                    "Failed to clear cart after payment for user %s: %s", order.user_id, exc
                )

    async def create_checkout(
        self,
        *,
        user_id: str,
        return_url_base: str | None = None,
    ) -> tuple[OrderModel, bool]:
        cart = await self._cart.get_cart(user_id)
        if not cart.items:
            raise EmptyCartError("Корзина пуста — нечего оплачивать")
        if cart.has_unavailable_items or any(not item.available for item in cart.items):
            raise UnavailableCartItemsError(
                "В корзине есть недоступные позиции — удалите их или уменьшите количество"
            )
        if cart.total_price <= Decimal("0.00"):
            raise ZeroAmountOrderError(
                "Оплата через ЮKassa доступна для заказов от 0.01 ₽. "
                "Бесплатные книги можно забрать через чат с продавцом."
            )

        order_id = uuid.uuid4()
        idempotency_key = str(uuid.uuid4())
        base_url = self._resolve_return_base(return_url_base)
        return_url = f"{base_url}/?order={order_id}"
        description = f"Заказ Shu #{str(order_id)[:8]} ({len(cart.items)} поз.)"
        receipt_items: list[dict[str, object]] = [
            {
                "description": (item.title or f"Книга #{item.item_id}")[:128],
                "quantity": f"{item.quantity}.00",
                "amount": {
                    "value": f"{item.unit_price:.2f}",
                    "currency": "RUB",
                },
                "vat_code": 1,
                "payment_mode": "full_payment",
                "payment_subject": "commodity",
            }
            for item in cart.items
        ]

        yk_result = await self._yookassa.create_payment(
            amount=cart.total_price,
            description=description,
            return_url=return_url,
            idempotency_key=idempotency_key,
            metadata={"order_id": str(order_id), "user_id": user_id, "order_type": "CART"},
            receipt_items=receipt_items,
        )

        now = utc_now()
        order = OrderModel(
            id=order_id,
            user_id=user_id,
            order_type="CART",
            plan_code=None,
            status="PENDING_PAYMENT",
            total_amount=cart.total_price,
            currency="RUB",
            provider="YOOKASSA",
            provider_payment_id=yk_result.payment_id,
            confirmation_url=yk_result.confirmation_url,
            idempotency_key=idempotency_key,
            cancellation_reason=yk_result.cancellation_reason,
            created_at=now,
            updated_at=now,
            items=[
                OrderItemModel(
                    item_id=item.item_id,
                    title=item.title or f"Книга #{item.item_id}",
                    author=item.author,
                    image_url=item.image_url,
                    unit_price=item.unit_price,
                    quantity=item.quantity,
                    line_total=item.line_total,
                )
                for item in cart.items
            ],
        )
        order, became_paid = self._apply_payment_result(order, yk_result)
        saved = await self._repo.create_order(order)
        return saved, became_paid

    async def get_scan_access(self, user_id: str) -> ScanAccessSummary:
        allowances = await self._catalog.get_scan_usage(user_id)
        active = [entry for entry in allowances if entry.remaining > 0]
        total_remaining = sum(entry.remaining for entry in active)
        timed_expiries = [entry.expires_at for entry in active if entry.expires_at is not None]
        return ScanAccessSummary(
            has_access=total_remaining > 0,
            total_remaining=total_remaining,
            has_monthly_subscription=bool(timed_expiries),
            subscription_expires_at=max(timed_expiries) if timed_expiries else None,
            plans=list(SCAN_PLANS.values()),
        )

    async def create_scan_checkout(
        self,
        *,
        user_id: str,
        plan_code: str,
        return_url_base: str | None = None,
    ) -> tuple[OrderModel, bool]:
        plan = SCAN_PLANS.get(plan_code.strip().upper())
        if plan is None:
            raise InvalidPlanError("Неизвестный тариф генерации по фото")

        order_id = uuid.uuid4()
        idempotency_key = str(uuid.uuid4())
        base_url = self._resolve_return_base(return_url_base)
        return_url = f"{base_url}/?scan_order={order_id}"
        description = f"Shu: {plan.title} (#{str(order_id)[:8]})"
        receipt_items: list[dict[str, object]] = [
            {
                "description": plan.title[:128],
                "quantity": "1.00",
                "amount": {
                    "value": f"{plan.price:.2f}",
                    "currency": "RUB",
                },
                "vat_code": 1,
                "payment_mode": "full_payment",
                "payment_subject": "service",
            }
        ]

        yk_result = await self._yookassa.create_payment(
            amount=plan.price,
            description=description,
            return_url=return_url,
            idempotency_key=idempotency_key,
            metadata={
                "order_id": str(order_id),
                "user_id": user_id,
                "order_type": "SCAN_ACCESS",
                "plan_code": plan.code,
            },
            receipt_items=receipt_items,
        )

        now = utc_now()
        order = OrderModel(
            id=order_id,
            user_id=user_id,
            order_type="SCAN_ACCESS",
            plan_code=plan.code,
            status="PENDING_PAYMENT",
            total_amount=plan.price,
            currency="RUB",
            provider="YOOKASSA",
            provider_payment_id=yk_result.payment_id,
            confirmation_url=yk_result.confirmation_url,
            idempotency_key=idempotency_key,
            cancellation_reason=yk_result.cancellation_reason,
            created_at=now,
            updated_at=now,
            items=[
                OrderItemModel(
                    item_id=0,
                    title=plan.title,
                    author="Распознавание книги по фото (ИИ)",
                    image_url=None,
                    unit_price=plan.price,
                    quantity=1,
                    line_total=plan.price,
                )
            ],
        )
        order, became_paid = self._apply_payment_result(order, yk_result)
        if became_paid:
            await self._issue_scan_grant_for_order(order)
        saved = await self._repo.create_order(order)
        return saved, became_paid

    async def list_orders(self, user_id: str) -> list[OrderModel]:
        return await self._repo.list_by_user(user_id)

    async def get_order(self, *, user_id: str, order_id: uuid.UUID) -> OrderModel:
        order = await self._repo.get_by_id(order_id)
        if order is None:
            raise OrderNotFoundError("Заказ не найден")
        if order.user_id != user_id:
            raise ForbiddenError("У вас нет доступа к этому заказу")
        return order

    async def sync_order(self, *, user_id: str, order_id: uuid.UUID) -> tuple[OrderModel, bool]:
        order = await self.get_order(user_id=user_id, order_id=order_id)
        if order.status in ("PAID", "CANCELED") or not order.provider_payment_id:
            return order, False

        yk_result = await self._yookassa.get_payment(order.provider_payment_id)
        order, became_paid = self._apply_payment_result(order, yk_result)
        if became_paid and order.order_type == "SCAN_ACCESS":
            await self._issue_scan_grant_for_order(order)
        return order, became_paid

    async def handle_webhook(self, payload: dict[str, object]) -> tuple[OrderModel | None, bool]:
        obj = payload.get("object")
        if not isinstance(obj, dict):
            return None, False
        raw_payment_id = obj.get("id")
        if not isinstance(raw_payment_id, str) or not raw_payment_id:
            return None, False

        order = await self._repo.get_by_provider_payment_id(raw_payment_id)
        if order is None or order.status != "PENDING_PAYMENT":
            return order, False

        yk_result = await self._yookassa.get_payment(raw_payment_id)
        order, became_paid = self._apply_payment_result(order, yk_result)
        if became_paid and order.order_type == "SCAN_ACCESS":
            await self._issue_scan_grant_for_order(order)
        return order, became_paid
