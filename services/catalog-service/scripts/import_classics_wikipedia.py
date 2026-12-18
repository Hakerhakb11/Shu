import asyncio
import json
import os
import re

import asyncpg
import httpx

API = "https://ru.wikipedia.org/w/api.php"
LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"


def clean(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


async def main() -> None:
    database_url = os.environ.get(
        "CATALOG_DATABASE_URL",
        "postgresql://catalog_user:catalog_password@catalog-postgres:5432/catalog_db",
    )
    connection = await asyncpg.connect(database_url)
    inserted = 0
    found = 0
    try:
        editions = await connection.fetch(
            "SELECT key, work_id, metadata_json FROM book_editions WHERE key LIKE 'olclassic:%'"
        )
        async with httpx.AsyncClient(
            timeout=30, headers={"User-Agent": "Shu-book-catalog/1.0"}
        ) as client:
            for edition in editions[:100]:
                metadata = json.loads(edition["metadata_json"])
                title = clean(metadata.get("title", ""))
                author = clean(metadata.get("author", ""))
                if not title or not author:
                    continue
                search = await client.get(
                    API,
                    params={
                        "action": "query",
                        "list": "search",
                        "srsearch": f'intitle:"{title}" {author.split(",")[0]}',
                        "srlimit": 1,
                        "format": "json",
                        "formatversion": 2,
                    },
                )
                if search.status_code == 429:
                    await asyncio.sleep(5)
                    continue
                search.raise_for_status()
                hits = search.json().get("query", {}).get("search", [])
                if not hits:
                    continue
                page_title = hits[0]["title"]
                page = await client.get(
                    API,
                    params={
                        "action": "query",
                        "prop": "extracts|info",
                        "titles": page_title,
                        "explaintext": 1,
                        "exintro": 1,
                        "inprop": "url",
                        "format": "json",
                        "formatversion": 2,
                    },
                )
                page.raise_for_status()
                pages = page.json().get("query", {}).get("pages", [])
                extract = clean(pages[0].get("extract", "")) if pages else ""
                if len(extract) < 120:
                    continue
                await asyncio.sleep(0.4)
                found += 1
                source_url = pages[0].get("fullurl") or (
                    f"https://ru.wikipedia.org/wiki/{page_title.replace(' ', '_')}"
                )
                origin = f"wikipedia:ru:{page_title}"
                result = await connection.execute(
                    """
                    INSERT INTO book_descriptions
                        (edition_id, work_id, submission, seller_id, state, description,
                         language, attribution, origin_key)
                    VALUES ($1, $2, NULL, NULL, 'approved', $3, 'ru', $4::jsonb, $5)
                    ON CONFLICT DO NOTHING
                    """,
                    edition["key"],
                    edition["work_id"],
                    extract[:12000],
                    json.dumps(
                        {
                            "source": "wikipedia",
                            "source_url": source_url,
                            "license": "CC-BY-SA-4.0",
                            "license_url": LICENSE_URL,
                            "language": "ru",
                            "modified": True,
                        },
                        ensure_ascii=False,
                    ),
                    origin,
                )
                inserted += result == "INSERT 0 1"
        print({"editions": len(editions), "matched": found, "inserted": inserted})
    finally:
        await connection.close()


asyncio.run(main())
