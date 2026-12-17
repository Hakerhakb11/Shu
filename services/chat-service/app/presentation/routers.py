"""HTTP and WebSocket routers for Chat Service."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, WebSocket, WebSocketDisconnect, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services import ChatService
from app.domain.exceptions import ChatError
from app.infrastructure.repositories.chat_repository import ChatRepository
from app.presentation.dependencies import (
    get_chat_service,
    get_current_user_id,
    get_db_session,
)
from app.presentation.schemas import (
    ConversationResponse,
    MarkReadResponse,
    MessageResponse,
    SendMessageRequest,
    StartConversationRequest,
    UnreadCountResponse,
)

router = APIRouter(prefix="/chat", tags=["Chat"])


@router.get("/health", tags=["Health"])
async def chat_health() -> dict[str, str]:
    """Health check routed through /chat/health."""
    return {"status": "ok", "service": "chat-service"}


@router.post(
    "/conversations",
    response_model=ConversationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_conversation(
    payload: StartConversationRequest,
    response: Response,
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[ChatService, Depends(get_chat_service)],
) -> ConversationResponse:
    """Get or create a per-book conversation with the seller."""
    summary, created, new_message, participants = await service.start_conversation(
        buyer_id=user_id,
        item_id=payload.item_id,
        initial_message=payload.initial_message,
    )
    await session.commit()
    if new_message is not None:
        await service.notify_new_message(new_message, participants)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return ConversationResponse.from_meta(summary)


@router.get("/conversations", response_model=list[ConversationResponse])
async def list_conversations(
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[ChatService, Depends(get_chat_service)],
) -> list[ConversationResponse]:
    """List all conversations where the user is buyer or seller."""
    items = await service.list_conversations(user_id)
    return [ConversationResponse.from_meta(item) for item in items]


@router.get(
    "/conversations/{conversation_id}/messages",
    response_model=list[MessageResponse],
)
async def list_messages(
    conversation_id: uuid.UUID,
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[ChatService, Depends(get_chat_service)],
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    before: uuid.UUID | None = None,
) -> list[MessageResponse]:
    """List messages inside a conversation in chronological order."""
    messages = await service.list_messages(
        conversation_id=conversation_id,
        user_id=user_id,
        limit=limit,
        before_id=before,
    )
    return [MessageResponse.model_validate(msg) for msg in messages]


@router.post(
    "/conversations/{conversation_id}/messages",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def send_message(
    conversation_id: uuid.UUID,
    payload: SendMessageRequest,
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[ChatService, Depends(get_chat_service)],
) -> MessageResponse:
    """Send a new message in a conversation and broadcast via WebSocket."""
    message, participants = await service.send_message(
        conversation_id=conversation_id,
        sender_id=user_id,
        body=payload.body,
    )
    await session.commit()
    await service.notify_new_message(message, participants)
    return MessageResponse.model_validate(message)


@router.post(
    "/conversations/{conversation_id}/read",
    response_model=MarkReadResponse,
)
async def mark_conversation_read(
    conversation_id: uuid.UUID,
    user_id: Annotated[str, Depends(get_current_user_id)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    service: Annotated[ChatService, Depends(get_chat_service)],
) -> MarkReadResponse:
    """Mark all incoming messages in the conversation as read."""
    updated, read_at, other_user_id = await service.mark_read(
        conversation_id=conversation_id,
        reader_id=user_id,
    )
    await session.commit()
    await service.notify_read(
        conversation_id=conversation_id,
        reader_id=user_id,
        other_user_id=other_user_id,
        read_at=read_at,
        updated=updated,
    )
    return MarkReadResponse(updated=updated)


@router.get("/unread-count", response_model=UnreadCountResponse)
async def get_unread_count(
    user_id: Annotated[str, Depends(get_current_user_id)],
    service: Annotated[ChatService, Depends(get_chat_service)],
) -> UnreadCountResponse:
    """Return total unread messages count across all conversations."""
    count = await service.get_unread_count(user_id)
    return UnreadCountResponse(unread_count=count)


@router.websocket("/ws")
async def chat_websocket(websocket: WebSocket) -> None:
    """Real-time WebSocket endpoint authenticated via X-User-Id header."""
    raw_user_id = websocket.headers.get("x-user-id")
    if raw_user_id is None or not raw_user_id.strip():
        await websocket.close(code=4401, reason="Missing X-User-Id")
        return

    user_id = raw_user_id.strip()
    ws_manager = websocket.app.state.ws_manager
    session_maker = websocket.app.state.session_maker
    catalog_client = websocket.app.state.catalog_client

    await ws_manager.connect(user_id, websocket)
    try:
        while True:
            try:
                data = await websocket.receive_json()
            except ValueError:
                await websocket.send_json(
                    {"type": "error", "error_code": "INVALID_JSON", "detail": "Invalid JSON"}
                )
                continue

            if not isinstance(data, dict):
                await websocket.send_json(
                    {
                        "type": "error",
                        "error_code": "INVALID_PAYLOAD",
                        "detail": "Payload must be a JSON object",
                    }
                )
                continue

            event_type = data.get("type")
            if event_type == "ping":
                await websocket.send_json({"type": "pong"})
                continue

            if event_type == "message.send":
                try:
                    conv_id = uuid.UUID(str(data.get("conversation_id", "")))
                except ValueError:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "error_code": "INVALID_CONVERSATION_ID",
                            "detail": "Некорректный идентификатор диалога",
                        }
                    )
                    continue

                body = str(data.get("body", ""))
                try:
                    async with session_maker() as session:
                        svc = ChatService(ChatRepository(session), catalog_client, ws_manager)
                        message, participants = await svc.send_message(
                            conversation_id=conv_id,
                            sender_id=user_id,
                            body=body,
                        )
                        await session.commit()
                    await svc.notify_new_message(message, participants)
                except ChatError as exc:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "error_code": exc.error_code,
                            "detail": str(exc),
                        }
                    )
                continue

            if event_type == "messages.read":
                try:
                    conv_id = uuid.UUID(str(data.get("conversation_id", "")))
                except ValueError:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "error_code": "INVALID_CONVERSATION_ID",
                            "detail": "Некорректный идентификатор диалога",
                        }
                    )
                    continue

                try:
                    async with session_maker() as session:
                        svc = ChatService(ChatRepository(session), catalog_client, ws_manager)
                        updated, read_at, other_user_id = await svc.mark_read(
                            conversation_id=conv_id,
                            reader_id=user_id,
                        )
                        await session.commit()
                    await svc.notify_read(
                        conversation_id=conv_id,
                        reader_id=user_id,
                        other_user_id=other_user_id,
                        read_at=read_at,
                        updated=updated,
                    )
                except ChatError as exc:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "error_code": exc.error_code,
                            "detail": str(exc),
                        }
                    )
                continue

            await websocket.send_json(
                {
                    "type": "error",
                    "error_code": "UNKNOWN_EVENT",
                    "detail": f"Unsupported event type: {event_type}",
                }
            )
    except WebSocketDisconnect:
        await ws_manager.disconnect(user_id, websocket)
    except Exception:
        await ws_manager.disconnect(user_id, websocket)
