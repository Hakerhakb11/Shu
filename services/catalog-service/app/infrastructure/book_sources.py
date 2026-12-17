"""Streaming readers for local public bibliography snapshots."""

import bz2
import csv
import gzip
import json
import re
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from itertools import islice
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from xml.etree import ElementTree

import mwparserfromhell
from pydantic import ValidationError

from app.application.book_types import BookMetadata, normalize_isbn

SOURCE_ID = re.compile(r"OL[0-9]+[AMW]$")


def open_dump(path: Path):
    if path.suffix == ".gz":
        return gzip.open(path, "rt", encoding="utf-8-sig")
    if path.suffix == ".bz2":
        return bz2.open(path, "rt", encoding="utf-8-sig")
    return path.open(encoding="utf-8-sig")


def dump_records(path: Path, limit: int | None) -> Iterator[tuple[str, dict]]:
    with open_dump(path) as stream:
        for line in islice(stream, limit):
            try:
                _, external_key, _, _, payload = line.rstrip("\n").split("\t", 4)
                key = external_key.rsplit("/", 1)[-1]
                document = json.loads(payload)
                if SOURCE_ID.fullmatch(key) and isinstance(document, dict):
                    yield key, document
                else:
                    yield "", {}
            except ValueError:
                yield "", {}


def string(value, limit: int = 255) -> str | None:
    if not isinstance(value, str):
        return None
    clean = value.replace("\x00", "").strip()
    return clean[:limit] or None


def values(value) -> list:
    if isinstance(value, list):
        return value
    return [value] if isinstance(value, (str, dict)) else []


def source_ids(records, suffix: str) -> list[str]:
    ids = []
    for record in values(records):
        if isinstance(record, dict):
            record = record.get("author", record)
            if isinstance(record, dict):
                key = str(record.get("key", "")).rsplit("/", 1)[-1]
                if SOURCE_ID.fullmatch(key) and key.endswith(suffix):
                    ids.append(key)
    return list(dict.fromkeys(ids))


def known_isbns(values) -> list[str]:
    identifiers = []
    for value in values:
        if not isinstance(value, str):
            continue
        try:
            identifiers.append(normalize_isbn(value))
        except ValueError:
            continue
    return list(dict.fromkeys(identifiers))


def publication_year(value) -> int | None:
    found = re.search(r"(?<!\d)[1-9][0-9]{3}(?!\d)", str(value))
    return int(found.group()) if found else None


def language_code(value: str | None) -> str | None:
    if value:
        code = value.rsplit("/", 1)[-1].lower().split("_")[0]
        if re.fullmatch(r"[a-z]{2,3}", code):
            return {"rus": "ru", "eng": "en"}.get(code, code)
    return None


def edition_language(row: dict) -> str | None:
    languages = [
        language_code(entry.get("key"))
        for entry in values(row.get("languages"))
        if isinstance(entry, dict) and isinstance(entry.get("key"), str)
    ]
    return "ru" if "ru" in languages else next((code for code in languages if code), None)


def book_metadata(**values) -> BookMetadata | None:
    try:
        return BookMetadata(**values)
    except ValidationError:
        return None


def doab_records(path: Path, limit: int | None):
    csv.field_size_limit(2_000_000)
    with open_dump(path) as stream:
        rows = csv.DictReader(stream)
        required = {"dc.title", "dc.description.abstract", "dc.identifier.uri"}
        if not required.issubset(rows.fieldnames or []):
            raise ValueError(f"В CSV DOAB отсутствуют поля: {', '.join(sorted(required))}")
        yield from islice(rows, limit)


def trusted_doab_url(value: str) -> str | None:
    if not value:
        return None
    try:
        parts = urlsplit(value)
    except ValueError:
        return None
    if (
        parts.scheme in ("http", "https")
        and parts.hostname
        in {
            "directory.doabooks.org",
            "handle.net",
            "hdl.handle.net",
            "www.doabooks.org",
        }
        and parts.username is None
        and len(value) <= 500
    ):
        return parts._replace(scheme="https").geturl()
    return None


def wikidata_links(path: Path, limit: int | None):
    with open_dump(path) as stream:
        for line in islice(stream, limit):
            try:
                item = json.loads(line.strip().rstrip(","))
            except ValueError:
                continue
            if not isinstance(item, dict) or item.get("type") != "item":
                continue
            work_ids = set()
            for entry in item.get("claims", {}).get("P648", []):
                if entry.get("rank") == "deprecated":
                    continue
                work = entry.get("mainsnak", {}).get("datavalue", {}).get("value")
                if isinstance(work, str) and work.endswith("W") and SOURCE_ID.fullmatch(work):
                    work_ids.add(work)
            if len(work_ids) != 1:
                continue
            work = next(iter(work_ids))
            for language in ("ru", "en"):
                page = item.get("sitelinks", {}).get(f"{language}wiki", {}).get("title")
                if isinstance(page, str) and page:
                    yield work, language, page


def wiki_lead(wikitext: str) -> str | None:
    code = mwparserfromhell.parse(wikitext)
    leads = code.get_sections(include_headings=False)
    if not leads:
        return None
    lead = leads[0]
    excluded = {"ref", "references", "gallery", "math", "blockquote", "syntaxhighlight"}
    tags = [tag for tag in lead.filter_tags() if str(tag.tag).lower() in excluded]
    for node in [*tags, *lead.filter_external_links()]:
        try:
            lead.remove(node)
        except ValueError:
            pass
    plain = lead.strip_code(normalize=True, collapse=True)
    paragraphs = [" ".join(part.split()) for part in re.split(r"\n\s*\n", plain)]
    return next(
        (
            part
            for part in paragraphs
            if 60 <= len(part) <= 2000
            and not re.search(r"https?://|\[\[|\{\{|[<>]", part, re.IGNORECASE)
        ),
        None,
    )


def wiki_pages(path: Path, titles: sqlite3.Connection, language: str, limit: int | None):
    with open_dump(path) as dump:
        events = ElementTree.iterparse(dump, events=("start", "end"))
        _, root = next(events)
        namespace = root.tag.split("}")[0] + "}" if "}" in root.tag else ""
        count = 0
        for event, page in events:
            if event != "end" or page.tag != f"{namespace}page":
                continue
            name = page.findtext(f"{namespace}title")
            work = titles.execute(
                "SELECT work FROM links WHERE lang = ? AND title = ?", (language, name)
            ).fetchone()
            if work and page.find(f"{namespace}redirect") is None:
                rev = page.find(f"{namespace}revision")
                if rev is not None:
                    revision = rev.findtext(f"{namespace}id")
                    markup = rev.findtext(f"{namespace}text") or ""
                    if revision and revision.isdecimal() and len(markup) <= 1_000_000:
                        description = wiki_lead(markup)
                        if description:
                            yield work[0], revision, description
            root.remove(page)
            count += 1
            if limit is not None and count >= limit:
                break


def wikipedia_records(wikidata: Path, dumps: dict[str, Path], limit: int | None):
    with TemporaryDirectory(prefix="shu-wiki-") as directory:
        with closing(sqlite3.connect(Path(directory) / "links.sqlite")) as db:
            db.execute("CREATE TABLE candidates(work TEXT, lang TEXT, title TEXT)")
            db.executemany(
                "INSERT INTO candidates VALUES (?, ?, ?)", wikidata_links(wikidata, limit)
            )
            db.execute("CREATE INDEX candidate_work ON candidates(work, lang, title)")
            db.execute(
                """CREATE TABLE links AS
                SELECT work, lang, title FROM (
                    SELECT *, COUNT(*) OVER (PARTITION BY lang, title) AS per_title,
                              COUNT(*) OVER (PARTITION BY work, lang) AS per_work
                    FROM candidates
                ) WHERE per_title = 1 AND per_work = 1"""
            )
            db.execute("CREATE INDEX link_page ON links(lang, title)")
            for language, path in dumps.items():
                for work, revision, description in wiki_pages(path, db, language, limit):
                    yield language, work, revision, description
