"""Batch loading of identifiers, editions and descriptions from approved data feeds."""

import hashlib
import re
from collections import Counter, defaultdict
from html.parser import HTMLParser
from itertools import batched
from pathlib import Path

from sqlalchemy import and_, case, exists, func, or_, select, update

from app.infrastructure import book_sources as sources
from app.infrastructure.db.models import BookAuthorModel as Author
from app.infrastructure.db.models import BookDescriptionModel as Description
from app.infrastructure.db.models import BookEditionModel as Edition
from app.infrastructure.db.models import BookWorkModel as Work
from app.infrastructure.repositories.book_repository import BookRepository

LICENSE_URLS = {
    "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
    "CC-BY-SA-4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
}
GENRES = {
    "детектив": ("mystery", "detective", "crime", "детектив"),
    "фантастика": ("science fiction", "фантастика"),
    "фэнтези": ("fantasy", "фэнтези"),
    "детские книги": ("juvenile", "children", "детская литература"),
    "комиксы": ("comics", "graphic novels", "комиксы"),
    "биографии": ("biography", "autobiography", "биография"),
    "история": ("history", "история"),
    "поэзия": ("poetry", "поэзия"),
    "художественная литература": ("fiction", "novel", "роман"),
    "наука и образование": ("science", "education", "textbook", "наука", "учебник"),
}


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.pieces = []
        self.suppressed = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.suppressed = True
        if tag in ("p", "br", "li"):
            self.pieces.append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.suppressed = False

    def handle_data(self, data):
        if not self.suppressed:
            self.pieces.append(data)


def doab_fields(row: dict, field: str) -> list[str]:
    return doab_values(row, field, r"\|\|" if field == "dc.description.abstract" else r"\|\||;")


def doab_values(row: dict, field: str, delimiter: str) -> list[str]:
    return [
        value.strip()
        for key, raw in row.items()
        if key and (key == field or key.startswith(field + "[")) and isinstance(raw, str)
        for value in re.split(delimiter, raw)
        if value.strip()
    ]


def licensed_text(
    *,
    edition: str | None = None,
    work: str | None = None,
    description: str,
    language: str | None,
    source: str,
    url: str,
    license_id: str,
    origin: str,
    modified: bool,
) -> dict:
    return {
        "edition_id": edition,
        "work_id": work,
        "description": description,
        "language": language,
        "origin_key": origin,
        "state": "approved",
        "attribution": {
            "source": source,
            "source_url": url,
            "license": license_id,
            "license_url": LICENSE_URLS[license_id],
            "language": language,
            "modified": modified,
        },
    }


class BookImport:
    def __init__(self, repository: BookRepository, dry_run: bool, limit: int | None):
        self.repo = repository
        self.session = repository.session
        self.dry_run = dry_run
        self.limit = limit
        self.stats: Counter = Counter()
        self.languages: Counter = Counter()
        self.genres: Counter = Counter()

    async def insert(self, model, records: list[dict], counter: str) -> None:
        if not records:
            return
        rows = await self.session.execute(
            self.repo.insert(model).values(records).on_conflict_do_nothing().returning(1)
        )
        inserted = len(rows.all())
        self.stats[f"{counter}_inserted"] += inserted
        self.stats[f"{counter}_duplicates"] += len(records) - inserted

    async def batch_done(self) -> None:
        if not self.dry_run:
            await self.session.commit()

    async def load_authors(self, path: Path) -> None:
        for batch in batched(sources.dump_records(path, self.limit), 500):
            authors = [
                {"source_id": key, "name": name}
                for key, record in batch
                if key.endswith("A") and (name := sources.string(record.get("name")))
            ]
            self.stats["authors_skipped"] += len(batch) - len(authors)
            await self.insert(Author, authors, "authors")
            await self.batch_done()

    async def load_works(self, path: Path) -> None:
        for batch in batched(sources.dump_records(path, self.limit), 500):
            works = [
                {
                    "source_id": key,
                    "title": title,
                    "authors": sources.source_ids(record.get("authors"), "A"),
                    "genres": genres_from(record),
                }
                for key, record in batch
                if key.endswith("W") and (title := sources.string(record.get("title")))
            ]
            self.stats["works_skipped"] += len(batch) - len(works)
            await self.insert(Work, works, "works")
            await self.batch_done()

    async def load_editions(self, path: Path) -> None:
        for russian in (True, False):
            editions = (
                (key, record, language)
                for key, record in sources.dump_records(path, self.limit)
                if ((language := sources.edition_language(record)) == "ru") == russian
            )
            for batch in batched(editions, 500):
                await self.load_edition_batch(batch)
                await self.batch_done()

    async def load_edition_batch(self, batch: tuple) -> None:
        links = {key: sources.source_ids(record.get("works"), "W") for key, record, _ in batch}
        work_ids = {work for ids in links.values() for work in ids}
        works = {
            work.source_id: work
            for work in await self.session.scalars(select(Work).where(Work.source_id.in_(work_ids)))
        }
        author_links = {
            key: sources.source_ids(record.get("authors"), "A") for key, record, _ in batch
        }
        author_ids = {author for ids in author_links.values() for author in ids}
        author_ids.update(author for work in works.values() for author in work.authors)
        authors = dict(
            (
                await self.session.execute(
                    select(Author.source_id, Author.name).where(Author.source_id.in_(author_ids))
                )
            ).all()
        )
        records = []
        for key, row, language in batch:
            if not key.endswith("M"):
                self.stats["editions_skipped"] += 1
                continue
            work = works.get(links[key][0]) if len(links[key]) == 1 else None
            title = sources.string(row.get("title")) or (work.title if work else None)
            names = [
                authors[author]
                for author in (author_links[key] or (work.authors if work else []))
                if author in authors
            ]
            author = sources.string(", ".join(names)) or sources.string(row.get("by_statement"))
            publisher = next(
                filter(None, map(sources.string, sources.values(row.get("publishers")))), None
            )
            isbns = sources.known_isbns(
                sources.values(row.get("isbn_13")) + sources.values(row.get("isbn_10"))
            )
            genres = genres_from(row) or (work.genres if work else [])
            pages = row.get("number_of_pages")
            for isbn in isbns or [None]:
                book = sources.book_metadata(
                    title=title,
                    author=author,
                    publisher=publisher,
                    isbn=isbn,
                    language=language,
                    year=sources.publication_year(row.get("publish_date")),
                    genres=genres,
                    pages=pages if type(pages) is int and 0 < pages <= 100000 else None,
                    binding=sources.string(row.get("physical_format")),
                )
                if book is None or book.title is None:
                    self.stats["editions_skipped"] += 1
                    continue
                records.append(
                    self.repo.edition_values(book, work.source_id if work else None, key)
                )
                self.languages[book.language or "unknown"] += 1
                count_genres(self.genres, book.genres)
        records = await self.reconcile_legacy_editions(records)
        await self.insert(Edition, records, "editions")
        # A seller may have created the same ISBN before the first reference import.
        index = {row["key"]: row["work_id"] for row in records if row["work_id"]}
        if index:
            await self.session.execute(
                update(Edition)
                .where(Edition.key.in_(index), Edition.work_id.is_(None))
                .values(work_id=case(index, value=Edition.key))
            )

    async def reconcile_legacy_editions(self, records: list[dict]) -> list[dict]:
        candidates = defaultdict(dict)
        for record in records:
            if edition_key := record["edition_key"]:
                candidates[edition_key][record["key"]] = record
        if not candidates:
            return records
        existing = list(
            await self.session.scalars(
                select(Edition)
                .where(Edition.edition_key.in_(candidates))
                .order_by(Edition.key)
                .with_for_update()
            )
        )
        known_keys = {edition.key for edition in existing}
        candidate_isbns = {record["isbn"] for record in records if record["isbn"]}
        known_isbns = set(
            await self.session.scalars(
                select(Edition.isbn).where(Edition.isbn.in_(candidate_isbns))
            )
        )
        merged = set()
        enriched_isbns = set(known_isbns)
        for edition in existing:
            if edition.key != f"edition:{edition.edition_key}":
                continue
            matches = [
                candidate
                for candidate in candidates[edition.edition_key].values()
                if candidate["key"] not in known_keys
                and (
                    not candidate["isbn"]
                    or candidate["isbn"] not in enriched_isbns
                    or candidate["isbn"] == edition.isbn
                )
                and compatible_edition(edition, candidate)
            ]
            if len(matches) != 1:
                continue
            match = matches[0]
            merged.add(match["key"])
            if match["isbn"]:
                edition.isbn = match["isbn"]
                enriched_isbns.add(match["isbn"])
            edition.open_library_id = match["open_library_id"]
            edition.work_id = match["work_id"] or edition.work_id
            metadata = {
                field: value for field, value in match["metadata_json"].items() if value is not None
            }
            edition.metadata_json = {**edition.metadata_json, **metadata}
        if merged:
            await self.session.flush()
            self.stats["editions_reconciled"] += len(merged)
        return [record for record in records if record["key"] not in merged]

    async def load_doab(self, path: Path) -> None:
        for batch in batched(sources.doab_records(path, self.limit), 500):
            editions = {}
            descriptions = []
            for row in batch:
                url = sources.trusted_doab_url(first(row, "dc.identifier.uri") or "")
                texts = doab_fields(row, "dc.description.abstract")
                kind = (first(row, "dc.type") or "").casefold()
                if not url or not texts or "chapter" in kind:
                    self.stats["doab_skipped"] += 1
                    continue
                parser = PlainText()
                parser.feed(texts[0])
                plain = sources.string(" ".join("".join(parser.pieces).split()), 12000)
                language = sources.language_code(
                    first(row, "dc.language") or first(row, "dc.language.iso")
                )
                isbns = sources.known_isbns(
                    [
                        value
                        for field in ("BITSTREAM_ISBN", "oapen.relation.isbn", "dc.identifier.isbn")
                        for value in doab_fields(row, field)
                    ]
                )
                page_count = first(row, "oapen.pages") or ""
                for isbn in isbns or [None]:
                    book = sources.book_metadata(
                        title=sources.string(first(row, "dc.title")),
                        author=sources.string(
                            ", ".join(
                                doab_fields(row, "dc.contributor.author")
                                or doab_fields(row, "dc.contributor.editor")
                            )
                        ),
                        isbn=isbn,
                        publisher=sources.string(
                            first(row, "oapen.relation.isPublishedBy_publisher.name")
                            or first(row, "oapen.imprint")
                            or first(row, "dc.publisher")
                        ),
                        year=sources.publication_year(first(row, "dc.date.issued")),
                        language=language,
                        pages=int(page_count)
                        if re.fullmatch(r"[1-9][0-9]{0,4}", page_count)
                        else None,
                        genres=genres_from(
                            {
                                "subjects": [
                                    *doab_fields(row, "dc.subject.classification.description"),
                                    *doab_fields(row, "dc.subject.other"),
                                    *doab_fields(row, "dc.subject"),
                                ]
                            }
                        ),
                    )
                    if not plain or not book or not book.title or not book.identity:
                        self.stats["doab_skipped"] += 1
                        continue
                    edition_id = book.identity
                    if book.isbn is not None:
                        existing_key = await self.session.scalar(
                            select(Edition.key).where(Edition.isbn == book.isbn)
                        )
                        if existing_key:
                            edition_id = existing_key
                    else:
                        matches = list(
                            await self.session.scalars(
                                select(Edition.key)
                                .where(Edition.edition_key == book.edition_key)
                                .limit(2)
                            )
                        )
                        if len(matches) > 1:
                            self.stats["doab_ambiguous"] += 1
                            continue
                        if matches:
                            edition_id = matches[0]
                    if edition_id == book.identity:
                        editions[edition_id] = self.repo.edition_values(book)
                    external = hashlib.sha256(f"{url}|{edition_id}".encode()).hexdigest()
                    descriptions.append(
                        licensed_text(
                            edition=edition_id,
                            description=plain,
                            language=language,
                            source="doab",
                            url=url,
                            license_id="CC0-1.0",
                            origin=f"doab:{external}",
                            modified=plain != texts[0],
                        )
                    )
            await self.insert(Edition, list(editions.values()), "doab_editions")
            await self.insert(Description, descriptions, "doab_descriptions")
            await self.batch_done()

    async def load_wikipedia(self, wikidata: Path, dumps: dict[str, Path]) -> None:
        for batch in batched(sources.wikipedia_records(wikidata, dumps, self.limit), 500):
            works = set(
                await self.session.scalars(
                    select(Work.source_id).where(Work.source_id.in_({row[1] for row in batch}))
                )
            )
            descriptions = [
                licensed_text(
                    work=work,
                    description=description,
                    language=language,
                    source="wikipedia",
                    url=f"https://{language}.wikipedia.org/w/index.php?oldid={revision}",
                    license_id="CC-BY-SA-4.0",
                    origin=f"wikipedia:{language}:{work}",
                    modified=True,
                )
                for language, work, revision, description in batch
                if work in works
            ]
            self.stats["wikipedia_unmatched"] += len(batch) - len(descriptions)
            await self.insert(Description, descriptions, "wikipedia_descriptions")
            await self.batch_done()

    async def report(self) -> dict:
        has_text = exists(
            select(Description.id).where(
                self.repo.is_published(),
                or_(
                    Description.edition_id == Edition.key,
                    and_(Edition.work_id.is_not(None), Description.work_id == Edition.work_id),
                ),
            )
        )
        total = await self.session.scalar(select(func.count()).select_from(Edition))
        described = await self.session.scalar(
            select(func.count()).select_from(Edition).where(has_text)
        )
        return {
            "dry_run": self.dry_run,
            "counts": dict(self.stats),
            "open_library_languages_seen": dict(self.languages),
            "open_library_genres_seen": dict(self.genres),
            "editions_in_catalog": total,
            "editions_with_annotation": described,
        }


def first(row: dict, field: str) -> str | None:
    return next(iter(doab_values(row, field, r"\|\|")), None)


def compatible_edition(legacy: Edition, incoming: dict) -> bool:
    if legacy.open_library_id and legacy.open_library_id != incoming["open_library_id"]:
        return False
    if legacy.isbn and incoming["isbn"] and legacy.isbn != incoming["isbn"]:
        return False
    return all(
        not legacy.metadata_json.get(field)
        or not incoming["metadata_json"].get(field)
        or legacy.metadata_json[field] == incoming["metadata_json"][field]
        for field in ("pages", "binding")
    )


def genres_from(row: dict) -> list[str]:
    values = sources.values(row.get("genres")) + sources.values(row.get("subjects"))
    return list(dict.fromkeys(value for item in values if (value := sources.string(item))))[:50]


def count_genres(counter: Counter, genres: list[str]) -> None:
    text = " ".join(genres).casefold()
    labels = [
        genre
        for genre, words in GENRES.items()
        if any(re.search(rf"\b{re.escape(word)}\b", text) for word in words)
    ]
    counter.update(labels or ["прочее"])
