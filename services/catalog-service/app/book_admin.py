"""Operator CLI for reference imports and test scan allowances."""

import argparse
import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select

from app.core.config import settings
from app.infrastructure.book_import import BookImport
from app.infrastructure.db.models import ScanGrantModel
from app.infrastructure.db.session import get_engine, get_session_maker
from app.infrastructure.repositories.book_repository import BookRepository


def positive(value: str) -> int:
    number = int(value)
    if not 0 < number <= 2_147_483_647:
        raise argparse.ArgumentTypeError("Ожидается положительное целое число.")
    return number


def expiry(value: str) -> datetime:
    result = datetime.fromisoformat(value)
    if result.tzinfo is None or result <= datetime.now(UTC):
        raise argparse.ArgumentTypeError("Укажите будущую дату с часовым поясом.")
    return result.astimezone(UTC)


def bounded_key(value: str) -> str:
    if not value.strip() or len(value) > 100:
        raise argparse.ArgumentTypeError("Пустое значение или больше 100 символов.")
    return value


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    load = commands.add_parser("import", help="Импорт локальных файлов в каталог.")
    for option in ("ol-authors", "ol-works", "ol-editions", "doab", "wikidata", "ruwiki", "enwiki"):
        load.add_argument(f"--{option}", type=Path)
    load.add_argument("--dry-run", action="store_true", help="Отчёт с откатом всех записей.")
    load.add_argument("--limit", type=positive, help="Ограничение числа строк на исходный файл.")
    grant = commands.add_parser("grant-test", help="Выдать право в тестовой среде.")
    grant.add_argument("--seller", type=bounded_key, required=True)
    grant.add_argument("--reference", type=bounded_key, required=True)
    grant.add_argument("--uses", type=positive, default=1)
    grant.add_argument("--expires-at", type=expiry)
    args = parser.parse_args()
    if args.command == "import":
        open_library = (args.ol_authors, args.ol_works, args.ol_editions)
        wikipedia = (args.ruwiki, args.enwiki)
        if any(open_library) and not all(open_library):
            parser.error("Нужны все три файла Open Library: авторы, произведения и издания.")
        if bool(args.wikidata) != any(wikipedia):
            parser.error("Для Википедии нужны Wikidata и хотя бы один языковой дамп.")
        paths = [path for path in (*open_library, args.doab, args.wikidata, *wikipedia) if path]
        if not paths or any(not path.is_file() for path in paths):
            parser.error("Укажите существующие локальные файлы выгрузок.")
    elif not settings.ALLOW_TEST_SCAN_GRANTS:
        parser.error("Тестовая выдача выключена. Используйте отдельную тестовую базу.")
    elif args.expires_at is None and args.uses != 1:
        parser.error("Для нескольких распознаваний укажите срок действия.")
    return args


async def run(args) -> dict:
    engine = get_engine(settings.async_database_url)
    try:
        async with get_session_maker(engine)() as session:
            repository = BookRepository(session)
            if args.command == "grant-test":
                statement = repository.insert(ScanGrantModel).values(
                    reference=args.reference,
                    seller_id=args.seller,
                    capacity=args.uses,
                    expires_at=args.expires_at,
                )
                await session.execute(statement.on_conflict_do_nothing())
                existing = await session.scalar(
                    select(ScanGrantModel).where(ScanGrantModel.reference == args.reference)
                )
                actual = existing.expires_at
                if actual is not None and actual.tzinfo is None:
                    actual = actual.replace(tzinfo=UTC)
                if (existing.seller_id, existing.capacity, actual) != (
                    args.seller,
                    args.uses,
                    args.expires_at,
                ):
                    raise ValueError("Этот номер выдачи уже используется с другими параметрами.")
                await session.commit()
                return {"reference": args.reference, "seller": args.seller, "uses": args.uses}
            importer = BookImport(repository, args.dry_run, args.limit)
            if args.ol_authors:
                await importer.load_authors(args.ol_authors)
                await importer.load_works(args.ol_works)
                await importer.load_editions(args.ol_editions)
            if args.doab:
                await importer.load_doab(args.doab)
            if args.wikidata:
                dumps = {
                    lang: path for lang, path in (("ru", args.ruwiki), ("en", args.enwiki)) if path
                }
                await importer.load_wikipedia(args.wikidata, dumps)
            report = await importer.report()
            await session.rollback()
            return report
    finally:
        await engine.dispose()


def main() -> None:
    try:
        result = asyncio.run(run(arguments()))
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from error
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
