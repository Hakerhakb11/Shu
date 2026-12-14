"""Book bibliography, moderation, provenance and scan allowances."""

import sqlalchemy as sa
from alembic import op

revision = "002_book_descriptions"
down_revision = "001_initial_catalog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("items", sa.Column("description_attribution", sa.JSON(), nullable=True))
    op.create_table(
        "book_authors",
        sa.Column("source_id", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.PrimaryKeyConstraint("source_id"),
    )
    op.create_table(
        "book_editions",
        sa.Column("key", sa.String(length=72), nullable=False),
        sa.Column("isbn", sa.String(length=13), nullable=True),
        sa.Column("title_key", sa.String(length=255), nullable=False),
        sa.Column("author_key", sa.String(length=255), nullable=False),
        sa.Column("edition_key", sa.String(length=64), nullable=True),
        sa.Column("work_id", sa.String(length=32), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("key"),
        sa.UniqueConstraint("isbn"),
    )
    op.create_index(
        op.f("ix_book_editions_edition_key"), "book_editions", ["edition_key"], unique=False
    )
    op.create_index(op.f("ix_book_editions_work_id"), "book_editions", ["work_id"], unique=False)
    op.create_table(
        "book_scan_grants",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("seller_id", sa.String(length=100), nullable=False),
        sa.Column("reference", sa.String(length=100), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("capacity > 0"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("reference"),
    )
    op.create_index(
        op.f("ix_book_scan_grants_seller_id"), "book_scan_grants", ["seller_id"], unique=False
    )
    op.create_table(
        "book_works",
        sa.Column("source_id", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("authors", sa.JSON(), nullable=False),
        sa.Column("genres", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("source_id"),
    )
    op.create_table(
        "book_descriptions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("edition_id", sa.String(length=72), nullable=True),
        sa.Column("work_id", sa.String(length=32), nullable=True),
        sa.Column("submission", sa.JSON(), nullable=True),
        sa.Column("seller_id", sa.String(length=100), nullable=True),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("language", sa.String(length=16), nullable=True),
        sa.Column("attribution", sa.JSON(), nullable=True),
        sa.Column("origin_key", sa.String(length=255), nullable=True),
        sa.Column("published_key", sa.String(length=72), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("state IN ('pending', 'approved', 'rejected')"),
        sa.ForeignKeyConstraint(
            ["edition_id"],
            ["book_editions.key"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("origin_key"),
        sa.UniqueConstraint("published_key"),
    )
    op.create_index(
        op.f("ix_book_descriptions_edition_id"), "book_descriptions", ["edition_id"], unique=False
    )
    op.create_index(
        "ix_book_descriptions_queue", "book_descriptions", ["state", "id"], unique=False
    )
    op.create_index(
        op.f("ix_book_descriptions_work_id"), "book_descriptions", ["work_id"], unique=False
    )
    op.create_table(
        "book_scan_requests",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("seller_id", sa.String(length=100), nullable=False),
        sa.Column("request_key", sa.String(length=128), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=False),
        sa.Column("grant_id", sa.Integer(), nullable=False),
        sa.Column("lease", sa.String(length=32), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("charged", sa.Integer(), nullable=False),
        sa.Column("outcome", sa.JSON(none_as_null=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["grant_id"],
            ["book_scan_grants.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("lease"),
        sa.UniqueConstraint("seller_id", "request_key"),
    )
    op.create_index(
        "ix_book_scan_requests_grant_id", "book_scan_requests", ["grant_id"], unique=False
    )
    op.create_index(
        "ix_book_scan_requests_rate",
        "book_scan_requests",
        ["seller_id", "started_at"],
        unique=False,
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        op.execute(
            "CREATE INDEX ix_book_editions_title_trgm ON book_editions "
            "USING gin(title_key gin_trgm_ops)"
        )


def downgrade() -> None:
    op.drop_table("book_scan_requests")
    op.drop_table("book_descriptions")
    op.drop_table("book_works")
    op.drop_table("book_scan_grants")
    op.drop_table("book_editions")
    op.drop_table("book_authors")
    op.drop_column("items", "description_attribution")
