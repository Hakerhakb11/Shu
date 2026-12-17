"""Async SQLAlchemy repository for orders and order items."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.infrastructure.db.models import OrderModel


class PaymentRepository:
    """Persistence operations over orders and line items."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create_order(self, order: OrderModel) -> OrderModel:
        self._session.add(order)
        await self._session.flush()
        return await self.get_by_id(order.id) or order

    async def get_by_id(self, order_id: uuid.UUID) -> OrderModel | None:
        stmt = (
            select(OrderModel)
            .options(selectinload(OrderModel.items))
            .where(OrderModel.id == order_id)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def get_by_provider_payment_id(self, provider_payment_id: str) -> OrderModel | None:
        stmt = (
            select(OrderModel)
            .options(selectinload(OrderModel.items))
            .where(OrderModel.provider_payment_id == provider_payment_id)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def list_by_user(self, user_id: str) -> list[OrderModel]:
        stmt = (
            select(OrderModel)
            .options(selectinload(OrderModel.items))
            .where(OrderModel.user_id == user_id)
            .order_by(OrderModel.created_at.desc())
        )
        return list((await self._session.execute(stmt)).scalars().all())
