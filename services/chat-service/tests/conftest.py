"""Pytest fixtures for Chat Service."""

import asyncio
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain.exceptions import BookNotFoundError
from app.infrastructure.clients.catalog_client import CatalogBookSnapshot
from app.infrastructure.db.models import Base
from app.infrastructure.db.session import create_engine, create_session_maker
from app.infrastructure.ws.manager import ConnectionManager
from app.main import create_app


class FakeCatalogClient:
    """In-memory catalog stub for tests."""

    def __init__(self, books: dict[int, CatalogBookSnapshot] | None = None) -> None:
        self.books: dict[int, CatalogBookSnapshot] = books or {
            10: CatalogBookSnapshot(
                item_id=10,
                seller_id="seller-1",
                status="APPROVED",
                title="Мастер и Маргарита",
                image_url="https://example.com/master.jpg",
                price=Decimal("450.00"),
                deal_type="SELL_ONLY",
            ),
            11: CatalogBookSnapshot(
                item_id=11,
                seller_id="seller-1",
                status="APPROVED",
                title="Преступление и наказание",
                image_url=None,
                price=Decimal("0.00"),
                deal_type="EXCHANGE_PERMANENT",
            ),
            12: CatalogBookSnapshot(
                item_id=12,
                seller_id="seller-2",
                status="PENDING",
                title="Неодобренная книга",
                image_url=None,
                price=Decimal("300.00"),
                deal_type="SELL_ONLY",
            ),
        }

    async def get_book(self, item_id: int) -> CatalogBookSnapshot:
        book = self.books.get(item_id)
        if book is None:
            raise BookNotFoundError(f"Книга #{item_id} не найдена")
        return book


async def _init_schema(engine: AsyncEngine) -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


@pytest.fixture()
def chat_client(tmp_path: Path):
    """Provide a TestClient backed by a fresh SQLite DB and FakeCatalogClient."""
    db_file = tmp_path / "test_chat.db"
    engine = create_engine(f"sqlite+aiosqlite:///{db_file}")
    asyncio.run(_init_schema(engine))
    session_maker = create_session_maker(engine)
    catalog_client = FakeCatalogClient()
    ws_manager = ConnectionManager()

    app = create_app(
        session_maker=session_maker,
        catalog_client=catalog_client,
        ws_manager=ws_manager,
    )

    with TestClient(app) as client:
        yield client

    asyncio.run(engine.dispose())
