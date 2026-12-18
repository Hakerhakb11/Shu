import sqlite3
from contextlib import closing

import pytest
from alembic import command
from alembic.config import Config

from app.core.config import settings


@pytest.mark.parametrize("legacy_schema", [False, True])
def test_catalog_upgrade_preserves_legacy_rows(tmp_path, monkeypatch, legacy_schema):
    database = tmp_path / "catalog.sqlite"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{database.as_posix()}")
    config = Config("alembic.ini")
    if legacy_schema:
        command.upgrade(config, "001_initial_catalog")
        with closing(sqlite3.connect(database)) as conn, conn:
            conn.execute("INSERT INTO categories (name, slug) VALUES ('Книги', 'books')")
            conn.execute(
                "INSERT INTO items (title, author, description, price, category_id, seller_id) "
                "VALUES ('Старая книга', 'Автор', 'Описание', 100, 1, 'seller')"
            )
            conn.execute("DROP TABLE alembic_version")

    command.upgrade(config, "head")

    with closing(sqlite3.connect(database)) as conn:
        assert conn.execute("SELECT count(*) FROM book_editions").fetchone() == (0,)
        rows = conn.execute("SELECT title, description_attribution FROM items").fetchall()
        assert rows == ([("Старая книга", None)] if legacy_schema else [])


def test_catalog_upgrade_rejects_partial_legacy_schema(tmp_path, monkeypatch):
    database = tmp_path / "partial.sqlite"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{database.as_posix()}")
    with closing(sqlite3.connect(database)) as conn, conn:
        conn.execute("CREATE TABLE categories (id INTEGER PRIMARY KEY)")
    with pytest.raises(RuntimeError, match="incomplete or incompatible catalog schema"):
        command.upgrade(Config("alembic.ini"), "head")
