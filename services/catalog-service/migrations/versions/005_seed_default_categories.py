"""Seed standard book marketplace categories.

Revision ID: 005_seed_default_categories
Revises: 004_recommendation_views
Create Date: 2026-12-17 19:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "005_seed_default_categories"
down_revision: str | None = "004_recommendation_views"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DEFAULT_CATEGORIES: list[dict[str, str]] = [
    {
        "name": "Художественная литература",
        "slug": "fiction",
        "description": "Романы, повести, рассказы и современная проза",
    },
    {
        "name": "Научная фантастика и фэнтези",
        "slug": "sci-fi-fantasy",
        "description": "Фантастика, киберпанк, антиутопии и фэнтези",
    },
    {
        "name": "Детективы и триллеры",
        "slug": "detective-thriller",
        "description": "Классические детективы, триллеры и криминальная проза",
    },
    {
        "name": "Классическая литература",
        "slug": "classics",
        "description": "Отечественная и мировая классика",
    },
    {
        "name": "Нон-фикшн и психология",
        "slug": "non-fiction",
        "description": "Документальная литература, саморазвитие и психология",
    },
    {
        "name": "Наука и образование",
        "slug": "science-education",
        "description": "Учебники, научно-популярные книги и справочники",
    },
    {
        "name": "Программирование и IT",
        "slug": "programming-it",
        "description": "Разработка ПО, алгоритмы, архитектура и Data Science",
    },
    {
        "name": "Бизнес и экономика",
        "slug": "business-economics",
        "description": "Предпринимательство, менеджмент, финансы и маркетинг",
    },
    {
        "name": "Детские книги",
        "slug": "children",
        "description": "Сказки, развивающая литература и книги для подростков",
    },
    {
        "name": "Комиксы и манга",
        "slug": "comics-manga",
        "description": "Графические романы, комиксы и манга",
    },
]

categories_table = sa.table(
    "categories",
    sa.column("id", sa.Integer),
    sa.column("name", sa.String),
    sa.column("slug", sa.String),
    sa.column("description", sa.Text),
)

items_table = sa.table(
    "items",
    sa.column("category_id", sa.Integer),
)


def upgrade() -> None:
    bind = op.get_bind()
    existing = bind.execute(sa.select(categories_table.c.slug, categories_table.c.name)).fetchall()
    existing_slugs = {row[0] for row in existing}
    existing_names = {row[1] for row in existing}

    rows_to_insert = [
        row
        for row in DEFAULT_CATEGORIES
        if row["slug"] not in existing_slugs and row["name"] not in existing_names
    ]
    if rows_to_insert:
        op.bulk_insert(categories_table, rows_to_insert)


def downgrade() -> None:
    bind = op.get_bind()
    seeded_slugs = [row["slug"] for row in DEFAULT_CATEGORIES]
    used_category_ids = sa.select(items_table.c.category_id)
    bind.execute(
        sa.delete(categories_table).where(
            categories_table.c.slug.in_(seeded_slugs),
            ~categories_table.c.id.in_(used_category_ids),
        )
    )
