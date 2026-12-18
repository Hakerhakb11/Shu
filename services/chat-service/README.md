# Chat Service

Микросервис чата между покупателем и продавцом для маркетплейса книг **Shu**.

## Архитектура и стек
- **FastAPI** + **Uvicorn** (`PORT=5000` внутри Docker, проброс `${CHAT_SERVICE_PORT:-8084}:5000`)
- **PostgreSQL 18** (`asyncpg` + `SQLAlchemy 2.0 async` + `Alembic`)
- **WebSocket** (`WS /chat/ws`) для мгновенной доставки сообщений и статусов прочтения
- **Clean Architecture**: `domain`, `application`, `infrastructure` (`db`, `repositories`, `clients`, `ws`), `presentation`

## Модель диалогов
Диалог уникально привязан к конкретной книге и паре участников `(item_id, buyer_id, seller_id)`.
При старте диалога сервис обращается к `catalog-service` (`GET /catalog/items/{item_id}`), чтобы:
1. Проверить существование и статус книги (`APPROVED`).
2. Получить авторитетный `seller_id` и снимок карточки (`title`, `image_url`, `price`, `deal_type`).
3. Запретить создание диалога с самим собой (`buyer_id == seller_id` -> `400`).

## REST API (через API Gateway `/chat/**`)
Все эндпоинты (кроме `/health` и `/chat/health`) требуют заголовок `X-User-Id` (выставляется `api-gateway` после проверки JWT).

- `GET /chat/health` — проверка доступности сервиса
- `POST /chat/conversations` — открыть или получить диалог по книге `{ item_id, initial_message? }` (`201` новый / `200` существующий)
- `GET /chat/conversations` — список диалогов пользователя (отсортирован по `updated_at DESC`, содержит `last_message` и `unread_count`)
- `GET /chat/conversations/{id}/messages?limit=50&before=<uuid>` — история сообщений по возрастанию времени
- `POST /chat/conversations/{id}/messages` — отправка сообщения `{ body }` (`201`) + пуш по WebSocket обоим участникам
- `POST /chat/conversations/{id}/read` — пометить входящие сообщения диалога прочитанными + уведомить собеседника по WebSocket
- `GET /chat/unread-count` — общее число непрочитанных сообщений `{ unread_count }`

## WebSocket протокол (`WS /chat/ws`)
Подключение браузера идёт через `api-gateway` с параметром `?access_token=<jwt>` (gateway проверяет JWT и передаёт `X-User-Id`).

Входящие события от клиента:
- `{"type": "ping"}` -> ответ `{"type": "pong"}`
- `{"type": "message.send", "conversation_id": "<uuid>", "body": "..."}` -> сохраняет и рассылает `message.new`
- `{"type": "messages.read", "conversation_id": "<uuid>"}` -> отмечает прочитанным и отправляет `messages.read` собеседнику

Исходящие события от сервера:
- `{"type": "message.new", "conversation_id": "<uuid>", "message": { ... }}`
- `{"type": "messages.read", "conversation_id": "<uuid>", "reader_id": "<uuid>", "read_at": "...", "updated": 3}`
- `{"type": "error", "error_code": "...", "detail": "..."}`

## Переменные окружения
- `CHAT_DB_HOST`, `CHAT_DB_PORT`, `CHAT_DB_NAME`, `CHAT_DB_USER`, `CHAT_DB_PASSWORD` (или `DATABASE_URL`)
- `CATALOG_SERVICE_URL` (по умолчанию `http://catalog:5000`)
- `CATALOG_TIMEOUT_SECONDS` (по умолчанию `5.0`)

## Тесты и линтер
```bash
cd services/chat-service
poetry install
poetry run ruff check .
poetry run pytest
```
