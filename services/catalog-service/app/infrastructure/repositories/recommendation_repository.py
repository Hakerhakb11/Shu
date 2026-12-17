from datetime import datetime

from sqlalchemy import case, delete, func, literal, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.recommendations import CANDIDATE_LIMIT, HISTORY_LIMIT, RETENTION, VIEW_INTERVAL
from app.domain.models import Item, ItemStatus
from app.infrastructure.db.models import ItemModel, ItemStockModel, RecommendationViewModel
from app.infrastructure.repositories.item_repository import ItemRepository


class RecommendationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def record_view(self, user_id: str, item_id: int, now: datetime) -> bool:
        insert = sqlite_insert if self.session.get_bind().dialect.name == "sqlite" else pg_insert
        view = RecommendationViewModel
        published_item = select(
            literal(user_id),
            ItemModel.id,
            ItemModel.category_id,
            ItemModel.author,
            literal(now, type_=view.viewed_at.type),
        ).where(ItemModel.id == item_id, ItemModel.status == ItemStatus.APPROVED.value)
        statement = insert(view).from_select(
            ["user_id", "item_id", "category_id", "author", "viewed_at"], published_item
        )
        statement = statement.on_conflict_do_update(
            index_elements=[view.user_id, view.item_id],
            set_={
                "category_id": statement.excluded.category_id,
                "author": statement.excluded.author,
                "viewed_at": statement.excluded.viewed_at,
            },
            where=view.viewed_at <= now - VIEW_INTERVAL,
        ).returning(view.item_id)
        if await self.session.scalar(statement) is not None:
            return True

        return (
            await self.session.scalar(
                select(ItemModel.id).where(
                    ItemModel.id == item_id, ItemModel.status == ItemStatus.APPROVED.value
                )
            )
            is not None
        )

    async def recent_views(
        self, user_id: str, now: datetime
    ) -> list[tuple[int, int, str, datetime]]:
        view = RecommendationViewModel
        result = await self.session.execute(
            select(view.item_id, view.category_id, view.author, view.viewed_at)
            .where(view.user_id == user_id, view.viewed_at > now - RETENTION)
            .order_by(view.viewed_at.desc(), view.item_id.desc())
            .limit(HISTORY_LIMIT)
        )
        return [
            (item_id, category, author, viewed_at)
            for item_id, category, author, viewed_at in result
        ]

    async def recent_publications(self, user_id: str) -> list[tuple[int, int, str, datetime]]:
        result = await self.session.execute(
            select(ItemModel.id, ItemModel.category_id, ItemModel.author, ItemModel.created_at)
            .where(ItemModel.seller_id == user_id, ItemModel.status == ItemStatus.APPROVED.value)
            .order_by(ItemModel.created_at.desc(), ItemModel.id.desc())
            .limit(HISTORY_LIMIT)
        )
        return [
            (item_id, category, author, created_at)
            for item_id, category, author, created_at in result
        ]

    async def available_candidates(
        self,
        user_id: str | None = None,
        categories: set[int] | None = None,
        authors: set[str] | None = None,
    ) -> list[Item]:
        priority = literal(0)
        if categories:
            priority = priority + case((ItemModel.category_id.in_(categories), 1), else_=0)
        if authors:
            priority = priority + case(
                (func.lower(func.trim(ItemModel.author)).in_(authors), 2), else_=0
            )
        filters = [ItemModel.status == ItemStatus.APPROVED.value, ItemStockModel.quantity > 0]
        if user_id is not None:
            filters.append(ItemModel.seller_id != user_id)
        available = (
            select(
                ItemModel.id.label("id"),
                ItemModel.category_id.label("category_id"),
                priority.label("priority"),
                func.row_number()
                .over(
                    partition_by=(
                        ItemModel.category_id,
                        func.lower(func.trim(ItemModel.title)),
                        func.lower(func.trim(ItemModel.author)),
                    ),
                    order_by=ItemModel.id.desc(),
                )
                .label("edition_rank"),
            )
            .join(ItemStockModel, ItemStockModel.item_id == ItemModel.id)
            .where(*filters)
            .subquery()
        )
        eligible = (
            select(
                available.c.id,
                available.c.priority,
                func.row_number()
                .over(partition_by=available.c.category_id, order_by=available.c.id.desc())
                .label("category_rank"),
            )
            .where(available.c.edition_rank == 1)
            .subquery()
        )
        candidates = (
            select(eligible.c.id, eligible.c.category_rank)
            .order_by(eligible.c.priority.desc(), eligible.c.category_rank, eligible.c.id.desc())
            .limit(CANDIDATE_LIMIT)
            .subquery()
        )
        rows = await self.session.scalars(
            select(ItemModel)
            .join(candidates, candidates.c.id == ItemModel.id)
            .order_by(candidates.c.category_rank, ItemModel.id.desc())
        )
        return [ItemRepository._to_domain(row) for row in rows]

    async def purge_expired(self, now: datetime) -> None:
        await self.session.execute(
            delete(RecommendationViewModel.__table__).where(
                RecommendationViewModel.viewed_at <= now - RETENTION
            )
        )
