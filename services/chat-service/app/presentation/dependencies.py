"""FastAPI dependency providers for Chat Service."""

from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends, Request, Security
from fastapi.security import APIKeyHeader
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services import ChatService
from app.domain.exceptions import UnauthorizedUserError
from app.infrastructure.clients.catalog_client import CatalogClientProtocol
from app.infrastructure.db.session import session_scope
from app.infrastructure.repositories.chat_repository import ChatRepository
from app.infrastructure.ws.manager import ConnectionManager

user_id_header_scheme = APIKeyHeader(
    name="X-User-Id",
    scheme_name="UserIdAuth",
    description="User identifier forwarded by API Gateway after JWT verification",
    auto_error=False,
)


def get_current_user_id(
    x_user_id: Annotated[str | None, Security(user_id_header_scheme)] = None,
) -> str:
    """Extract and validate X-User-Id header forwarded by API Gateway."""
    if x_user_id is None or not x_user_id.strip():
        raise UnauthorizedUserError("Отсутствует обязательный заголовок X-User-Id")
    return x_user_id.strip()


async def get_db_session(request: Request) -> AsyncGenerator[AsyncSession, None]:
    """Yield request-scoped database session."""
    async for session in session_scope(request.app.state.session_maker):
        yield session


def get_catalog_client(request: Request) -> CatalogClientProtocol:
    """Return shared CatalogClient instance."""
    return request.app.state.catalog_client


def get_ws_manager(request: Request) -> ConnectionManager:
    """Return shared WebSocket ConnectionManager."""
    return request.app.state.ws_manager


def get_chat_service(
    session: Annotated[AsyncSession, Depends(get_db_session)],
    catalog_client: Annotated[CatalogClientProtocol, Depends(get_catalog_client)],
    ws_manager: Annotated[ConnectionManager, Depends(get_ws_manager)],
) -> ChatService:
    """Construct ChatService for a request."""
    return ChatService(
        repository=ChatRepository(session),
        catalog_client=catalog_client,
        ws_manager=ws_manager,
    )
