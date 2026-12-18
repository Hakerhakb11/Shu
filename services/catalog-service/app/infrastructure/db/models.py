"""SQLAlchemy database models for Catalog Service."""

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


class CategoryModel(Base):
    """Database model for book categories."""

    __tablename__ = "categories"

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(255), unique=True, nullable=False, index=True)
    slug = Column(String(255), unique=True, nullable=False, index=True)
    description = Column(Text, nullable=True)

    items = relationship("ItemModel", back_populates="category")


class ItemModel(Base):
    """Database model for catalog book items."""

    __tablename__ = "items"

    id = Column(Integer, primary_key=True, autoincrement=True)
    title = Column(String(255), nullable=False, index=True)
    author = Column(String(255), nullable=False, index=True)
    description = Column(Text, nullable=False)
    description_attribution = Column(JSON, nullable=True)
    price = Column(Float, nullable=False, index=True)
    deal_type = Column(
        String(32), nullable=False, default="SELL_ONLY", server_default="SELL_ONLY", index=True
    )
    region = Column(String(120), nullable=True, index=True)
    category_id = Column(
        Integer, ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    seller_id = Column(String(100), nullable=False, index=True)
    status = Column(String(50), nullable=False, default="PENDING", index=True)
    image_url = Column(String(1024), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    category = relationship("CategoryModel", back_populates="items", lazy="joined")
    characteristics = relationship(
        "ItemCharacteristicModel",
        back_populates="item",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    stock = relationship(
        "ItemStockModel",
        back_populates="item",
        uselist=False,
        cascade="all, delete-orphan",
        lazy="joined",
    )

    __table_args__ = (
        Index("ix_items_category_status", "category_id", "status"),
        Index("ix_items_price_status", "price", "status"),
    )


class ItemCharacteristicModel(Base):
    """Database model for key-value book characteristics (e.g. ISBN, publisher, condition)."""

    __tablename__ = "item_characteristics"

    id = Column(Integer, primary_key=True, autoincrement=True)
    item_id = Column(
        Integer, ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name = Column(String(100), nullable=False)
    value = Column(String(255), nullable=False)

    item = relationship("ItemModel", back_populates="characteristics")


class ItemStockModel(Base):
    """Database model for item warehouse stock."""

    __tablename__ = "item_stocks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    item_id = Column(
        Integer, ForeignKey("items.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    quantity = Column(Integer, nullable=False, default=1)

    item = relationship("ItemModel", back_populates="stock")


class BookEditionModel(Base):
    __tablename__ = "book_editions"

    key = Column(String(72), primary_key=True)
    isbn = Column(String(13), unique=True)
    open_library_id = Column(String(32))
    title_key = Column(String(255), nullable=False)
    author_key = Column(String(255), nullable=False)
    edition_key = Column(String(64), index=True)
    work_id = Column(String(32), index=True)
    metadata_json = Column(JSON, nullable=False)


class BookAuthorModel(Base):
    __tablename__ = "book_authors"

    source_id = Column(String(32), primary_key=True)
    name = Column(String(255), nullable=False)


class BookWorkModel(Base):
    __tablename__ = "book_works"

    source_id = Column(String(32), primary_key=True)
    title = Column(String(255), nullable=False)
    authors = Column(JSON, nullable=False)
    genres = Column(JSON, nullable=False)


class BookDescriptionModel(Base):
    __tablename__ = "book_descriptions"

    id = Column(Integer, primary_key=True)
    edition_id = Column(String(72), ForeignKey("book_editions.key"), index=True)
    work_id = Column(String(32), index=True)
    submission = Column(JSON)
    seller_id = Column(String(100))
    state = Column(String(12), nullable=False)
    description = Column(Text, nullable=False)
    language = Column(String(16))
    attribution = Column(JSON)
    origin_key = Column(String(255), unique=True)
    published_key = Column(String(72), unique=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    __table_args__ = (
        CheckConstraint("state IN ('pending', 'approved', 'rejected')"),
        Index("ix_book_descriptions_queue", "state", "id"),
    )


class ScanGrantModel(Base):
    __tablename__ = "book_scan_grants"

    id = Column(Integer, primary_key=True)
    seller_id = Column(String(100), nullable=False, index=True)
    reference = Column(String(100), nullable=False, unique=True)
    capacity = Column(Integer, nullable=False)
    expires_at = Column(DateTime(timezone=True))
    __table_args__ = (CheckConstraint("capacity > 0"),)


class ScanRequestModel(Base):
    __tablename__ = "book_scan_requests"

    id = Column(Integer, primary_key=True)
    seller_id = Column(String(100), nullable=False)
    request_key = Column(String(128), nullable=False)
    fingerprint = Column(String(64), nullable=False)
    grant_id = Column(Integer, ForeignKey("book_scan_grants.id"), nullable=False)
    lease = Column(String(32), nullable=False, unique=True)
    started_at = Column(DateTime(timezone=True), nullable=False)
    lease_until = Column(DateTime(timezone=True), nullable=False)
    charged = Column(Integer, nullable=False, default=0)
    outcome = Column(JSON(none_as_null=True))
    __table_args__ = (
        UniqueConstraint("seller_id", "request_key"),
        Index("ix_book_scan_requests_grant_id", "grant_id"),
        Index("ix_book_scan_requests_rate", "seller_id", "started_at"),
    )


class RecommendationViewModel(Base):
    __tablename__ = "recommendation_views"

    user_id = Column(String(100), primary_key=True)
    item_id = Column(Integer, primary_key=True)
    category_id = Column(Integer, nullable=False)
    author = Column(String(255), nullable=False)
    viewed_at = Column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_recommendation_views_user_time", "user_id", "viewed_at"),
        Index("ix_recommendation_views_time", "viewed_at"),
    )


class UploadedImageModel(Base):
    """Database storage for book cover images uploaded during recognition."""

    __tablename__ = "uploaded_images"

    id = Column(String(36), primary_key=True)
    content_type = Column(String(64), nullable=False)
    data = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
