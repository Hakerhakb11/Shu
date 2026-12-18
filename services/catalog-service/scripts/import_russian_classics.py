import asyncio
import os
from collections.abc import Iterable

import asyncpg
import httpx

LIMIT = 1000
QUERY = 'subject:"Russian literature" language:rus'


def values(items: Iterable[str | None], limit: int = 20) -> list[str]:
    result = []
    for item in items:
        value = str(item).strip()
        if value and value not in result:
            result.append(value)
        if len(result) == limit:
            break
    return result


async def main() -> None:
    database_url = os.environ.get(
        "CATALOG_DATABASE_URL",
        "postgresql://catalog_user:catalog_password@catalog-postgres:5432/catalog_db",
    )
    connection = await asyncpg.connect(database_url)
    inserted = 0
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(
                "https://openlibrary.org/search.json",
                params={
                    "q": QUERY,
                    "limit": LIMIT,
                    "fields": (
                        "key,title,author_name,first_publish_year,isbn,publisher,"
                        "number_of_pages_median,language,subject,edition_key,work_key"
                    ),
                },
            )
            response.raise_for_status()
            documents = response.json().get("docs", [])
        for document in documents:
            title = str(document.get("title") or "").strip()
            authors = values(document.get("author_name", []), 8)
            edition_keys = values(document.get("edition_key", []), 1)
            if not title or not authors or not edition_keys:
                continue
            edition_key = edition_keys[0]
            isbn = next(iter(values(document.get("isbn", []), 1)), None)
            metadata = {
                "title": title,
                "author": ", ".join(authors),
                "isbn": isbn,
                "publisher": next(iter(values(document.get("publisher", []), 1)), None),
                "year": document.get("first_publish_year"),
                "pages": document.get("number_of_pages_median"),
                "binding": None,
                "language": "ru",
                "genres": values(document.get("subject", [])),
            }
            result = await connection.execute(
                """
                INSERT INTO book_editions
                    (key, isbn, open_library_id, title_key, author_key, edition_key, work_id,
                     metadata_json)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
                ON CONFLICT DO NOTHING
                """,
                f"olclassic:{edition_key}",
                isbn,
                f"/books/{edition_key}",
                title,
                ", ".join(authors),
                edition_key,
                document.get("work_key", [None])[0] if document.get("work_key") else None,
                __import__("json").dumps(metadata, ensure_ascii=False),
            )
            inserted += result == "INSERT 0 1"
        print({"requested": LIMIT, "inserted": inserted})
    finally:
        await connection.close()


asyncio.run(main())
