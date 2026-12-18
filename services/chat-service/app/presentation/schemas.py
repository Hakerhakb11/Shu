"""Pydantic schemas for Chat Service REST endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.infrastructure.repositories.chat_repository import ConversationWithMeta


class StartConversationRequest(BaseModel):
    item_id: int = Field(ge=1)
    initial_message: str | None = Field(default=None, max_length=2000)


class SendMessageRequest(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: str
    body: str
    is_read: bool
    read_at: datetime | None
    created_at: datetime


class ConversationResponse(BaseModel):
    id: uuid.UUID
    item_id: int
    buyer_id: str
    seller_id: str
    item_title: str
    item_image_url: str | None
    item_price: float | None
    item_deal_type: str | None
    last_message: MessageResponse | None
    unread_count: int
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_meta(cls, meta: ConversationWithMeta) -> "ConversationResponse":
        conv = meta.conversation
        price_val = float(conv.item_price) if conv.item_price is not None else None

        return cls(
            id=conv.id,
            item_id=conv.item_id,
            buyer_id=conv.buyer_id,
            seller_id=conv.seller_id,
            item_title=conv.item_title,
            item_image_url=conv.item_image_url,
            item_price=price_val,
            item_deal_type=conv.item_deal_type,
            last_message=(
                MessageResponse.model_validate(meta.last_message)
                if meta.last_message is not None
                else None
            ),
            unread_count=meta.unread_count,
            created_at=conv.created_at,
            updated_at=conv.updated_at,
        )


class MarkReadResponse(BaseModel):
    updated: int


class UnreadCountResponse(BaseModel):
    unread_count: int
