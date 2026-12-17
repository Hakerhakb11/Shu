"""Main FastAPI application entrypoint for Chat Service."""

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
from app.domain.exceptions import ChatError
from app.infrastructure.clients.catalog_client import (
    CatalogClientProtocol,
    HttpCatalogClient,
)
from app.infrastructure.db.session import create_engine, create_session_maker
from app.infrastructure.ws.manager import ConnectionManager
from app.presentation.routers import router as chat_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("chat-service")


def create_app(
    *,
    session_maker: async_sessionmaker[AsyncSession] | None = None,
    catalog_client: CatalogClientProtocol | None = None,
    ws_manager: ConnectionManager | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> FastAPI:
    """Create FastAPI application for Chat Service."""
    owns_engine = session_maker is None
    owns_http_client = http_client is None and catalog_client is None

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
                logger.info("Chat database connection verified.")
            except Exception as exc:
                logger.warning("Could not verify chat database connection: %s", exc)
        else:
            application.state.session_maker = session_maker

        if catalog_client is not None:
            application.state.catalog_client = catalog_client
        else:
            if client is None:
                client = httpx.AsyncClient(timeout=settings.CATALOG_TIMEOUT_SECONDS)
            application.state.catalog_client = HttpCatalogClient(
                http_client=client,
                base_url=settings.CATALOG_SERVICE_URL,
                timeout=settings.CATALOG_TIMEOUT_SECONDS,
            )

        application.state.ws_manager = ws_manager or ConnectionManager()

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
            "Buyer-seller real-time chat microservice for Shu book marketplace "
            "(FastAPI, PostgreSQL, WebSocket)."
        ),
        version=settings.APP_VERSION,
        lifespan=lifespan,
    )

    @application.exception_handler(ChatError)
    async def handle_chat_error(_request: Request, exc: ChatError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": str(exc), "error_code": exc.error_code},
        )

    application.include_router(chat_router)

    @application.get("/health", tags=["Health"])
    async def health_check() -> dict[str, str]:
        return {"status": "ok", "service": "chat-service"}

    return application


app = create_app()

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.PORT, reload=settings.DEBUG)
