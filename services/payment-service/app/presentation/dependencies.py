"""FastAPI dependency providers for Payment Service."""

from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends, Request, Security
from fastapi.security import APIKeyHeader
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services import PaymentService
from app.domain.exceptions import UnauthorizedUserError
from app.infrastructure.clients.cart_client import CartClientProtocol
from app.infrastructure.clients.catalog_client import CatalogClientProtocol
from app.infrastructure.clients.yookassa_client import YooKassaClientProtocol
from app.infrastructure.db.session import session_scope
from app.infrastructure.repositories.payment_repository import PaymentRepository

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


def get_cart_client(request: Request) -> CartClientProtocol:
    """Return shared CartClient instance."""
    return request.app.state.cart_client


def get_catalog_client(request: Request) -> CatalogClientProtocol:
    """Return shared CatalogClient instance."""
    return request.app.state.catalog_client


def get_yookassa_client(request: Request) -> YooKassaClientProtocol:
    """Return shared YooKassaClient instance."""
    return request.app.state.yookassa_client


def get_payment_service(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db_session)],
    cart_client: Annotated[CartClientProtocol, Depends(get_cart_client)],
    catalog_client: Annotated[CatalogClientProtocol, Depends(get_catalog_client)],
    yookassa_client: Annotated[YooKassaClientProtocol, Depends(get_yookassa_client)],
) -> PaymentService:
    """Construct PaymentService for a request."""
    return PaymentService(
        repository=PaymentRepository(session),
        cart_client=cart_client,
        catalog_client=catalog_client,
        yookassa_client=yookassa_client,
        default_return_url=request.app.state.default_return_url,
    )
