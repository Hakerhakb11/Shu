"""Main FastAPI application entrypoint for Catalog Service."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.application.book_types import BookError
from app.core import dependencies
from app.core.config import settings
from app.core.exceptions import setup_exception_handlers
from app.presentation.book_routes import router as book_router
from app.presentation.recommendation_routes import router as recommendation_router
from app.presentation.routers import router as catalog_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("catalog-service")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application startup and shutdown events."""
    logger.info("Initializing Catalog Service...")
    engine = dependencies.get_global_engine()
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
        logger.info("Database connection verified.")
    except Exception as exc:
        logger.warning("Could not verify database connection: %s", exc)

    try:
        yield
    finally:
        if dependencies._redis_client is not None:
            await dependencies._redis_client.aclose()
        await engine.dispose()


def create_app() -> FastAPI:
    """FastAPI application factory."""
    app = FastAPI(
        title="Catalog Service",
        description=(
            "Book marketplace catalog microservice with Clean Architecture, "
            "PostgreSQL, and Redis caching."
        ),
        version="0.1.0",
        lifespan=lifespan,
    )

    # Register custom exception handlers for domain errors
    setup_exception_handlers(app)

    @app.exception_handler(BookError)
    async def handle_book_error(request: Request, error: BookError) -> JSONResponse:
        return JSONResponse(
            status_code=error.status, content={"detail": str(error), "error_code": error.code}
        )

    # Register API routers
    app.include_router(catalog_router)
    app.include_router(book_router)
    app.include_router(recommendation_router)

    @app.get("/health", tags=["Health"])
    async def health_check() -> dict[str, str]:
        return {"status": "ok", "service": "catalog-service"}

    def custom_openapi() -> dict[str, Any]:
        if app.openapi_schema:
            return app.openapi_schema
        schema = get_openapi(
            title=app.title,
            version=app.version,
            description=app.description,
            routes=app.routes,
        )
        components = schema.setdefault("components", {})
        components["securitySchemes"] = {
            "UserRoleAuth": {
                "type": "apiKey",
                "in": "header",
                "name": "X-User-Role",
                "description": "User role (CLIENT, SELLER, MODERATOR) forwarded by API Gateway",
            },
            "UserIdAuth": {
                "type": "apiKey",
                "in": "header",
                "name": "X-User-Id",
                "description": "User identifier forwarded by API Gateway",
            },
        }
        schema["security"] = [{"UserRoleAuth": [], "UserIdAuth": []}]
        app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = custom_openapi  # type: ignore[method-assign]

    return app


app = create_app()

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=settings.PORT,
        reload=settings.DEBUG,
    )
