"""Item repository implementation using SQLAlchemy."""

import re

from sqlalchemy import Integer, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.application.interfaces import ItemRepositoryInterface
from app.domain.models import (
    CHARACTERISTIC_WHITESPACE,
    CONDITION_KEYS,
    EDITION_YEAR_PATTERN,
    GENRE_KEYS,
    PUBLISHER_KEYS,
    YEAR_KEYS,
    Category,
    DealType,
    Item,
    ItemCharacteristic,
    ItemStatus,
)
from app.infrastructure.db.models import (
    ItemCharacteristicModel,
    ItemModel,
    ItemStockModel,
)


def _latest_characteristic(names: tuple[str, ...], *, sqlite: bool):
    trim = func.trim if sqlite else func.btrim
    value = trim(ItemCharacteristicModel.value, CHARACTERISTIC_WHITESPACE)
    return (
        select(value)
        .where(
            ItemCharacteristicModel.item_id == ItemModel.id,
            trim(ItemCharacteristicModel.name, CHARACTERISTIC_WHITESPACE).in_(names),
            value != "",
        )
        .order_by(ItemCharacteristicModel.id.desc())
        .limit(1)
        .scalar_subquery()
    )


def _matches_text(column, value: str, *, substring: bool, sqlite: bool):
    if sqlite:
        pattern = re.escape(value)
        return column.regexp_match(f"(?i){pattern}" if substring else rf"(?i)\A{pattern}\Z")

    escaped = value.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    return column.ilike(f"%{escaped}%" if substring else escaped, escape="!")


class ItemRepository(ItemRepositoryInterface):
    """SQLAlchemy repository for marketplace book items."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    @staticmethod
    def _to_domain(model: ItemModel) -> Item:
        characteristics = [
            ItemCharacteristic(
                id=c.id,
                name=c.name,
                value=c.value,
                item_id=c.item_id,
            )
            for c in sorted(model.characteristics, key=lambda entry: entry.id)
        ]
        category = None
        if model.category:
            category = Category(
                id=model.category.id,
                name=model.category.name,
                slug=model.category.slug,
                description=model.category.description,
            )

        stock_quantity = model.stock.quantity if model.stock is not None else 0

        return Item(
            id=model.id,
            title=model.title,
            author=model.author,
            description=model.description,
            description_attribution=model.description_attribution,
            price=model.price,
            deal_type=DealType(model.deal_type),
            region=model.region,
            category_id=model.category_id,
            seller_id=str(model.seller_id),
            status=ItemStatus(model.status),
            image_url=model.image_url,
            stock=stock_quantity,
            characteristics=characteristics,
            category=category,
            created_at=model.created_at,
            updated_at=model.updated_at,
        )

    async def get_by_id(self, item_id: int) -> Item | None:
        stmt = (
            select(ItemModel)
            .where(ItemModel.id == item_id)
            .options(
                selectinload(ItemModel.characteristics),
                selectinload(ItemModel.category),
                selectinload(ItemModel.stock),
            )
        )
        result = await self.session.execute(stmt)
        model = result.scalar_one_or_none()
        return self._to_domain(model) if model else None

    async def get_batch(self, item_ids: list[int]) -> list[Item]:
        if not item_ids:
            return []
        stmt = (
            select(ItemModel)
            .where(ItemModel.id.in_(item_ids))
            .options(
                selectinload(ItemModel.characteristics),
                selectinload(ItemModel.category),
                selectinload(ItemModel.stock),
            )
        )
        result = await self.session.execute(stmt)
        models = result.scalars().all()
        return [self._to_domain(m) for m in models]

    async def list_items(
        self,
        page: int,
        size: int,
        category_id: int | None = None,
        min_price: float | None = None,
        max_price: float | None = None,
        search: str | None = None,
        status: ItemStatus | None = None,
        condition: str | None = None,
        publisher: str | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        sort: str | None = None,
        region: str | None = None,
        deal_types: list[DealType] | None = None,
        genre: str | None = None,
    ) -> tuple[list[Item], int]:
        stmt = select(ItemModel).options(
            selectinload(ItemModel.characteristics),
            selectinload(ItemModel.category),
            selectinload(ItemModel.stock),
        )

        if category_id is not None:
            stmt = stmt.where(ItemModel.category_id == category_id)

        if min_price is not None:
            stmt = stmt.where(ItemModel.price >= min_price)

        if max_price is not None:
            stmt = stmt.where(ItemModel.price <= max_price)

        if status is not None:
            stmt = stmt.where(ItemModel.status == status.value)

        dialect_name = self.session.bind.dialect.name if self.session.bind else ""
        sqlite = dialect_name == "sqlite"
        condition_value = condition.strip(CHARACTERISTIC_WHITESPACE) if condition else ""
        publisher_value = publisher.strip(CHARACTERISTIC_WHITESPACE) if publisher else ""
        if condition_value:
            stmt = stmt.where(
                _matches_text(
                    _latest_characteristic(CONDITION_KEYS, sqlite=sqlite),
                    condition_value,
                    substring=False,
                    sqlite=sqlite,
                )
            )

        if publisher_value:
            stmt = stmt.where(
                _matches_text(
                    _latest_characteristic(PUBLISHER_KEYS, sqlite=sqlite),
                    publisher_value,
                    substring=True,
                    sqlite=sqlite,
                )
            )

        region_value = region.strip(CHARACTERISTIC_WHITESPACE) if region else ""
        if region_value:
            stmt = stmt.where(func.lower(ItemModel.region) == region_value.lower())

        if deal_types:
            stmt = stmt.where(ItemModel.deal_type.in_([dt.value for dt in deal_types]))

        genre_value = genre.strip(CHARACTERISTIC_WHITESPACE) if genre else ""
        if genre_value:
            stmt = stmt.where(
                _matches_text(
                    _latest_characteristic(GENRE_KEYS, sqlite=sqlite),
                    genre_value,
                    substring=True,
                    sqlite=sqlite,
                )
            )

        if year_from is not None or year_to is not None:
            value = _latest_characteristic(YEAR_KEYS, sqlite=sqlite)
            valid_year = value.regexp_match(f"^{EDITION_YEAR_PATTERN}$") & ~value.regexp_match(
                "[^0-9]"
            )
            year = case((valid_year, cast(value, Integer)))
            if year_from is not None:
                stmt = stmt.where(year >= year_from)
            if year_to is not None:
                stmt = stmt.where(year <= year_to)

        if search and search.strip():
            clean_search = search.strip()
            # Check dialect
            if dialect_name == "postgresql":
                # Full-Text Search via tsvector (russian) + ILIKE fallback
                ts_vector = func.to_tsvector(
                    "russian",
                    func.concat(
                        ItemModel.title,
                        " ",
                        func.coalesce(ItemModel.author, ""),
                        " ",
                        func.coalesce(ItemModel.description, ""),
                    ),
                )
                ts_query = func.plainto_tsquery("russian", clean_search)
                stmt = stmt.where(
                    or_(
                        ts_vector.op("@@")(ts_query),
                        ItemModel.title.ilike(f"%{clean_search}%"),
                        ItemModel.author.ilike(f"%{clean_search}%"),
                    )
                )
            else:
                # Portable fallback (SQLite / tests)
                stmt = stmt.where(
                    or_(
                        ItemModel.title.ilike(f"%{clean_search}%"),
                        ItemModel.author.ilike(f"%{clean_search}%"),
                        ItemModel.description.ilike(f"%{clean_search}%"),
                    )
                )

        # Count total
        count_stmt = select(func.count()).select_from(stmt.order_by(None).subquery())
        total_res = await self.session.execute(count_stmt)
        total = total_res.scalar_one()

        # Pagination & sorting
        offset = (page - 1) * size
        if sort == "price_asc":
            stmt = stmt.order_by(ItemModel.price.asc())
        elif sort == "price_desc":
            stmt = stmt.order_by(ItemModel.price.desc())
        elif sort == "condition":
            condition_column = _latest_characteristic(CONDITION_KEYS, sqlite=sqlite)
            stmt = stmt.order_by(
                case(
                    (_matches_text(condition_column, "Новое", substring=False, sqlite=sqlite), 0),
                    (_matches_text(condition_column, "Б/у", substring=False, sqlite=sqlite), 1),
                    else_=2,
                )
            )
        stmt = stmt.order_by(ItemModel.id.desc()).offset(offset).limit(size)

        result = await self.session.execute(stmt)
        models = result.scalars().all()
        return [self._to_domain(m) for m in models], total

    async def list_active_regions(self) -> list[str]:
        stmt = (
            select(ItemModel.region)
            .where(
                ItemModel.status == ItemStatus.APPROVED.value,
                ItemModel.region.isnot(None),
                ItemModel.region != "",
            )
            .distinct()
        )
        result = await self.session.execute(stmt)
        regions = {row.strip() for row in result.scalars().all() if row and row.strip()}
        return sorted(regions, key=str.casefold)

    async def create(self, item: Item) -> Item:
        model = ItemModel(
            title=item.title,
            author=item.author,
            description=item.description,
            description_attribution=item.description_attribution,
            price=item.price,
            deal_type=item.deal_type.value,
            region=item.region,
            category_id=item.category_id,
            seller_id=str(item.seller_id),
            status=item.status.value,
            image_url=item.image_url,
        )
        self.session.add(model)
        await self.session.flush()

        stock_model = ItemStockModel(
            item_id=model.id,
            quantity=item.stock,
        )
        self.session.add(stock_model)

        for char in item.characteristics:
            char_model = ItemCharacteristicModel(
                item_id=model.id,
                name=char.name,
                value=char.value,
            )
            self.session.add(char_model)

        await self.session.flush()
        return await self.get_by_id(model.id)  # type: ignore[return-value]

    async def update(self, item: Item) -> Item:
        stmt = (
            select(ItemModel)
            .where(ItemModel.id == item.id)
            .options(
                selectinload(ItemModel.characteristics),
                selectinload(ItemModel.stock),
            )
        )
        result = await self.session.execute(stmt)
        model = result.scalar_one()

        model.title = item.title
        model.author = item.author
        model.description = item.description
        model.description_attribution = item.description_attribution
        model.price = item.price
        model.deal_type = item.deal_type.value
        model.region = item.region
        model.category_id = item.category_id
        model.image_url = item.image_url

        if model.stock:
            model.stock.quantity = item.stock
        else:
            self.session.add(ItemStockModel(item_id=model.id, quantity=item.stock))

        # Re-sync characteristics
        model.characteristics.clear()
        for char in item.characteristics:
            model.characteristics.append(
                ItemCharacteristicModel(
                    item_id=model.id,
                    name=char.name,
                    value=char.value,
                )
            )

        await self.session.flush()
        return await self.get_by_id(model.id)  # type: ignore[return-value]

    async def delete(self, item_id: int) -> bool:
        stmt = select(ItemModel).where(ItemModel.id == item_id)
        result = await self.session.execute(stmt)
        model = result.scalar_one_or_none()
        if model:
            await self.session.delete(model)
            await self.session.flush()
            return True
        return False

    async def update_status(self, item_id: int, status: ItemStatus) -> Item:
        stmt = select(ItemModel).where(ItemModel.id == item_id)
        result = await self.session.execute(stmt)
        model = result.scalar_one()
        model.status = status.value
        await self.session.flush()
        return await self.get_by_id(item_id)  # type: ignore[return-value]
