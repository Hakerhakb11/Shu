"""Main FastAPI application entrypoint for Payment Service."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.config import settings
from app.domain.exceptions import PaymentError
from app.infrastructure.clients.cart_client import CartClientProtocol, HttpCartClient
from app.infrastructure.clients.catalog_client import CatalogClientProtocol, HttpCatalogClient
from app.infrastructure.clients.yookassa_client import (
    HttpYooKassaClient,
    YooKassaClientProtocol,
)
from app.infrastructure.db.session import create_engine, create_session_maker
from app.presentation.routers import router as payment_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("payment-service")


def create_app(
    *,
    session_maker: async_sessionmaker[AsyncSession] | None = None,
    cart_client: CartClientProtocol | None = None,
    catalog_client: CatalogClientProtocol | None = None,
    yookassa_client: YooKassaClientProtocol | None = None,
    http_client: httpx.AsyncClient | None = None,
    default_return_url: str | None = None,
) -> FastAPI:
    """Create FastAPI application for Payment Service."""
    owns_engine = session_maker is None
    owns_http_client = http_client is None and (
        cart_client is None or catalog_client is None or yookassa_client is None
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncGenerator[None, None]:
        engine: AsyncEngine | None = None
        client: httpx.AsyncClient | None = http_client

        if owns_engine:
            engine = create_engine(settings.async_database_url)
            application.state.session_maker = create_session_maker(engine)
            try:
                async with engine.connect() as conn:
                    await conn.execute(text("SELECT 1"))
                logger.info("Payment database connection verified.")
            except Exception as exc:
                logger.warning("Could not verify payment database connection: %s", exc)
        else:
            application.state.session_maker = session_maker

        if owns_http_client and client is None:
            client = httpx.AsyncClient(
                timeout=settings.HTTP_TIMEOUT_SECONDS,
                transport=httpx.AsyncHTTPTransport(retries=2),
            )

        if cart_client is not None:
            application.state.cart_client = cart_client
        else:
            assert client is not None
            application.state.cart_client = HttpCartClient(
                http_client=client,
                base_url=settings.CART_SERVICE_URL,
                timeout=settings.HTTP_TIMEOUT_SECONDS,
            )

        if catalog_client is not None:
            application.state.catalog_client = catalog_client
        else:
            assert client is not None
            application.state.catalog_client = HttpCatalogClient(
                http_client=client,
                base_url=settings.CATALOG_SERVICE_URL,
                timeout=settings.HTTP_TIMEOUT_SECONDS,
            )

        if yookassa_client is not None:
            application.state.yookassa_client = yookassa_client
        else:
            assert client is not None
            application.state.yookassa_client = HttpYooKassaClient(
                http_client=client,
                api_url=settings.YOOKASSA_API_URL,
                shop_id=settings.YOOKASSA_SHOP_ID,
                secret_key=settings.YOOKASSA_SECRET_KEY,
                test_only=settings.YOOKASSA_TEST_ONLY,
                timeout=settings.HTTP_TIMEOUT_SECONDS,
            )

        application.state.default_return_url = default_return_url or settings.PAYMENT_RETURN_URL

        try:
            yield
        finally:
            if owns_http_client and client is not None:
                await client.aclose()
            if owns_engine and engine is not None:
                await engine.dispose()

    application = FastAPI(
        title=settings.APP_NAME,
        description=(
            "Test YooKassa payment microservice for Shu book marketplace " "(FastAPI, PostgreSQL)."
        ),
        version=settings.APP_VERSION,
        lifespan=lifespan,
    )

    @application.exception_handler(PaymentError)
    async def handle_payment_error(_request: Request, exc: PaymentError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": str(exc), "error_code": exc.error_code},
        )

    application.include_router(payment_router)

    @application.get("/health", tags=["Health"])
    async def health_check() -> dict[str, str]:
        return {"status": "ok", "service": "payment-service"}

    return application


app = create_app()

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.PORT, reload=settings.DEBUG)
