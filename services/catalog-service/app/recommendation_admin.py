import asyncio
from datetime import datetime, timezone

from app.core.dependencies import get_global_engine, get_global_session_maker
from app.infrastructure.repositories.recommendation_repository import RecommendationRepository


async def purge_expired_views() -> None:
    engine = get_global_engine()
    try:
        async with get_global_session_maker().begin() as session:
            await RecommendationRepository(session).purge_expired(datetime.now(timezone.utc))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(purge_expired_views())
