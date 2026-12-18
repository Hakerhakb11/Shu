"""Application service orchestrating chat workflows and WebSocket notifications."""

import uuid
from datetime import datetime

from app.domain.exceptions import (
    BookNotAvailableError,
    ConversationNotFoundError,
    ForbiddenError,
    SelfChatNotAllowedError,
    ValidationError,
)
from app.infrastructure.clients.catalog_client import CatalogClientProtocol
from app.infrastructure.db.models import ConversationModel, MessageModel
from app.infrastructure.repositories.chat_repository import (
    ChatRepository,
    ConversationWithMeta,
)
from app.infrastructure.ws.manager import ConnectionManager

MAX_MESSAGE_LENGTH = 2000


def _serialize_message_event(message: MessageModel) -> dict[str, object]:
    return {
        "type": "message.new",
        "conversation_id": str(message.conversation_id),
        "message": {
            "id": str(message.id),
            "conversation_id": str(message.conversation_id),
            "sender_id": message.sender_id,
            "body": message.body,
            "is_read": message.is_read,
            "read_at": message.read_at.isoformat() if message.read_at else None,
            "created_at": message.created_at.isoformat(),
        },
    }


def _serialize_read_event(
    conversation_id: uuid.UUID,
    reader_id: str,
    read_at: datetime,
    updated: int,
) -> dict[str, object]:
    return {
        "type": "messages.read",
        "conversation_id": str(conversation_id),
        "reader_id": reader_id,
        "read_at": read_at.isoformat(),
        "updated": updated,
    }


class ChatService:
    """Core business rules for buyer-seller conversations and messages."""

    def __init__(
        self,
        repository: ChatRepository,
        catalog_client: CatalogClientProtocol,
        ws_manager: ConnectionManager,
    ) -> None:
        self._repo = repository
        self._catalog = catalog_client
        self._ws = ws_manager

    @staticmethod
    def _ensure_participant(conversation: ConversationModel, user_id: str) -> None:
        if user_id not in (conversation.buyer_id, conversation.seller_id):
            raise ForbiddenError("У вас нет доступа к этому диалогу")

    @staticmethod
    def _clean_message_body(raw_body: str) -> str:
        cleaned = raw_body.strip()
        if not cleaned:
            raise ValidationError("Сообщение не может быть пустым")
        if len(cleaned) > MAX_MESSAGE_LENGTH:
            raise ValidationError(f"Сообщение не должно превышать {MAX_MESSAGE_LENGTH} символов")
        return cleaned

    async def start_conversation(
        self,
        *,
        buyer_id: str,
        item_id: int,
        initial_message: str | None = None,
    ) -> tuple[ConversationWithMeta, bool, MessageModel | None, tuple[str, str]]:
        book = await self._catalog.get_book(item_id)
        if book.status != "APPROVED":
            raise BookNotAvailableError("Обсуждать можно только одобренные объявления")
        if book.seller_id == buyer_id:
            raise SelfChatNotAllowedError("Нельзя начать диалог с самим собой")

        cleaned_initial: str | None = None
        if initial_message is not None and initial_message.strip():
            cleaned_initial = self._clean_message_body(initial_message)

        conversation, created = await self._repo.get_or_create_conversation(
            item_id=book.item_id,
            buyer_id=buyer_id,
            seller_id=book.seller_id,
            item_title=book.title,
            item_image_url=book.image_url,
            item_price=book.price,
            item_deal_type=book.deal_type,
        )

        new_message: MessageModel | None = None
        if cleaned_initial is not None:
            new_message = await self._repo.create_message(conversation, buyer_id, cleaned_initial)

        summary = await self._repo.get_conversation_summary(conversation, buyer_id)
        return summary, created, new_message, (conversation.buyer_id, conversation.seller_id)

    async def list_conversations(self, user_id: str) -> list[ConversationWithMeta]:
        return await self._repo.list_conversations_for_user(user_id)

    async def list_messages(
        self,
        *,
        conversation_id: uuid.UUID,
        user_id: str,
        limit: int = 50,
        before_id: uuid.UUID | None = None,
    ) -> list[MessageModel]:
        conversation = await self._repo.get_conversation_by_id(conversation_id)
        if conversation is None:
            raise ConversationNotFoundError("Диалог не найден")
        self._ensure_participant(conversation, user_id)
        return await self._repo.list_messages(conversation_id, limit=limit, before_id=before_id)

    async def send_message(
        self,
        *,
        conversation_id: uuid.UUID,
        sender_id: str,
        body: str,
    ) -> tuple[MessageModel, tuple[str, str]]:
        conversation = await self._repo.get_conversation_by_id(conversation_id)
        if conversation is None:
            raise ConversationNotFoundError("Диалог не найден")
        self._ensure_participant(conversation, sender_id)
        cleaned = self._clean_message_body(body)
        message = await self._repo.create_message(conversation, sender_id, cleaned)
        return message, (conversation.buyer_id, conversation.seller_id)

    async def notify_new_message(
        self,
        message: MessageModel,
        participants: tuple[str, str],
    ) -> None:
        await self._ws.send_to_users(participants, _serialize_message_event(message))

    async def mark_read(
        self,
        *,
        conversation_id: uuid.UUID,
        reader_id: str,
    ) -> tuple[int, datetime, str]:
        conversation = await self._repo.get_conversation_by_id(conversation_id)
        if conversation is None:
            raise ConversationNotFoundError("Диалог не найден")
        self._ensure_participant(conversation, reader_id)
        updated, read_at = await self._repo.mark_conversation_read(conversation_id, reader_id)
        other_user_id = (
            conversation.seller_id if reader_id == conversation.buyer_id else conversation.buyer_id
        )
        return updated, read_at, other_user_id

    async def notify_read(
        self,
        *,
        conversation_id: uuid.UUID,
        reader_id: str,
        other_user_id: str,
        read_at: datetime,
        updated: int,
    ) -> None:
        if updated > 0:
            await self._ws.send_to_users(
                (other_user_id,),
                _serialize_read_event(conversation_id, reader_id, read_at, updated),
            )

    async def get_unread_count(self, user_id: str) -> int:
        return await self._repo.count_unread_for_user(user_id)
