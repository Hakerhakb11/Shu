import sqlalchemy as sa
from alembic import op

revision = "004_recommendation_views"
down_revision = "003_open_library_edition_id"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "recommendation_views",
        sa.Column("user_id", sa.String(100), primary_key=True),
        sa.Column("item_id", sa.Integer(), primary_key=True),
        sa.Column("category_id", sa.Integer(), nullable=False),
        sa.Column("author", sa.String(255), nullable=False),
        sa.Column("viewed_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_recommendation_views_user_time", "recommendation_views", ["user_id", "viewed_at"]
    )
    op.create_index("ix_recommendation_views_time", "recommendation_views", ["viewed_at"])


def downgrade() -> None:
    op.drop_table("recommendation_views")
