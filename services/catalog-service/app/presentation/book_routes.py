"""Seller book lookup, photo suggestions and shared description moderation."""

import asyncio
import hashlib
import html
from datetime import datetime
from typing import Annotated
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.application.book_types import (
    BookCandidate,
    BookError,
    BookMetadata,
    BookResult,
    DescriptionSubmission,
    ModerationDecision,
    ModerationEntry,
    Suggestion,
    normalize,
    normalize_isbn,
)
from app.core.config import settings
from app.core.dependencies import get_db_session, require_moderator_role, require_seller_role
from app.infrastructure.book_vision import (
    FORMATS,
    GeminiBookVision,
    make_cover_thumbnail,
    sanitize_image,
)
from app.infrastructure.db.models import ScanGrantModel, UploadedImageModel
from app.infrastructure.repositories.book_repository import BookRepository
from app.infrastructure.repositories.scan_access import ScanAccess
from app.presentation.schemas import ErrorResponse

router = APIRouter(
    prefix="/catalog",
    tags=["Book descriptions"],
    responses={
        403: {"model": ErrorResponse},
        422: {"description": "Некорректный запрос"},
    },
)
Seller = Annotated[tuple[str, str], Depends(require_seller_role)]
Moderator = Annotated[str, Depends(require_moderator_role)]
Session = Annotated[AsyncSession, Depends(get_db_session)]
MAX_PHOTO_BYTES = 8 * 1024 * 1024
MAX_FORM_BYTES = MAX_PHOTO_BYTES + 32 * 1024
RETAKE = "Сфотографируйте одну книгу и добавьте чёткий снимок обложки или выходных данных."


class ScanAllowance(BaseModel):
    remaining: int
    expires_at: datetime | None


class InternalScanGrantRequest(BaseModel):
    seller_id: str = Field(..., min_length=1, max_length=100)
    reference: str = Field(..., min_length=1, max_length=100)
    capacity: int = Field(..., ge=1)
    expires_at: datetime | None = None


class InternalScanGrantResponse(BaseModel):
    seller_id: str
    reference: str
    capacity: int
    expires_at: datetime | None
    created: bool


@router.get("/book-descriptions/authors")
async def authors(
    session: Session, query: Annotated[str | None, Query(max_length=255)] = None
) -> list[str]:
    result = await session.execute(
        text("""
            SELECT DISTINCT metadata_json ->> 'author' AS name FROM book_editions
            WHERE metadata_json ->> 'author' IS NOT NULL
              AND (
                CAST(:query AS TEXT) IS NULL
                OR metadata_json ->> 'author' ILIKE '%' || CAST(:query AS TEXT) || '%'
              )
            ORDER BY name LIMIT 100
        """),
        {"query": query.strip() if query else None},
    )
    return [html.unescape(row[0]).strip() for row in result if row[0]]


@router.get("/book-descriptions/titles")
async def titles(
    session: Session, query: Annotated[str | None, Query(max_length=255)] = None
) -> list[str]:
    result = await session.execute(
        text("""
            SELECT DISTINCT metadata_json ->> 'title' AS title FROM book_editions
            WHERE metadata_json ->> 'title' IS NOT NULL
              AND CAST(:query AS TEXT) IS NOT NULL
              AND metadata_json ->> 'title' ILIKE '%' || CAST(:query AS TEXT) || '%'
            ORDER BY title LIMIT 50
        """),
        {"query": query.strip() if query else None},
    )
    return [row[0] for row in result]


@router.get("/book-descriptions/genres")
async def genres(session: Session) -> list[str]:
    result = await session.execute(
        text("""
            SELECT DISTINCT value
            FROM book_editions, jsonb_array_elements_text(metadata_json::jsonb -> 'genres') AS value
            WHERE value <> ''
            ORDER BY value LIMIT 500
        """)
    )
    return list(result.scalars())


class UploadTooLarge(MultiPartException):
    pass


def get_book_vision() -> GeminiBookVision:
    key = settings.GEMINI_API_KEY
    return GeminiBookVision(key.get_secret_value() if key else None, settings.GEMINI_BOOK_MODEL)


async def photos(request: Request) -> tuple[list[tuple[str, bytes]], str]:
    if request.headers.get("content-type", "").split(";", 1)[0].lower() != "multipart/form-data":
        raise BookError(415, "INVALID_CONTENT_TYPE", "Загрузите фото как multipart/form-data.")

    async def bounded_stream():
        length = 0
        async for chunk in request.stream():
            length += len(chunk)
            if length > MAX_FORM_BYTES:
                raise UploadTooLarge("Upload exceeds maximum size")
            yield chunk

    try:
        form = await MultiPartParser(
            request.headers, bounded_stream(), max_files=3, max_fields=0
        ).parse()
    except UploadTooLarge as exc:
        raise BookError(413, "PHOTOS_TOO_LARGE", "Максимальный размер фотографий — 8 МиБ.") from exc
    except (MultiPartException, ValueError) as exc:
        raise BookError(422, "INVALID_PHOTOS", "Передайте от одной до трёх фотографий.") from exc
    try:
        uploads = form.getlist("photos")
        if not uploads or len(uploads) != len(form.multi_items()):
            raise BookError(422, "INVALID_PHOTOS", "Передайте файлы в поле photos.")
        fingerprint = hashlib.sha256()
        total = 0
        images = []
        for upload in uploads:
            if not isinstance(upload, UploadFile):
                raise BookError(422, "INVALID_PHOTOS", "Передайте файлы в поле photos.")
            image = await upload.read(MAX_PHOTO_BYTES + 1)
            if upload.content_type not in FORMATS:
                raise BookError(415, "INVALID_IMAGE_TYPE", "Загрузите JPEG, PNG или WebP.")
            total += len(image)
            if total > MAX_PHOTO_BYTES:
                raise BookError(413, "PHOTOS_TOO_LARGE", "Максимальный размер фотографий — 8 МиБ.")
            fingerprint.update(hashlib.sha256(image).digest())
            images.append((upload.content_type, image))
        return images, fingerprint.hexdigest()
    finally:
        await form.close()


@router.get(
    "/book-descriptions/lookup",
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
    },
)
async def lookup(
    seller: Seller,
    session: Session,
    isbn: Annotated[str | None, Query(max_length=32)] = None,
    title: Annotated[str | None, Query(max_length=255)] = None,
    author: Annotated[str | None, Query(max_length=255)] = None,
    publisher: Annotated[str | None, Query(max_length=255)] = None,
    year: Annotated[int | None, Query(ge=1, le=9999)] = None,
) -> BookResult:
    try:
        book = BookMetadata(isbn=isbn, title=title, author=author, publisher=publisher, year=year)
    except ValidationError as exc:
        raise BookError(422, "INVALID_EDITION_KEY", "Проверьте ISBN и поля издания.") from exc
    if not book.identity:
        raise BookError(422, "INVALID_EDITION_KEY", "Укажите ISBN или все четыре поля издания.")
    result = await BookRepository(session).lookup(book)
    if result is None:
        raise BookError(404, "EDITION_NOT_FOUND", "Издание не найдено.")
    return result


@router.get("/book-descriptions/search")
async def search(
    seller: Seller,
    session: Session,
    title: Annotated[str, Query(min_length=2, max_length=255)],
    author: Annotated[str | None, Query(max_length=255)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0, le=5000)] = 0,
) -> list[BookCandidate]:
    return await BookRepository(session).search(title, author, limit, offset)


@router.get("/book-descriptions/editions/{edition_id}", responses={404: {"model": ErrorResponse}})
async def edition(edition_id: str, seller: Seller, session: Session) -> BookResult:
    return await BookRepository(session).get_edition(edition_id)


@router.post("/book-descriptions", status_code=201)
async def submit(
    payload: DescriptionSubmission, seller: Seller, session: Session
) -> ModerationEntry:
    return await BookRepository(session).submit(seller[0], payload)


@router.get("/moderation/book-descriptions")
async def pending(
    moderator: Moderator,
    session: Session,
    after: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> list[ModerationEntry]:
    return await BookRepository(session).moderation(after, limit)


@router.patch(
    "/moderation/book-descriptions/{description_id}",
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
    },
)
async def decide(
    description_id: int, payload: ModerationDecision, moderator: Moderator, session: Session
) -> ModerationEntry:
    return await BookRepository(session).decide(description_id, payload.state)


@router.get("/book-descriptions/usage")
async def usage(seller: Seller, session: Session) -> list[ScanAllowance]:
    return [
        ScanAllowance(remaining=remaining, expires_at=grant.expires_at)
        for grant, remaining in await ScanAccess(session).usage(seller[0])
    ]


@router.get("/internal/scan-grants/{seller_id}", include_in_schema=False)
async def internal_scan_usage(seller_id: str, session: Session) -> list[ScanAllowance]:
    """Internal endpoint for payment-service to inspect seller scan allowances."""
    return [
        ScanAllowance(remaining=remaining, expires_at=grant.expires_at)
        for grant, remaining in await ScanAccess(session).usage(seller_id)
    ]


@router.post("/internal/scan-grants", include_in_schema=False)
async def internal_issue_scan_grant(
    payload: InternalScanGrantRequest,
    session: Session,
) -> InternalScanGrantResponse:
    """Internal idempotent endpoint for payment-service to issue scan grants."""
    existing = await session.scalar(
        select(ScanGrantModel).where(ScanGrantModel.reference == payload.reference)
    )
    if existing is not None:
        return InternalScanGrantResponse(
            seller_id=existing.seller_id,
            reference=existing.reference,
            capacity=existing.capacity,
            expires_at=existing.expires_at,
            created=False,
        )

    grant = ScanGrantModel(
        seller_id=payload.seller_id,
        reference=payload.reference,
        capacity=payload.capacity,
        expires_at=payload.expires_at,
    )
    session.add(grant)
    await session.commit()
    await session.refresh(grant)
    return InternalScanGrantResponse(
        seller_id=grant.seller_id,
        reference=grant.reference,
        capacity=grant.capacity,
        expires_at=grant.expires_at,
        created=True,
    )


async def recognize(
    vision: GeminiBookVision, session: AsyncSession, images: list[bytes]
) -> Suggestion:
    status, book, facts = await vision.read(images)
    if status == "unsupported_content":
        return Suggestion(status="unsupported_content", hint="Загрузите фотографию книги.")
    if status == "needs_more_info" or book is None:
        return Suggestion(status="needs_more_info", hint=RETAKE)
    try:
        repository = BookRepository(session)
        existing = await repository.lookup(book)
        local_match = False
        if existing is None and book.title and book.author and len(normalize(book.title)) >= 2:
            candidates = await repository.search(book.title, book.author, limit=20)
            local_match = any(
                normalize(candidate.book.title or "") == normalize(book.title)
                and normalize(candidate.book.author or "") == normalize(book.author)
                for candidate in candidates
            )
    except BookError as exc:
        if exc.code != "AMBIGUOUS_EDITION":
            raise
        return Suggestion(status="needs_more_info", hint=RETAKE)
    finally:
        await session.rollback()
    if existing is not None:
        metadata = {
            key: value
            for key, value in existing.book.model_dump(exclude_none=True).items()
            if value != []
        }
        book = book.model_copy(update=metadata)
    if not book.title or not book.author:
        return Suggestion(status="needs_more_info", hint=RETAKE)
    if existing is not None and existing.description:
        return Suggestion(status="library", result=existing.model_copy(update={"book": book}))
    if existing is None and not local_match and not await external_match(book):
        return Suggestion(status="needs_more_info", hint=RETAKE)
    try:
        async with asyncio.timeout(30):
            description = await vision.annotate(book, facts)
    except (BookError, TimeoutError):
        description = None
    return Suggestion(
        status="generated",
        hint=None if description else "Книга найдена. Добавьте аннотацию вручную.",
        result=BookResult(
            edition_id=existing.edition_id if existing else None,
            book=book,
            description=description,
        ),
    )


async def external_match(book: BookMetadata) -> bool:
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response = await client.get(
                "https://openlibrary.org/search.json",
                params={
                    "title": book.title,
                    "author": book.author,
                    "fields": "title,author_name,isbn",
                    "limit": 10,
                },
            )
            response.raise_for_status()
            documents = response.json().get("docs", [])
    except (httpx.HTTPError, ValueError, AttributeError):
        return False
    title = normalize(book.title or "")
    author = normalize(book.author or "")
    return any(
        (book.isbn and any(normalize_isbn(isbn) == book.isbn for isbn in item.get("isbn", [])))
        or (
            normalize(item.get("title") or "") == title
            and any(normalize(name) == author for name in item.get("author_name", []))
        )
        for item in documents
    )


@router.get("/images/{image_id}", include_in_schema=False)
async def get_uploaded_image(image_id: str, session: Session) -> Response:
    """Serve stored book cover image uploaded during photo recognition."""
    row = await session.get(UploadedImageModel, image_id)
    if row is None:
        raise BookError(404, "IMAGE_NOT_FOUND", "Изображение не найдено.")
    return Response(
        content=row.data,
        media_type=row.content_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.post(
    "/book-descriptions/suggest",
    responses={code: {"model": ErrorResponse} for code in (402, 409, 413, 415, 429, 502, 503)},
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["photos"],
                        "properties": {
                            "photos": {
                                "type": "array",
                                "minItems": 1,
                                "maxItems": 3,
                                "items": {"type": "string", "format": "binary"},
                            },
                        },
                    },
                }
            },
        }
    },
)
async def suggest(
    request: Request,
    seller: Seller,
    session: Session,
    request_key: Annotated[str, Header(alias="Idempotency-Key", pattern=r"^[!-~]{1,128}$")],
    vision: Annotated[GeminiBookVision, Depends(get_book_vision)],
) -> Suggestion:
    uploads, fingerprint = await photos(request)
    access = ScanAccess(session)
    lease = await access.reserve(seller[0], request_key, fingerprint)
    if isinstance(lease, dict):
        if "error" in lease:
            raise BookError(**lease["error"])
        return Suggestion.model_validate(lease["response"])
    try:
        async with asyncio.timeout(60):
            images = [
                await run_in_threadpool(sanitize_image, content_type, image)
                for content_type, image in uploads
            ]
            result = await recognize(vision, session, images)
    except TimeoutError:
        error = BookError(503, "VISION_TIMEOUT", "Распознавание заняло слишком много времени.")
    except BookError as exc:
        error = exc
    else:
        if result.status in ("library", "generated") and result.result is not None and uploads:
            thumb = await run_in_threadpool(make_cover_thumbnail, uploads[0][0], uploads[0][1])
            image_id = uuid4().hex
            session.add(
                UploadedImageModel(
                    id=image_id,
                    content_type="image/jpeg",
                    data=thumb,
                )
            )
            result.result.cover_image_url = f"/catalog/images/{image_id}"
        await access.finish(
            lease,
            {"response": result.model_dump(mode="json")},
            charged=result.status in ("library", "generated"),
        )
        return result
    await session.rollback()
    await access.finish(
        lease,
        {"error": {"status": error.status, "code": error.code, "message": str(error)}},
        charged=False,
    )
    raise error
