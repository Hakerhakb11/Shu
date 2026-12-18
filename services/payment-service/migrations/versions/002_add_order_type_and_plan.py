"""Add order_type and plan_code columns to orders.

Revision ID: 002
Revises: 001
Create Date: 2026-12-17

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "002"
down_revision: str | None = "001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("order_type", sa.String(length=32), nullable=False, server_default="CART"),
    )
    op.add_column(
        "orders",
        sa.Column("plan_code", sa.String(length=32), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("orders", "plan_code")
    op.drop_column("orders", "order_type")
