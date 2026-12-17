from datetime import datetime, timedelta, timezone

from app.application.book_types import normalize
from app.domain.models import Item

HISTORY_LIMIT = 50
CANDIDATE_LIMIT = 240
RECOMMENDATION_LIMIT = 12
VIEW_INTERVAL = timedelta(hours=24)
RETENTION = timedelta(days=90)


def rank_recommendations(
    items: list[Item], views: list[tuple[int, int, str, datetime]], now: datetime
) -> list[Item]:
    viewed = {item_id for item_id, _, _, _ in views}
    authors: dict[str, int] = {}
    categories: dict[int, int] = {}
    for _, category, author, viewed_at in views:
        age = (
            now - viewed_at.replace(tzinfo=timezone.utc)
            if viewed_at.tzinfo is None
            else now - viewed_at
        )
        weight = 3 if age < timedelta(days=7) else 2 if age < timedelta(days=30) else 1
        normalized_author = normalize(author)
        authors[normalized_author] = authors.get(normalized_author, 0) + 2 * weight
        categories[category] = categories.get(category, 0) + weight

    def score(item: Item) -> int:
        return authors.get(normalize(item.author), 0) + categories.get(item.category_id, 0)

    personalized = sorted(
        (item for item in items if item.id not in viewed and score(item)),
        key=lambda item: (-score(item), -(item.id or 0)),
    )
    fallback = [item for item in items if item.id not in viewed]
    already_viewed = [item for item in items if item.id in viewed]
    chosen: list[Item] = []
    identities: set[tuple[str, str]] = set()
    for pool in (personalized, fallback, already_viewed):
        while pool and len(chosen) < RECOMMENDATION_LIMIT:
            index = next(
                (
                    index
                    for index, item in enumerate(pool)
                    if not chosen or item.category_id != chosen[-1].category_id
                ),
                0,
            )
            item = pool.pop(index)
            identity = (normalize(item.title), normalize(item.author))
            if identity not in identities:
                identities.add(identity)
                chosen.append(item)
    return chosen
