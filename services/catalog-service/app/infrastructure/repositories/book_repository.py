"""Book metadata, licensed text and the moderation queue."""

import hashlib

from sqlalchemy import case, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.book_types import (
    BookCandidate,
    BookError,
    BookMetadata,
    BookResult,
    DescriptionAttribution,
    DescriptionSubmission,
    ModerationEntry,
    normalize,
)
from app.infrastructure.db.models import BookDescriptionModel as Description
from app.infrastructure.db.models import BookEditionModel as Edition


class BookRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    def insert(self, model):
        if self.session.get_bind().dialect.name == "postgresql":
            return pg_insert(model)
        return sqlite_insert(model)

    @staticmethod
    def edition_values(
        book: BookMetadata, work_id: str | None = None, source_key: str | None = None
    ) -> dict:
        return {
            "key": book.identity if book.isbn or source_key is None else source_key,
            "isbn": book.isbn,
            "open_library_id": source_key,
            "title_key": normalize(book.title or "")[:255],
            "author_key": normalize(book.author or "")[:255],
            "edition_key": book.edition_key,
            "work_id": work_id,
            "metadata_json": book.model_dump(),
        }

    async def lookup(self, book: BookMetadata) -> BookResult | None:
        edition = await self.edition_for(book)
        return await self.result(edition) if edition else None

    async def edition_for(self, book: BookMetadata) -> Edition | None:
        if book.isbn:
            edition = await self.session.scalar(select(Edition).where(Edition.isbn == book.isbn))
        elif book.edition_key:
            matches = list(
                await self.session.scalars(
                    select(Edition).where(Edition.edition_key == book.edition_key).limit(2)
                )
            )
            if len(matches) > 1:
                raise BookError(409, "AMBIGUOUS_EDITION", "Уточните издание или укажите ISBN.")
            edition = matches[0] if matches else None
        else:
            return None
        return edition

    async def search(self, title: str, author: str | None, limit: int, offset: int = 0):
        title_key = normalize(title)
        author_key = normalize(author or "")
        if len(title_key) < 2:
            raise BookError(422, "INVALID_SEARCH", "Введите хотя бы два символа названия.")
        filters = [Edition.title_key.contains(title_key, autoescape=True)]
        if author_key:
            filters.append(Edition.author_key.contains(author_key, autoescape=True))
        editions = await self.session.scalars(
            select(Edition)
            .where(*filters)
            .order_by(
                case((Edition.title_key == title_key, 0), else_=1),
                Edition.title_key,
                Edition.key,
            )
            .offset(offset)
            .limit(limit)
        )
        return [
            BookCandidate(
                edition_id=edition.key, book=BookMetadata.model_validate(edition.metadata_json)
            )
            for edition in editions
        ]

    async def get_edition(self, edition_id: str) -> BookResult:
        edition = await self.session.get(Edition, edition_id)
        if edition is None:
            raise BookError(404, "EDITION_NOT_FOUND", "Издание не найдено.")
        return await self.result(edition)

    async def result(self, edition: Edition) -> BookResult:
        targets = Description.edition_id == edition.key
        if edition.work_id:
            targets = or_(targets, Description.work_id == edition.work_id)
        description = await self.session.scalar(
            select(Description)
            .where(self.is_published(), targets)
            .order_by(
                case((Description.language == "ru", 0), else_=1),
                case((Description.published_key.is_not(None), 0), else_=1),
                case((Description.edition_id == edition.key, 0), else_=1),
                Description.id,
            )
            .limit(1)
        )

        return BookResult(
            edition_id=edition.key,
            book=BookMetadata.model_validate(edition.metadata_json),
            description=description.description if description else None,
            description_id=description.id if description else None,
            attribution=description.attribution if description else None,
        )

    @staticmethod
    def is_published():
        return (Description.state == "approved") & or_(
            Description.published_key.is_not(None), Description.origin_key.is_not(None)
        )

    async def attribution(self, source_id: int, new_text: str) -> dict | None:
        source = await self.session.get(Description, source_id)
        if source is None or source.state != "approved":
            raise BookError(404, "DESCRIPTION_NOT_FOUND", "Готовое описание не найдено.")
        if source.attribution is None:
            return None
        attribution = DescriptionAttribution.model_validate(source.attribution)
        return attribution.model_copy(
            update={"modified": attribution.modified or source.description != new_text}
        ).model_dump()

    @staticmethod
    def moderation_entry(row: Description) -> ModerationEntry:
        return ModerationEntry(
            id=row.id,
            state=row.state,
            book=BookMetadata.model_validate(row.submission),
            description=row.description,
            edition_id=row.edition_id,
            attribution=row.attribution,
        )

    async def submit(self, seller: str, submission: DescriptionSubmission) -> ModerationEntry:
        book = submission.book
        if submission.edition_id is not None:
            edition = await self.session.get(Edition, submission.edition_id)
            if edition is None:
                raise BookError(404, "EDITION_NOT_FOUND", "Издание не найдено.")
            book = BookMetadata.model_validate(edition.metadata_json)
        attribution = None
        if submission.source_description_id is not None:
            attribution = await self.attribution(
                submission.source_description_id, submission.description
            )
        if attribution:
            attribution["language"] = submission.language
        row = Description(
            seller_id=seller,
            edition_id=submission.edition_id,
            submission=book.model_dump(),
            description=submission.description,
            language=submission.language,
            state="pending",
            attribution=attribution,
        )
        self.session.add(row)
        await self.session.flush()
        return self.moderation_entry(row)

    async def moderation(self, after: int, limit: int) -> list[ModerationEntry]:
        rows = await self.session.scalars(
            select(Description)
            .where(Description.state == "pending", Description.id > after)
            .order_by(Description.id)
            .limit(limit)
        )
        return [self.moderation_entry(row) for row in rows]

    async def decide(self, description_id: int, state: str) -> ModerationEntry:
        row = await self.session.scalar(
            select(Description)
            .where(Description.id == description_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None or row.submission is None:
            raise BookError(404, "DESCRIPTION_NOT_FOUND", "Заявка на модерацию не найдена.")
        if row.state == state:
            return self.moderation_entry(row)
        if row.state != "pending":
            raise BookError(409, "ALREADY_MODERATED", "Заявка уже рассмотрена.")
        values = {"state": state}
        if state == "approved":
            book = BookMetadata.model_validate(row.submission)
            existing = (
                await self.session.get(Edition, row.edition_id)
                if row.edition_id
                else await self.edition_for(book)
            )
            edition_id = existing.key if existing else book.identity
            if existing is None:
                await self.session.execute(
                    self.insert(Edition).values(self.edition_values(book)).on_conflict_do_nothing()
                )
                existing = await self.edition_for(book)
                if existing is not None:
                    edition_id = existing.key
            await self.session.scalar(
                select(Edition.key).where(Edition.key == edition_id).with_for_update()
            )
            language = row.language.lower()
            await self.session.execute(
                update(Description)
                .where(
                    Description.edition_id == edition_id,
                    func.lower(Description.language) == language,
                    Description.published_key.is_not(None),
                )
                .values(published_key=None)
            )
            key = hashlib.sha256(f"{edition_id}|{language}".encode()).hexdigest()
            values.update(edition_id=edition_id, published_key=key)
        try:
            result = await self.session.execute(
                update(Description)
                .where(Description.id == description_id, Description.state == "pending")
                .values(**values)
                .returning(Description)
                .execution_options(populate_existing=True)
            )
        except IntegrityError as exc:
            raise BookError(409, "DUPLICATE_DESCRIPTION", "Описание издания уже одобрено.") from exc
        updated = result.scalar_one_or_none()
        if updated is None:
            raise BookError(409, "ALREADY_MODERATED", "Заявка уже рассмотрена.")
        return self.moderation_entry(updated)
