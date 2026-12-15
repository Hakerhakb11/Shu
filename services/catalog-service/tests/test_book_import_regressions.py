import csv

import pytest

from app.application.book_types import BookError, BookMetadata, DescriptionSubmission
from app.infrastructure.book_import import BookImport, first
from app.infrastructure.repositories.book_repository import BookRepository

METADATA = {
    "title": "The Sea; A History",
    "author": "Anne Author",
    "publisher": "Press",
    "year": 1979,
}
ISBN = "9780306406157"


def ol_record(source_id, **fields):
    return (
        source_id,
        {
            "title": METADATA["title"],
            "by_statement": METADATA["author"],
            "publishers": [METADATA["publisher"]],
            "publish_date": str(METADATA["year"]),
            **fields,
        },
        "en",
    )


def test_doab_scalar_preserves_semicolons():
    assert first({"dc.title": METADATA["title"]}, "dc.title") == METADATA["title"]


async def test_import_keeps_distinct_editions_without_isbn(test_session):
    repo = BookRepository(test_session)
    importer = BookImport(repo, True, None)
    batch = (
        ol_record("OL101M", physical_format="hardcover", number_of_pages=100),
        ol_record("OL102M", physical_format="paperback", number_of_pages=200),
    )
    await importer.load_edition_batch(batch)
    await importer.load_edition_batch(batch)
    candidates = await repo.search("The Sea", None, 10)
    assert {candidate.book.pages for candidate in candidates} == {100, 200}
    assert len(candidates) == 2
    with pytest.raises(BookError) as error:
        await repo.lookup(BookMetadata(**METADATA))
    assert error.value.code == "AMBIGUOUS_EDITION"
    first_edition = candidates[0]
    request = DescriptionSubmission(
        book=first_edition.book,
        edition_id=first_edition.edition_id,
        description="For this edition.",
    )
    entry = await repo.submit("seller", request)
    await repo.decide(entry.id, "approved")
    assert (await repo.get_edition(first_edition.edition_id)).description == request.description
    assert (await repo.get_edition(candidates[1].edition_id)).description is None


@pytest.mark.parametrize("doab_first", [True, False])
async def test_doab_annotation_available_in_either_import_order(test_session, tmp_path, doab_first):
    repo = BookRepository(test_session)
    importer = BookImport(repo, True, None)
    path = tmp_path / "doab.csv"
    row = {
        "dc.title": "The Sea",
        "dc.contributor.author": METADATA["author"],
        "dc.description.abstract": "A history of the sea.",
        "dc.identifier.uri": "https://directory.doabooks.org/handle/example",
        "dc.publisher": METADATA["publisher"],
        "dc.date.issued": str(METADATA["year"]),
    }
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=row)
        writer.writeheader()
        writer.writerow(row)
    book = BookMetadata(**(METADATA | {"title": "The Sea"}))
    ol = (ol_record("OL101M", title="The Sea", isbn_13=[ISBN]),)
    if doab_first:
        await importer.load_doab(path)
        original = await repo.lookup(book)
        assert original.description == row["dc.description.abstract"]
    await importer.load_edition_batch(ol)
    await importer.load_doab(path)
    await importer.load_edition_batch(ol)
    by_isbn = await repo.lookup(BookMetadata(isbn=ISBN))
    by_metadata = await repo.lookup(book)
    assert by_isbn.description == by_metadata.description == row["dc.description.abstract"]
    assert by_isbn.attribution.source == "doab"
    assert by_isbn.edition_id == by_metadata.edition_id
    assert (await importer.report())["editions_in_catalog"] == 1
    if doab_first:
        assert by_isbn.edition_id == original.edition_id
        assert by_isbn.description_id == original.description_id


async def test_moderation_replaces_text_without_invalidating_history(test_session):
    repo = BookRepository(test_session)
    book = BookMetadata(**METADATA)
    previous_id = None
    for text in ("First version.", "Revised version."):
        proposal = await repo.submit("seller", DescriptionSubmission(book=book, description=text))
        assert (await repo.decide(proposal.id, "approved")).state == "approved"
        assert (await repo.lookup(book)).description == text
        if previous_id is not None:
            assert (await repo.decide(previous_id, "approved")).state == "approved"
            assert await repo.attribution(previous_id, "First version.") is None
        previous_id = proposal.id
