"""Add deal_type and region columns to items.

Revision ID: 006_add_deal_type_and_region
Revises: 005_seed_default_categories
Create Date: 2026-12-17 20:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "006_add_deal_type_and_region"
down_revision: str | None = "005_seed_default_categories"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "items",
        sa.Column(
            "deal_type",
            sa.String(length=32),
            nullable=False,
            server_default="SELL_ONLY",
        ),
    )
    op.add_column(
        "items",
        sa.Column("region", sa.String(length=120), nullable=True),
    )
    op.create_index("ix_items_deal_type", "items", ["deal_type"], unique=False)
    op.create_index("ix_items_region", "items", ["region"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_items_region", table_name="items")
    op.drop_index("ix_items_deal_type", table_name="items")
    op.drop_column("items", "region")
    op.drop_column("items", "deal_type")
