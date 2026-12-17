"""HTTP routers for Payment Service."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services import PaymentService
from app.presentation.dependencies import (
    get_current_user_id,
    get_db_session,
    get_payment_service,
)
from app.presentation.schemas import (
    CheckoutRequest,
    OrderResponse,
    ScanAccessResponse,
    ScanCheckoutRequest,
    WebhookAckResponse,
)

router = APIRouter(prefix="/payments", tags=["Payments"])


@router.get("/health", tags=["Health"])
async def payments_health() -> dict[str, str]:
    """Health check routed through /payments/health."""
    return {"status": "ok", "service": "payment-service"}


@router.get("/scan-access", response_model=ScanAccessResponse)
async def get_scan_access(
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> ScanAccessResponse:
    """Return user's current photo-scan access status and available YooKassa plans."""
    summary = await service.get_scan_access(user_id)
    return ScanAccessResponse.from_summary(summary)


@router.post(
    "/scan-checkout",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_scan_checkout(
    payload: ScanCheckoutRequest,
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> OrderResponse:
    """Create a YooKassa test payment for 20 photo scans or a 1-month subscription."""
    order, became_paid = await service.create_scan_checkout(
        user_id=user_id,
        plan_code=payload.plan_code,
        return_url_base=payload.return_url_base,
    )
    await session.commit()
    if became_paid:
        await service.fulfill_post_commit(order)
    return OrderResponse.from_model(order)


@router.post(
    "/checkout",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_checkout(
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
    payload: Annotated[CheckoutRequest | None, Body()] = None,
) -> OrderResponse:
    """Create order from user's cart and initialize a YooKassa test payment."""
    order, became_paid = await service.create_checkout(
        user_id=user_id,
        return_url_base=payload.return_url_base if payload else None,
    )
    await session.commit()
    if became_paid:
        await service.fulfill_post_commit(order)
    return OrderResponse.from_model(order)


@router.get("/orders", response_model=list[OrderResponse])
async def list_orders(
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> list[OrderResponse]:
    """List current user's orders newest first."""
    orders = await service.list_orders(user_id)
    return [OrderResponse.from_model(order) for order in orders]


@router.get("/orders/{order_id}", response_model=OrderResponse)
async def get_order(
    order_id: uuid.UUID,
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> OrderResponse:
    """Get a single order belonging to the current user."""
    order = await service.get_order(user_id=user_id, order_id=order_id)
    return OrderResponse.from_model(order)


@router.post("/orders/{order_id}/sync", response_model=OrderResponse)
async def sync_order(
    order_id: uuid.UUID,
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> OrderResponse:
    """Synchronize order payment state directly with YooKassa API."""
    order, became_paid = await service.sync_order(user_id=user_id, order_id=order_id)
    await session.commit()
    if became_paid:
        await service.fulfill_post_commit(order)
    return OrderResponse.from_model(order)


@router.post("/webhook", response_model=WebhookAckResponse)
async def yookassa_webhook(
    payload: dict[str, object],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[PaymentService, Depends(get_payment_service)],
) -> WebhookAckResponse:
    """Receive YooKassa webhook notification and re-verify payment state."""
    order, became_paid = await service.handle_webhook(payload)
    await session.commit()
    if became_paid and order is not None:
        await service.fulfill_post_commit(order)
    return WebhookAckResponse(status="ok")
