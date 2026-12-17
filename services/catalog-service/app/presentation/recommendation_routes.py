from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.recommendations import rank_recommendations
from app.core.dependencies import get_current_user_id, get_db_session
from app.infrastructure.repositories.recommendation_repository import RecommendationRepository
from app.presentation.routers import _to_list_item_response
from app.presentation.schemas import ItemListItemResponse

router = APIRouter(prefix="/catalog/recommendations", tags=["Recommendations"])
unauthorized = {401: {"description": "Authentication required"}}


class RecommendationResponse(BaseModel):
    items: list[ItemListItemResponse]


class RecommendationViewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: int = Field(strict=True, gt=0, le=2147483647)


def require_recommendation_user(user_id: str | None = Depends(get_current_user_id)) -> str:
    if user_id is None or not user_id.strip() or len(user_id) > 100:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required"
        )
    return user_id


@router.get(
    "",
    response_model=RecommendationResponse,
    description=(
        "Send a Bearer JWT to API Gateway. X-User-Id is a trusted internal header "
        "set by Gateway after JWT verification."
    ),
    responses={
        **unauthorized,
        200: {
            "headers": {
                "Cache-Control": {"schema": {"type": "string", "const": "private, no-store"}}
            }
        },
    },
)
async def get_recommendations(
    response: Response,
    user_id: str = Depends(require_recommendation_user),
    session: AsyncSession = Depends(get_db_session),
) -> RecommendationResponse:
    response.headers["Cache-Control"] = "private, no-store"
    repository = RecommendationRepository(session)
    now = datetime.now(timezone.utc)
    views = await repository.recent_views(user_id, now)
    published = await repository.recent_publications(user_id)
    signals = [*views, *published]
    items = await repository.available_candidates(
        user_id,
        {category for _, category, _, _ in signals},
        {author.strip().lower() for _, _, author, _ in signals},
    )
    return RecommendationResponse(
        items=[
            _to_list_item_response(item)
            for item in rank_recommendations(items, views, now, published)
        ]
    )


@router.post(
    "/views",
    status_code=status.HTTP_204_NO_CONTENT,
    description=(
        "Send a Bearer JWT to API Gateway. X-User-Id is a trusted internal header "
        "set by Gateway after JWT verification."
    ),
    responses={**unauthorized, 404: {"description": "Published listing not found"}},
)
async def record_recommendation_view(
    payload: RecommendationViewRequest,
    user_id: str = Depends(require_recommendation_user),
    session: AsyncSession = Depends(get_db_session),
) -> None:
    repository = RecommendationRepository(session)
    if not await repository.record_view(user_id, payload.item_id, datetime.now(timezone.utc)):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Published listing not found"
        )
    await session.commit()
