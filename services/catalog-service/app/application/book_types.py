"""Inputs and results shared by book lookup, import and recognition."""

import hashlib
import re
import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

BookText = Annotated[str, Field(min_length=1, max_length=255)]
Year = Annotated[int, Field(ge=1, le=9999)]
DescriptionText = Annotated[str, Field(min_length=1, max_length=12000)]
Language = Annotated[str, Field(pattern=r"^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})?$", max_length=16)]


def normalize(value: str) -> str:
    clean = unicodedata.normalize("NFKC", value).casefold().replace("ё", "е")
    return " ".join(re.findall(r"[^\W_]+", clean))


def normalize_isbn(value: str) -> str:
    clean = re.sub(r"[\s-]", "", value).upper()
    if re.fullmatch(r"[0-9]{9}[0-9X]", clean):
        digits = [10 if digit == "X" else int(digit) for digit in clean]
        if sum((10 - index) * digit for index, digit in enumerate(digits)) % 11 == 0:
            prefix = "978" + clean[:9]
            return prefix + str((-isbn_sum(prefix)) % 10)
    if re.fullmatch(r"97[89][0-9]{10}", clean) and isbn_sum(clean) % 10 == 0:
        return clean
    raise ValueError("Некорректный ISBN")


def isbn_sum(digits: str) -> int:
    return sum(int(digit) * (1 if index % 2 == 0 else 3) for index, digit in enumerate(digits))


class BookMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: BookText | None = None
    author: BookText | None = None
    isbn: Annotated[str, Field(max_length=32)] | None = None
    publisher: BookText | None = None
    year: Year | None = None
    pages: Annotated[int, Field(gt=0, le=100000)] | None = None
    binding: BookText | None = None
    language: Language | None = None
    genres: list[BookText] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_metadata(self):
        if self.isbn is not None:
            self.isbn = normalize_isbn(self.isbn)
        if any(
            value and not normalize(value) for value in (self.title, self.author, self.publisher)
        ):
            raise ValueError("Библиографические поля должны содержать буквы или цифры")
        return self

    @property
    def edition_key(self) -> str | None:
        if self.title and self.author and self.publisher and self.year:
            joined = "|".join(
                (
                    normalize(self.title),
                    normalize(self.author),
                    normalize(self.publisher),
                    str(self.year),
                )
            )
            return hashlib.sha256(joined.encode()).hexdigest()
        return None

    @property
    def identity(self) -> str | None:
        if self.isbn:
            return f"isbn:{self.isbn}"
        if self.edition_key:
            return f"edition:{self.edition_key}"
        return None


class DescriptionAttribution(BaseModel):
    source: Literal["doab", "wikipedia"]
    source_url: str
    license: Literal["CC0-1.0", "CC-BY-SA-4.0"]
    license_url: str
    language: Language | None = None
    modified: bool = False


class DescriptionSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    book: BookMetadata
    description: DescriptionText
    language: Language = "ru"
    edition_id: Annotated[str, Field(min_length=1, max_length=72)] | None = None
    source_description_id: Annotated[int, Field(gt=0)] | None = None

    @model_validator(mode="after")
    def identifiable_book(self):
        if self.edition_id is None and not (
            self.book.title and self.book.author and self.book.identity
        ):
            raise ValueError("Укажите название, автора и ISBN или издательство и год")
        return self


class BookCandidate(BaseModel):
    edition_id: str | None = None
    book: BookMetadata


class BookResult(BookCandidate):
    description: str | None = None
    description_id: int | None = None
    cover_image_url: str | None = None
    attribution: DescriptionAttribution | None = None


class Suggestion(BaseModel):
    status: Literal["library", "generated", "unsupported_content", "needs_more_info"]
    result: BookResult | None = None
    hint: str | None = None


class ModerationEntry(BaseModel):
    id: int
    state: Literal["pending", "approved", "rejected"]
    book: BookMetadata
    description: str
    edition_id: str | None = None
    attribution: DescriptionAttribution | None = None


class ModerationDecision(BaseModel):
    state: Literal["approved", "rejected"]


class BookError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
