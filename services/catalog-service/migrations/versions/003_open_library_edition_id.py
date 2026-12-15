"""Store the source edition ID for matching previously imported records."""

import sqlalchemy as sa
from alembic import op

revision = "003_open_library_edition_id"
down_revision = "002_book_descriptions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("book_editions", sa.Column("open_library_id", sa.String(length=32)))


def downgrade() -> None:
    op.drop_column("book_editions", "open_library_id")
