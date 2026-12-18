from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.recommendations import rank_recommendations
from app.domain.models import Item
from app.infrastructure.db.models import (
    CategoryModel,
    ItemModel,
    ItemStockModel,
    RecommendationViewModel,
)
from app.infrastructure.repositories.recommendation_repository import RecommendationRepository


async def test_recommendations_api(client: AsyncClient, test_session: AsyncSession) -> None:
    route = "/catalog/recommendations"
    reader = {"X-User-Id": "reader"}
    other = {"X-User-Id": "other"}
    assert (await client.get(route)).status_code == 401
    assert (await client.post(f"{route}/views", json={"item_id": 1})).status_code == 401
    empty = await client.get(route, headers=reader)
    assert empty.json() == {"items": []}
    assert empty.headers["Cache-Control"] == "private, no-store"

    async def create(title, author, category, stock=1, approved=True, owner="seller"):
        response = await client.post(
            "/catalog/items",
            headers={"X-User-Id": owner, "X-User-Role": "SELLER"},
            json={
                "title": title,
                "author": author,
                "category_id": category,
                "description": "Book",
                "price": 100,
                "stock": stock,
            },
        )
        assert response.status_code == 201
        item_id = response.json()["id"]
        if approved:
            response = await client.patch(
                f"/catalog/items/{item_id}/status",
                headers={"X-User-Id": "moderator", "X-User-Role": "MODERATOR"},
                json={"status": "APPROVED"},
            )
            assert response.status_code == 200
        return item_id

    categories = [
        (await client.post("/catalog/categories", json={"name": name, "slug": name})).json()["id"]
        for name in ("science", "history")
    ]
    first, second = categories
    viewed = await create("Under study", "Author L.", first, stock=0)
    await create("a unique title", "Author L.", second)
    author_match = await create("A Unique Title!", " AUTHOR L. ", second)
    category_match = await create("Science book", "Other author", first)
    newest = await create("History book", "Third author", second)
    pending = await create("Pending", "Author L.", first, approved=False)

    async def recommendation_ids(headers):
        response = await client.get(route, headers=headers)
        assert response.status_code == 200
        return [item["id"] for item in response.json()["items"]]

    cold = await recommendation_ids(reader)
    assert cold == [newest, category_match, author_match]
    assert await recommendation_ids(reader) == cold
    for invalid in (pending, 9999):
        assert (
            await client.post(f"{route}/views", headers=reader, json={"item_id": invalid})
        ).status_code == 404
    assert (
        await client.post(
            f"{route}/views", headers=reader, json={"item_id": viewed, "user_id": "other"}
        )
    ).status_code == 422
    for _ in range(2):
        response = await client.post(f"{route}/views", headers=reader, json={"item_id": viewed})
        assert response.status_code == 204
        assert response.content == b""

    signals = list(await test_session.scalars(select(RecommendationViewModel)))
    assert len(signals) == 1
    assert signals[0].user_id == "reader"
    assert await recommendation_ids(reader) == [author_match, category_match, newest]
    assert await recommendation_ids(other) == cold

    response = await client.delete(
        f"/catalog/items/{viewed}", headers={"X-User-Id": "seller", "X-User-Role": "SELLER"}
    )
    assert response.status_code == 204
    assert await recommendation_ids(reader) == [author_match, category_match, newest]
    repository = RecommendationRepository(test_session)
    await repository.purge_expired(datetime.now(timezone.utc) + timedelta(days=91))
    assert await recommendation_ids(reader) == cold

    own = await create("My publication", "Other author", first, owner="reader")
    for index in range(4):
        await create(f"Unrelated {index}", "Unrelated author", second)
    ranked = await recommendation_ids(reader)
    assert len(ranked) == 4
    assert ranked[0] == category_match
    assert own not in ranked


def test_recommendations_weight_freshness_and_fallback() -> None:
    now = datetime.now(timezone.utc)

    def title(item_id, author, category):
        return Item(
            title=f"Title {item_id}",
            author=author,
            description="Book",
            price=10,
            category_id=category,
            seller_id="seller",
            id=item_id,
        )

    recent = title(1, "Author one", 1)
    older = title(2, "Author two", 2)
    fallback = title(3, "Author three", 3)
    views = [
        (4, 4, "Author two", now - timedelta(days=31)),
        (5, 5, "Author one", now - timedelta(days=6)),
    ]
    assert rank_recommendations([fallback, older, recent], views, now) == [recent, older, fallback]


def test_recommendations_fill_with_unseen_books_before_viewed_books() -> None:
    now = datetime.now(timezone.utc)
    books = [
        Item(
            title=title,
            author=author,
            description="Book",
            price=10,
            category_id=category,
            seller_id="seller",
            id=item_id,
        )
        for item_id, title, author, category in [
            (3, "Already viewed", "Some author", 2),
            (2, "Unseen one", "Author L.", 1),
            (1, "Unseen two", "Other author", 1),
        ]
    ]
    views = [(3, 2, "Some author", now)]
    assert [item.id for item in rank_recommendations(books, views, now)] == [2, 1, 3]


async def test_history_is_limited_to_fifty_recent_signals(test_session: AsyncSession) -> None:
    now = datetime.now(timezone.utc)
    test_session.add_all(
        [
            RecommendationViewModel(
                user_id="reader",
                item_id=item_id,
                category_id=1,
                author="Author",
                viewed_at=now - timedelta(minutes=item_id),
            )
            for item_id in range(1, 56)
        ]
    )
    test_session.add(
        RecommendationViewModel(
            user_id="reader",
            item_id=56,
            category_id=2,
            author="Expired",
            viewed_at=now - timedelta(days=90),
        )
    )
    await test_session.flush()

    result = await RecommendationRepository(test_session).recent_views("reader", now)
    assert [item_id for item_id, _, _, _ in result] == list(range(1, 51))


async def test_duplicate_editions_do_not_exhaust_candidate_pool(test_session: AsyncSession) -> None:
    category = CategoryModel(name="Duplicate pool", slug="duplicate-pool")
    test_session.add(category)
    await test_session.flush()

    titles = ["Older distinct one", "Older distinct two"] + [
        " Same title " if index % 2 else "same title" for index in range(241)
    ]
    books = [
        ItemModel(
            title=title,
            author=" Author " if index % 2 else "author",
            description="Book",
            price=10,
            category_id=category.id,
            seller_id="seller",
            status="APPROVED",
            stock=ItemStockModel(quantity=1),
        )
        for index, title in enumerate(titles)
    ]
    test_session.add_all(books)
    await test_session.flush()

    candidates = await RecommendationRepository(test_session).available_candidates()
    assert [item.id for item in candidates] == [books[-1].id, books[1].id, books[0].id]


@pytest.mark.parametrize("newest_is_duplicate", [False, True])
async def test_duplicate_editions_can_fill_a_distinct_category(
    test_session: AsyncSession, newest_is_duplicate: bool
) -> None:
    first = CategoryModel(name="First category", slug="first-category")
    second = CategoryModel(name="Second category", slug="second-category")
    test_session.add_all([first, second])
    await test_session.flush()

    second_titles = ["First book", "Second book"]
    if newest_is_duplicate:
        second_titles.reverse()
    listings = [("First book", first), *((title, second) for title in second_titles)]
    books = [
        ItemModel(
            title=title,
            author="Author",
            description="Book",
            price=10,
            category_id=category.id,
            seller_id="seller",
            status="APPROVED",
            stock=ItemStockModel(quantity=1),
        )
        for title, category in listings
    ]
    test_session.add_all(books)
    await test_session.flush()

    candidates = await RecommendationRepository(test_session).available_candidates()
    recommendations = rank_recommendations(candidates, [], datetime.now(timezone.utc))
    distinct_second = books[1] if newest_is_duplicate else books[2]
    assert [item.id for item in recommendations] == [distinct_second.id, books[0].id]
