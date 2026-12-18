"""Pytest fixtures for Payment Service."""

import asyncio
from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain.exceptions import GatewayNotConfiguredError
from app.infrastructure.clients.cart_client import CartItemSnapshot, CartSnapshot
from app.infrastructure.clients.catalog_client import ScanAllowanceSnapshot
from app.infrastructure.clients.yookassa_client import YooKassaPaymentResult
from app.infrastructure.db.models import Base
from app.infrastructure.db.session import create_engine, create_session_maker
from app.main import create_app


class FakeCartClient:
    """In-memory cart stub for payment tests."""

    def __init__(self) -> None:
        self.carts: dict[str, CartSnapshot] = {
            "buyer-1": CartSnapshot(
                user_id="buyer-1",
                items=[
                    CartItemSnapshot(
                        item_id=10,
                        quantity=2,
                        available=True,
                        title="Мастер и Маргарита",
                        author="Михаил Булгаков",
                        image_url="https://example.com/book.jpg",
                        unit_price=Decimal("450.00"),
                        line_total=Decimal("900.00"),
                    )
                ],
                total_price=Decimal("900.00"),
                has_unavailable_items=False,
            ),
            "buyer-empty": CartSnapshot(
                user_id="buyer-empty",
                items=[],
                total_price=Decimal("0.00"),
                has_unavailable_items=False,
            ),
            "buyer-unavailable": CartSnapshot(
                user_id="buyer-unavailable",
                items=[
                    CartItemSnapshot(
                        item_id=11,
                        quantity=1,
                        available=False,
                        title="Распродана",
                        author="Автор",
                        image_url=None,
                        unit_price=Decimal("300.00"),
                        line_total=Decimal("0.00"),
                    )
                ],
                total_price=Decimal("0.00"),
                has_unavailable_items=True,
            ),
            "buyer-free": CartSnapshot(
                user_id="buyer-free",
                items=[
                    CartItemSnapshot(
                        item_id=12,
                        quantity=1,
                        available=True,
                        title="Бесплатная книга",
                        author="Автор",
                        image_url=None,
                        unit_price=Decimal("0.00"),
                        line_total=Decimal("0.00"),
                    )
                ],
                total_price=Decimal("0.00"),
                has_unavailable_items=False,
            ),
        }
        self.cleared_users: list[str] = []

    async def get_cart(self, user_id: str) -> CartSnapshot:
        return self.carts.get(
            user_id,
            CartSnapshot(
                user_id=user_id,
                items=[],
                total_price=Decimal("0.00"),
                has_unavailable_items=False,
            ),
        )

    async def clear_cart(self, user_id: str) -> None:
        self.cleared_users.append(user_id)
        self.carts[user_id] = CartSnapshot(
            user_id=user_id,
            items=[],
            total_price=Decimal("0.00"),
            has_unavailable_items=False,
        )


class FakeCatalogClient:
    """In-memory scan-grant stub representing catalog-service."""

    def __init__(self) -> None:
        self.grants: dict[str, dict[str, ScanAllowanceSnapshot]] = {}

    async def get_scan_usage(self, seller_id: str) -> list[ScanAllowanceSnapshot]:
        return list(self.grants.get(seller_id, {}).values())

    async def issue_scan_grant(
        self,
        *,
        seller_id: str,
        reference: str,
        capacity: int,
        expires_at: datetime | None,
    ) -> None:
        seller_grants = self.grants.setdefault(seller_id, {})
        if reference not in seller_grants:
            seller_grants[reference] = ScanAllowanceSnapshot(
                remaining=capacity,
                expires_at=expires_at,
            )


class FakeYooKassaClient:
    """In-memory YooKassa stub tracking created payments and simulated status transitions."""

    def __init__(self) -> None:
        self.payments: dict[str, YooKassaPaymentResult] = {}
        self.counter = 0
        self.fail_not_configured = False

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
        if self.fail_not_configured:
            raise GatewayNotConfiguredError("Не настроены ключи тестового магазина ЮKassa")
        self.counter += 1
        payment_id = f"yk-test-{self.counter}"
        result = YooKassaPaymentResult(
            payment_id=payment_id,
            status="pending",
            paid=False,
            confirmation_url=f"https://yoomoney.ru/checkout/payments/v2/contract?orderId={payment_id}",
            cancellation_reason=None,
        )
        self.payments[payment_id] = result
        return result

    async def get_payment(self, payment_id: str) -> YooKassaPaymentResult:
        return self.payments[payment_id]


async def _init_schema(engine: AsyncEngine) -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


@pytest.fixture()
def payment_env(tmp_path: Path):
    """Provide TestClient alongside FakeCartClient, FakeCatalogClient, and FakeYooKassaClient."""
    db_file = tmp_path / "test_payment.db"
    engine = create_engine(f"sqlite+aiosqlite:///{db_file}")
    asyncio.run(_init_schema(engine))
    session_maker = create_session_maker(engine)
    cart_client = FakeCartClient()
    catalog_client = FakeCatalogClient()
    yookassa_client = FakeYooKassaClient()

    app = create_app(
        session_maker=session_maker,
        cart_client=cart_client,
        catalog_client=catalog_client,
        yookassa_client=yookassa_client,
    )

    with TestClient(app) as client:
        yield client, cart_client, catalog_client, yookassa_client

    asyncio.run(engine.dispose())
