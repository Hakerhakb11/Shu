"""Pydantic schemas for Payment Service endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.application.services import ScanAccessSummary
from app.infrastructure.db.models import OrderModel


class CheckoutRequest(BaseModel):
    return_url_base: str | None = Field(default=None, max_length=255)


class ScanCheckoutRequest(BaseModel):
    plan_code: str = Field(..., min_length=1, max_length=32)
    return_url_base: str | None = Field(default=None, max_length=255)


class ScanPlanResponse(BaseModel):
    code: str
    title: str
    price: float
    uses: int
    duration_days: int | None


class ScanAccessResponse(BaseModel):
    has_access: bool
    total_remaining: int
    has_monthly_subscription: bool
    subscription_expires_at: datetime | None
    plans: list[ScanPlanResponse]

    @classmethod
    def from_summary(cls, summary: ScanAccessSummary) -> "ScanAccessResponse":
        return cls(
            has_access=summary.has_access,
            total_remaining=summary.total_remaining,
            has_monthly_subscription=summary.has_monthly_subscription,
            subscription_expires_at=summary.subscription_expires_at,
            plans=[
                ScanPlanResponse(
                    code=plan.code,
                    title=plan.title,
                    price=float(plan.price),
                    uses=plan.uses,
                    duration_days=plan.duration_days,
                )
                for plan in summary.plans
            ],
        )


class OrderItemResponse(BaseModel):
    id: uuid.UUID
    item_id: int
    title: str
    author: str | None
    image_url: str | None
    unit_price: float
    quantity: int
    line_total: float


class OrderResponse(BaseModel):
    id: uuid.UUID
    user_id: str
    order_type: str
    plan_code: str | None
    status: str
    total_amount: float
    currency: str
    provider: str
    provider_payment_id: str | None
    confirmation_url: str | None
    cancellation_reason: str | None
    paid_at: datetime | None
    created_at: datetime
    updated_at: datetime
    items: list[OrderItemResponse]

    @classmethod
    def from_model(cls, order: OrderModel) -> "OrderResponse":
        return cls(
            id=order.id,
            user_id=order.user_id,
            order_type=order.order_type,
            plan_code=order.plan_code,
            status=order.status,
            total_amount=float(order.total_amount),
            currency=order.currency,
            provider=order.provider,
            provider_payment_id=order.provider_payment_id,
            confirmation_url=order.confirmation_url,
            cancellation_reason=order.cancellation_reason,
            paid_at=order.paid_at,
            created_at=order.created_at,
            updated_at=order.updated_at,
            items=[
                OrderItemResponse(
                    id=item.id,
                    item_id=item.item_id,
                    title=item.title,
                    author=item.author,
                    image_url=item.image_url,
                    unit_price=float(item.unit_price),
                    quantity=item.quantity,
                    line_total=float(item.line_total),
                )
                for item in order.items
            ],
        )


class WebhookAckResponse(BaseModel):
    status: str
