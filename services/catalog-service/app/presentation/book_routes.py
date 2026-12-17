"""Seller book lookup, photo suggestions and shared description moderation."""

import asyncio
import hashlib
import html
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, ValidationError
from sqlalchemy import text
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
)
from app.core.config import settings
from app.core.dependencies import get_db_session, require_moderator_role, require_seller_role
from app.infrastructure.book_vision import FORMATS, GeminiBookVision, sanitize_image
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
        """), {"query": query.strip() if query else None}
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
        """), {"query": query.strip() if query else None}
    )
    return [row[0] for row in result]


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


async def recognize(
    vision: GeminiBookVision, session: AsyncSession, images: list[bytes]
) -> Suggestion:
    status, book, facts = await vision.read(images)
    if status == "unsupported_content":
        return Suggestion(status="unsupported_content", hint="Загрузите фотографию книги.")
    if status == "needs_more_info" or book is None:
        return Suggestion(status="needs_more_info", hint=RETAKE)
    try:
        existing = await BookRepository(session).lookup(book)
    except BookError as exc:
        if exc.code != "AMBIGUOUS_EDITION":
            raise
        return Suggestion(status="needs_more_info", hint=RETAKE)
    finally:
        await session.rollback()
    if existing is not None and existing.description:
        return Suggestion(status="library", result=existing)
    if existing is not None:
        metadata = existing.book.model_dump(exclude_none=True)
        book = book.model_copy(update=metadata)
    description = await vision.annotate(book, facts)
    if not description:
        return Suggestion(status="needs_more_info", result=BookResult(book=book), hint=RETAKE)
    return Suggestion(
        status="generated",
        result=BookResult(
            edition_id=existing.edition_id if existing else None,
            book=book,
            description=description,
        ),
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
