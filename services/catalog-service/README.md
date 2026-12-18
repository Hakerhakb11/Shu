# Catalog Service (Сервис Каталога Книг)

Микросервис каталога для C2C маркетплейса книг (аналог Авито). Реализован на FastAPI с соблюдением принципов Чистой архитектуры (Clean Architecture), базы данных PostgreSQL и кэширования в Redis.

## Архитектура проекта

Код строго структурирован по слоям в соответствии с правилами Clean Architecture:

```text
services/catalog-service/
├── app/
│   ├── domain/                 # Доменный слой: чистые сущности, value-объекты, бизнес-правила
│   │   ├── models.py           # Item, Category, ItemCharacteristic, ItemStock, DealType, ItemStatus, UserRole
│   │   └── exceptions.py       # DomainError, ItemNotFoundError, PermissionDeniedError, etc.
│   ├── application/            # Слой сценариев использования (Use Cases) и абстракций
│   │   ├── interfaces.py       # ItemRepositoryInterface, CategoryRepositoryInterface, CacheServiceInterface
│   │   ├── services.py         # CatalogService (оркестрация бизнес-логики, кэш, права доступа)
│   │   ├── book_types.py       # DTO и доменные типы для базы описаний и распознавания по фото
│   │   └── recommendations.py  # Ранжирование персональных рекомендаций
│   ├── infrastructure/         # Инфраструктурный слой: внешние зависимости
│   │   ├── db/                 # SQLAlchemy модели (в т.ч. UploadedImageModel), сессии
│   │   ├── cache/              # Redis клиент (RedisCacheService), TTL
│   │   ├── repositories/       # ItemRepository, CategoryRepository, BookRepository, RecommendationRepository, ScanAccess
│   │   ├── book_vision.py      # Распознавание обложки/выходных данных через Gemini и сжатие миниатюр
│   │   ├── book_import.py      # Импорт библиографий и аннотаций (Open Library, DOAB, Wikidata, Wikipedia)
│   │   └── book_sources.py     # Парсеры внешних источников описаний книг
│   ├── presentation/           # Слой представления HTTP (FastAPI, Pydantic DTOs)
│   │   ├── schemas.py          # Pydantic схемы запросов и ответов
│   │   ├── routers.py          # /catalog/items, /catalog/regions, /catalog/categories, /catalog/moderation/items
│   │   ├── book_routes.py      # /catalog/book-descriptions/*, /catalog/images/{image_id}, /catalog/internal/scan-grants*
│   │   └── recommendation_routes.py # /catalog/recommendations, /catalog/recommendations/views
│   ├── core/                   # Конфигурация, DI, глобальные обработчики ошибок
│   │   ├── config.py           # Pydantic Settings (.env / env vars)
│   │   ├── dependencies.py     # DI провайдеры сессий, репозиториев, ролевой проверки
│   │   └── exceptions.py       # Маппинг доменных исключений в HTTP коды
│   ├── book_admin.py           # CLI-утилита импорта описаний и выдачи тестовых прав сканирования
│   ├── recommendation_admin.py # CLI-обслуживание рекомендаций
│   └── main.py                 # Точка входа FastAPI приложения
├── migrations/                 # Alembic миграции 001–007 (каталог, описания, рекомендации, категории, deal_type/region, uploaded_images)
├── scripts/                    # Скрипты импорта тестовых подборок
├── tests/                      # Модульные и интеграционные тесты (pytest, httpx, aiosqlite)
├── Dockerfile                  # Docker образ
└── pyproject.toml              # Зависимости Poetry
```

## Конфигурация

Переменные окружения (см. `app/core/config.py`):

- `PORT` — HTTP-порт сервиса внутри контейнера/локально (по умолчанию `5000`, в Docker пробрасывается как `${CATALOG_SERVICE_PORT:-8082}:5000`);
- `DEBUG` — режим отладки и автоперезагрузки (по умолчанию `false`);
- `CATALOG_DB_HOST`, `CATALOG_DB_PORT`, `CATALOG_DB_USER`, `CATALOG_DB_PASSWORD`, `CATALOG_DB_NAME` или `DATABASE_URL` — параметры PostgreSQL;
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB` или `REDIS_URL`, `REDIS_CACHE_TTL_SECONDS` (по умолчанию `120`) — параметры кэша Redis;
- `GEMINI_API_KEY`, `GEMINI_BOOK_MODEL` (по умолчанию `gemini-3.5-flash-lite`) — ключ и модель Gemini для распознавания книг и генерации аннотации по фото;
- `ALLOW_TEST_SCAN_GRANTS` (по умолчанию `false`) — разрешение выдачи тестовых прав сканирования через CLI.

## Ролевая модель и проверка прав

Gateway пробрасывает заголовки `X-User-Id` и `X-User-Role`:
- `CLIENT` (Покупатель) — доступ только к публичным ручкам каталога. Попытка создать/изменить/удалить товар или зайти в модерацию возвращает `403 Forbidden`.
- `SELLER` (Продавец) — может создавать товары (`POST /catalog/items`), редактировать и удалять **только свои** товары (`PUT /catalog/items/{id}`, `DELETE /catalog/items/{id}`). При создании товар получает статус `PENDING`.
- `MODERATOR` (Модератор) — имеет право просматривать очередь модерации (`GET /catalog/moderation/items`), одобрять или отклонять товары (`PATCH /catalog/items/{id}/status`), а также редактировать и удалять чужие товары при нарушениях.

## Эндпоинты API

Контракт: `contracts/catalog/openapi.yaml`.

### Публичные ручки
- `GET /catalog/items` — список опубликованных (`APPROVED`) товаров с пагинацией (`page`, `size`), фильтрами (`category_id`, `min_price`, `max_price`, `condition`, `publisher`, `year_from`, `year_to`, `region`, `deal_type`, `genre`), сортировкой (`sort`: `price_asc`, `price_desc`, `condition`) и полнотекстовым поиском (`search`). Поддерживаемые типы сделки (`deal_type`): `GIVEAWAY`, `EXCHANGE_PERMANENT`, `EXCHANGE_TEMPORARY`, `EXCHANGE_OR_SELL`, `SELL_ONLY`.
- `GET /catalog/items/{id}` — подробная карточка товара (характеристики, остаток, категория, `deal_type`, `region`, `genre`, `description_attribution`). Сначала читается из Redis; при отсутствии читается из PostgreSQL и сохраняется в Redis на 2 минуты.
- `POST /catalog/items/batch` — пакетное получение товаров по списку ID (для Сервиса Корзины, с флагом доступности `available`).
- `GET /catalog/regions` — список регионов, в которых есть одобренные книги.
- `GET /catalog/categories` — список категорий книг (стандартные категории засеваются миграцией `005_seed_default_categories`).
- `POST /catalog/categories` — создание новой категории.
- `GET /catalog/images/{image_id}` — выдача сохранённой JPEG-миниатюры обложки (`Cache-Control: public, max-age=86400`), созданной при распознавании книги по фото.
- `GET /catalog/book-descriptions/authors`, `GET /catalog/book-descriptions/titles`, `GET /catalog/book-descriptions/genres` — автодополнение и справочники авторов, названий и жанров из общей базы описаний.
- `GET /health` — проверка работоспособности сервиса.

### Ручки Продавца
- `POST /catalog/items` — создание товара (`X-User-Role: SELLER`, `X-User-Id`). Поддерживает `deal_type`, `region`, `price >= 0` (0 для даром/обмена), `description_source_id`. Статус: `PENDING`.
- `PUT /catalog/items/{id}` — редактирование своего товара (сбрасывает кэш в Redis).
- `DELETE /catalog/items/{id}` — удаление своего товара (сбрасывает кэш в Redis).

### Ручки Модератора
- `GET /catalog/moderation/items` — список товаров, ожидающих проверки (`status=PENDING`). Требует `X-User-Role: MODERATOR`.
- `PATCH /catalog/items/{id}/status` — изменение статуса (`APPROVED`, `REJECTED`, `BLOCKED`). Требует `X-User-Role: MODERATOR`. Сбрасывает кэш в Redis.
- `PUT /catalog/items/{id}` — редактирование любого товара модератором.
- `DELETE /catalog/items/{id}` — удаление любого товара модератором.

### Персональные рекомендации
- `GET /catalog/recommendations` — персональная подборка доступных книг на основе недавних просмотров и публикаций пользователя (`X-User-Id` пробрасывается API Gateway, ответ с заголовком `Cache-Control: private, no-store`).
- `POST /catalog/recommendations/views` — регистрация просмотра опубликованной книги (`{"item_id": ...}`, возвращает `204 No Content`).

### Внутренние ручки (для Payment Service)
- `GET /catalog/internal/scan-grants/{seller_id}` — просмотр активных прав продавца на распознавание книг по фото.
- `POST /catalog/internal/scan-grants` — идемпотентная выдача пакета или подписки на распознавание (`reference`, `capacity`, `expires_at`) после оплаты через ЮKassa в `payment-service`.

## Полнотекстовый поиск PostgreSQL

В миграциях Alembic настраиваются:
1. `tsvector` с русским словарем (`russian`) по полям `title`, `author`, `description` с GIN-индексом `idx_items_fts_gin`.
2. Расширение `pg_trgm` и GIN триграмм-индекс `idx_items_title_trgm` по названию книги для нечеткого поиска и опечаток.

## Запуск и тестирование

```bash
# Установка зависимостей
poetry install

# Проверка стиля кода
poetry run ruff check .
poetry run ruff format --check .

# Запуск тестов
poetry run pytest

# Запуск сервера разработки
poetry run alembic upgrade head
poetry run python -m app.main
```

## Общая база описаний книг

Ручной поиск, редактирование и отправка описания на модерацию бесплатны. Поиск возвращает сведения об издании и готовую аннотацию, если она есть. Распознавание фото использует отдельное право продавца; пакеты и подписки оплачиваются через `payment-service` (ЮKassa), который начисляет квоту через `/catalog/internal/scan-grants`.

### PostgreSQL и импорт

Сначала примените миграции, затем запускайте сервис. Для Docker Compose из корня проекта:

```bash
docker compose up -d --wait catalog-postgres
docker compose run --rm --no-deps catalog alembic upgrade head
docker compose up -d catalog
```

Команда подходит для пустой базы, базы с версией Alembic и базы, которую старый сервис создал через `create_all`. Для последней Alembic сверяет состав исходных таблиц, колонок и первичные ключи. Полная исходная схема принимается с сохранением данных. Если схема неполная или отличается, миграция прерывается.

Команда принимает локальные файлы и читает их потоково. Из Open Library загружаются библиография и жанры. Тексты берутся из DOAB (CC0) и из статей Википедии (CC BY-SA), однозначно связанных с произведением через Wikidata `P648`. Записи с русским языком обрабатываются первыми. Ранее одобренные описания сохраняются.

```bash
# Проба на текущей PostgreSQL с откатом вставок
poetry run python -m app.book_admin import --doab /data/DOAB.csv --limit 100 --dry-run

# Полные снимки. Аргументы DOAB и Википедии можно передать отдельным запуском.
poetry run python -m app.book_admin import \
  --ol-authors /data/ol_dump_authors.txt.gz \
  --ol-works /data/ol_dump_works.txt.gz \
  --ol-editions /data/ol_dump_editions.txt.gz \
  --doab /data/DOAB.csv \
  --wikidata /data/wikidata-all.json.bz2 \
  --ruwiki /data/ruwiki-pages-articles.xml.bz2 \
  --enwiki /data/enwiki-pages-articles.xml.bz2
```

Обычный запуск фиксирует пакеты по мере импорта. Повторный запуск тех же файлов пропускает дубли. Отчёт показывает количество записей, пропусков, язык и жанр встреченных записей Open Library, размер каталога и число изданий с готовым текстом. Для полной загрузки предусмотрите место для сжатых файлов, временного индекса Wikidata и PostgreSQL. Для большого пробного запуска используйте отдельную базу. [Open Library](https://openlibrary.org/developers/dumps) · [Wikidata](https://www.wikidata.org/wiki/Wikidata:Database_download) · [Википедия](https://dumps.wikimedia.org/backup-index.html) · [DOAB](https://www.doabooks.org/en/librarians/doab-metadata)

### API через Gateway

Передайте JWT продавца через Gateway. Для просмотра и обработки общей очереди используйте JWT модератора.

```bash
curl -H "Authorization: Bearer $SELLER_TOKEN" \
  'http://localhost:8080/catalog/book-descriptions/lookup?isbn=9780306406157'

curl -G -H "Authorization: Bearer $SELLER_TOKEN" \
  --data-urlencode 'title=Джон Толанд' --data-urlencode 'author=Мееровский' \
  'http://localhost:8080/catalog/book-descriptions/search'

curl -H "Authorization: Bearer $SELLER_TOKEN" \
  -H 'Idempotency-Key: book-scan-001' -F 'photos=@cover.jpg' \
  'http://localhost:8080/catalog/book-descriptions/suggest'
```

- `GET /catalog/book-descriptions/editions/{edition_id}` открывает результат ручного поиска. Ответ может содержать метаданные без аннотации.
- `POST /catalog/book-descriptions` принимает `book`, `description`, необязательный `language` и `source_description_id` при использовании текста из базы. Чтобы привязать заявку к выбранному результату поиска, передайте его `edition_id`. `GET /catalog/moderation/book-descriptions` возвращает очередь. `PATCH /catalog/moderation/book-descriptions/{id}` принимает `{"state":"approved"}` или `{"state":"rejected"}`. Одобренная редакция заменяет активный текст того же языка с сохранением старых ссылок на источник.
- При подстановке найденного текста в `POST /catalog/items` или `PUT /catalog/items/{id}` передайте `description_id` из ответа базы в поле `description_source_id` вместе с текстом. Catalog Service сохраняет источник и отметку о редактировании. При отображении аннотации используйте `description_attribution` для вывода ссылки на статью, ссылки на лицензию и отметки об изменениях.
- `GET /catalog/book-descriptions/usage` возвращает остатки действующих прав и даты истечения. Для распознавания нужны `GEMINI_API_KEY` и доступное право. Модель задаётся в `GEMINI_BOOK_MODEL`. Допускается от одного до трёх JPEG, PNG или WebP суммарно до 8 МиБ. При успешном распознавании сохраняется миниатюра обложки в таблицу `uploaded_images` (миграция `007_add_uploaded_images`), а в `BookResult.cover_image_url` возвращается путь `/catalog/images/{image_id}`. Фото без книги и нечитаемые фото возвращают подсказку и освобождают право. Повтор с исходным ключом и фото возвращает сохранённый результат. Для новой попытки после ошибки используйте новый ключ.

Для тестовой выдачи права включите `ALLOW_TEST_SCAN_GRANTS=true` только в отдельной тестовой среде. Разовое право выдаётся без даты истечения. Для проверки подписки укажите число использований и `--expires-at` с часовым поясом.

```bash
ALLOW_TEST_SCAN_GRANTS=true poetry run python -m app.book_admin grant-test \
  --seller SELLER_ID --reference test-grant-001
```

В продакшене Catalog Service должен быть доступен через Gateway. Заголовки ролей доверяются только внутри сети сервисов. Фотографии передаются провайдеру после перекодирования с удалением метаданных. Сгенерированная аннотация должна содержать точное название книги или имя автора и проходит отдельную проверку на соответствие книжным данным. Если проверка отклоняет текст, каталог освобождает резерв. Готовая аннотация из базы возвращается без генерации и проверки моделью.
