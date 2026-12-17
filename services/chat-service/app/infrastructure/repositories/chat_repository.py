"""Async repository for conversations and messages."""

import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.db.models import ConversationModel, MessageModel, utc_now


@dataclass(slots=True)
class ConversationWithMeta:
    """Conversation enriched with last message and unread count for a specific user."""

    conversation: ConversationModel
    last_message: MessageModel | None
    unread_count: int


class ChatRepository:
    """Persistence operations over conversations and messages."""

    def __init__(self, session: AsyncSession):
        self._session = session

    async def get_conversation_by_id(self, conversation_id: uuid.UUID) -> ConversationModel | None:
        stmt = select(ConversationModel).where(ConversationModel.id == conversation_id)
        result = await self._session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_by_participants(
        self,
        item_id: int,
        buyer_id: str,
        seller_id: str,
    ) -> ConversationModel | None:
        stmt = select(ConversationModel).where(
            ConversationModel.item_id == item_id,
            ConversationModel.buyer_id == buyer_id,
            ConversationModel.seller_id == seller_id,
        )
        result = await self._session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_or_create_conversation(
        self,
        *,
        item_id: int,
        buyer_id: str,
        seller_id: str,
        item_title: str,
        item_image_url: str | None,
        item_price: Decimal | None,
        item_deal_type: str | None,
    ) -> tuple[ConversationModel, bool]:
        existing = await self.get_by_participants(item_id, buyer_id, seller_id)
        if existing is not None:
            # Refresh book snapshot metadata in case seller updated title/price/cover.
            existing.item_title = item_title
            existing.item_image_url = item_image_url
            existing.item_price = item_price
            existing.item_deal_type = item_deal_type
            await self._session.flush()
            return existing, False

        now = utc_now()
        conversation = ConversationModel(
            item_id=item_id,
            buyer_id=buyer_id,
            seller_id=seller_id,
            item_title=item_title,
            item_image_url=item_image_url,
            item_price=item_price,
            item_deal_type=item_deal_type,
            created_at=now,
            updated_at=now,
        )
        try:
            async with self._session.begin_nested():
                self._session.add(conversation)
                await self._session.flush()
            return conversation, True
        except IntegrityError:
            found = await self.get_by_participants(item_id, buyer_id, seller_id)
            if found is None:
                raise
            return found, False

    async def get_conversation_summary(
        self, conversation: ConversationModel, user_id: str
    ) -> ConversationWithMeta:
        last_stmt = (
            select(MessageModel)
            .where(MessageModel.conversation_id == conversation.id)
            .order_by(MessageModel.created_at.desc(), MessageModel.id.desc())
            .limit(1)
        )
        last_msg = (await self._session.execute(last_stmt)).scalar_one_or_none()

        unread_stmt = select(func.count(MessageModel.id)).where(
            MessageModel.conversation_id == conversation.id,
            MessageModel.sender_id != user_id,
            MessageModel.is_read.is_(False),
        )
        unread_count = int((await self._session.execute(unread_stmt)).scalar_one() or 0)
        return ConversationWithMeta(
            conversation=conversation,
            last_message=last_msg,
            unread_count=unread_count,
        )

    async def list_conversations_for_user(self, user_id: str) -> list[ConversationWithMeta]:
        conv_stmt = (
            select(ConversationModel)
            .where(
                or_(
                    ConversationModel.buyer_id == user_id,
                    ConversationModel.seller_id == user_id,
                )
            )
            .order_by(ConversationModel.updated_at.desc(), ConversationModel.created_at.desc())
        )
        conversations = list((await self._session.execute(conv_stmt)).scalars().all())
        if not conversations:
            return []

        conv_ids = [c.id for c in conversations]

        ranked_subq = (
            select(
                MessageModel.id.label("msg_id"),
                func.row_number()
                .over(
                    partition_by=MessageModel.conversation_id,
                    order_by=(MessageModel.created_at.desc(), MessageModel.id.desc()),
                )
                .label("rn"),
            )
            .where(MessageModel.conversation_id.in_(conv_ids))
            .subquery()
        )
        last_msgs_stmt = select(MessageModel).join(
            ranked_subq,
            (MessageModel.id == ranked_subq.c.msg_id) & (ranked_subq.c.rn == 1),
        )
        last_msgs = {
            msg.conversation_id: msg
            for msg in (await self._session.execute(last_msgs_stmt)).scalars().all()
        }

        unread_stmt = (
            select(MessageModel.conversation_id, func.count(MessageModel.id))
            .where(
                MessageModel.conversation_id.in_(conv_ids),
                MessageModel.sender_id != user_id,
                MessageModel.is_read.is_(False),
            )
            .group_by(MessageModel.conversation_id)
        )
        unread_map = {
            row[0]: int(row[1]) for row in (await self._session.execute(unread_stmt)).all()
        }

        return [
            ConversationWithMeta(
                conversation=conv,
                last_message=last_msgs.get(conv.id),
                unread_count=unread_map.get(conv.id, 0),
            )
            for conv in conversations
        ]

    async def list_messages(
        self,
        conversation_id: uuid.UUID,
        *,
        limit: int = 50,
        before_id: uuid.UUID | None = None,
    ) -> list[MessageModel]:
        stmt = select(MessageModel).where(MessageModel.conversation_id == conversation_id)

        if before_id is not None:
            ref_stmt = select(MessageModel).where(
                MessageModel.id == before_id,
                MessageModel.conversation_id == conversation_id,
            )
            ref_msg = (await self._session.execute(ref_stmt)).scalar_one_or_none()
            if ref_msg is not None:
                stmt = stmt.where(
                    or_(
                        MessageModel.created_at < ref_msg.created_at,
                        (MessageModel.created_at == ref_msg.created_at)
                        & (MessageModel.id < ref_msg.id),
                    )
                )

        stmt = stmt.order_by(MessageModel.created_at.desc(), MessageModel.id.desc()).limit(limit)
        rows = list((await self._session.execute(stmt)).scalars().all())
        rows.reverse()
        return rows

    async def create_message(
        self,
        conversation: ConversationModel,
        sender_id: str,
        body: str,
    ) -> MessageModel:
        now = utc_now()
        msg = MessageModel(
            conversation_id=conversation.id,
            sender_id=sender_id,
            body=body,
            is_read=False,
            read_at=None,
            created_at=now,
        )
        conversation.updated_at = now
        self._session.add(msg)
        await self._session.flush()
        return msg

    async def mark_conversation_read(
        self,
        conversation_id: uuid.UUID,
        reader_id: str,
    ) -> tuple[int, datetime]:
        now = utc_now()
        stmt = (
            update(MessageModel)
            .where(
                MessageModel.conversation_id == conversation_id,
                MessageModel.sender_id != reader_id,
                MessageModel.is_read.is_(False),
            )
            .values(is_read=True, read_at=now)
        )
        result = await self._session.execute(stmt)
        await self._session.flush()
        return int(result.rowcount or 0), now

    async def count_unread_for_user(self, user_id: str) -> int:
        stmt = (
            select(func.count(MessageModel.id))
            .join(ConversationModel, MessageModel.conversation_id == ConversationModel.id)
            .where(
                or_(
                    ConversationModel.buyer_id == user_id,
                    ConversationModel.seller_id == user_id,
                ),
                MessageModel.sender_id != user_id,
                MessageModel.is_read.is_(False),
            )
        )
        return int((await self._session.execute(stmt)).scalar_one() or 0)
