"""Persistent reservations for single scans and subscription allowances."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import and_, case, func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.book_types import BookError
from app.infrastructure.db.models import ScanGrantModel as Grant
from app.infrastructure.db.models import ScanRequestModel as Scan


class ScanAccess:
    def __init__(self, session: AsyncSession):
        self.session = session

    def availability(self, seller: str, now: datetime):
        active = and_(Scan.outcome.is_(None), Scan.lease_until > now)
        used = (
            select(func.count())
            .where(Scan.grant_id == Grant.id, or_(Scan.charged == 1, active))
            .correlate(Grant)
            .scalar_subquery()
        )
        return (
            select(Grant, (Grant.capacity - used).label("remaining"))
            .where(
                Grant.seller_id == seller, or_(Grant.expires_at.is_(None), Grant.expires_at > now)
            )
            .order_by(case((Grant.expires_at.is_(None), 1), else_=0), Grant.expires_at, Grant.id)
        )

    async def usage(self, seller: str) -> list:
        return list(await self.session.execute(self.availability(seller, datetime.now(UTC))))

    async def reserve(self, seller: str, key: str, fingerprint: str) -> str | dict:
        # All reservations for one seller are serialized. The lock ends before provider I/O.
        if self.session.get_bind().dialect.name == "postgresql":
            await self.session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:seller, 0))"),
                {"seller": f"book-scan:{seller}"},
            )
        else:
            await self.session.execute(text("BEGIN IMMEDIATE"))
        now = datetime.now(UTC)
        existing = await self.session.scalar(
            select(Scan).where(Scan.seller_id == seller, Scan.request_key == key)
        )
        if existing:
            if existing.fingerprint != fingerprint:
                raise BookError(
                    409, "IDEMPOTENCY_CONFLICT", "Ключ уже использован для других фото."
                )
            if existing.outcome is not None:
                return existing.outcome
            deadline = existing.lease_until
            if deadline.replace(tzinfo=deadline.tzinfo or UTC) > now:
                raise BookError(409, "SCAN_IN_PROGRESS", "Распознавание выполняется.")
        attempts = await self.session.scalar(
            select(func.count())
            .select_from(Scan)
            .where(Scan.seller_id == seller, Scan.started_at > now - timedelta(minutes=1))
        )
        if attempts is not None and attempts >= 10:
            raise BookError(429, "SCAN_RATE_LIMIT", "Попробуйте распознать книгу через минуту.")
        grant_id = next(
            (grant.id for grant, remaining in await self.usage(seller) if remaining > 0),
            None,
        )
        if grant_id is None:
            raise BookError(402, "SCAN_ACCESS_REQUIRED", "Для распознавания нужно доступное право.")
        lease = uuid4().hex
        if existing is None:
            existing = Scan(seller_id=seller, request_key=key, fingerprint=fingerprint)
            self.session.add(existing)
        existing.lease = lease
        existing.grant_id = grant_id
        existing.started_at = now
        existing.lease_until = now + timedelta(seconds=90)
        existing.charged = 0
        await self.session.commit()
        return lease

    async def finish(self, lease: str, outcome: dict, charged: bool) -> None:
        updated = await self.session.execute(
            update(Scan)
            .where(
                Scan.lease == lease,
                Scan.outcome.is_(None),
                Scan.lease_until > datetime.now(UTC),
            )
            .values(outcome=outcome, charged=int(charged))
            .returning(Scan.id)
        )
        if updated.scalar_one_or_none() is None:
            raise BookError(409, "SCAN_EXPIRED", "Резерв истёк. Повторите распознавание.")
        await self.session.commit()
