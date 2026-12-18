# Payment Service (Тестовая ЮKassa)

Микросервис оформления заказов и тестовой оплаты через **ЮKassa API v3** для маркетплейса книг **Shu**.

## Архитектура и БД

- **FastAPI** + **Uvicorn** (`PORT=5000` внутри Docker, проброс `${PAYMENT_SERVICE_PORT:-8086}:5000`)
- **PostgreSQL 18** (`asyncpg` + `SQLAlchemy 2.0 async` + `Alembic`): миграции `001_initial_payment_schema` и `002_add_order_type_and_plan`, таблицы `orders` и `order_items`
- **Интеграция с сервисами**:
  - `cart-service` (`GET /cart`, `DELETE /cart`) — чтение доступных позиций при создании заказа корзины и очистка корзины после подтверждения оплаты
  - `catalog-service` (`GET /catalog/internal/scan-grants/{seller_id}`, `POST /catalog/internal/scan-grants`) — проверка остатков прав на распознавание по фото и идемпотентное начисление квот после оплаты тарифа

## Настройка бесплатного тестового магазина ЮKassa

1. Зарегистрируйте бесплатный **тестовый магазин** в личном кабинете ЮKassa.
2. Скопируйте `shopId` и тестовый секретный ключ (`test_...`) и добавьте их в `.env`:
   ```env
   YOOKASSA_SHOP_ID=123456
   YOOKASSA_SECRET_KEY=test_xxxxxxxxxxxxxxxxxxxx
   YOOKASSA_TEST_ONLY=true
   PAYMENT_RETURN_URL=http://localhost:3000
   ```
3. По умолчанию включён `YOOKASSA_TEST_ONLY=true`: сервис не примет боевые ключи без префикса `test_`.

## Как проходит тестовая оплата локально в Docker

1. Нажмите **«Оплатить через ЮKassa»** в корзине (`POST /payments/checkout`).
2. `payment-service` запрашивает корзину у `cart-service`, проверяет доступность всех позиций и сумму (`> 0 ₽`), создаёт заказ (`PENDING_PAYMENT`) и обращается к `https://api.yookassa.ru/v3/payments` с заголовком `Idempotence-Key`.
3. Фронтенд перенаправляет на `confirmation_url` ЮKassa.
4. Для тестовой оплаты введите карту из документации ЮKassa, например `1111 1111 1111 1026`, любой будущий срок и 3 цифры CVC.
5. ЮKassa возвращает пользователя на `http://localhost:3000/?order=<order_id>`.
6. Фронтенд открывает «Мои заказы» и вызывает `POST /payments/orders/<id>/sync`:
   - `payment-service` запрашивает актуальный статус у ЮKassa (`GET /v3/payments/{id}`);
   - при `succeeded` переводит заказ в `PAID` и очищает корзину (`DELETE /cart`);
   - при `canceled` переводит заказ в `CANCELED`, сохраняя товары в корзине.

## Эндпоинты (через API Gateway `/payments/**`)

Контракт: `contracts/payment/openapi.yaml`.

- `GET /payments/health` — проверка доступности
- `GET /payments/scan-access` — статус доступа к генерации по фото и тарифы (`SCAN_SINGLE` — 20 генераций за 49 ₽, `SCAN_MONTH` — 1000 генераций на 30 дней за 299 ₽)
- `POST /payments/scan-checkout` — оплатить генерацию по фото / подписку на месяц в ЮKassa (после оплаты выдаёт право в `catalog-service`)
- `POST /payments/checkout` — создать заказ из корзины и получить `confirmation_url`
- `GET /payments/orders` — список заказов текущего пользователя
- `GET /payments/orders/{order_id}` — детали заказа
- `POST /payments/orders/{order_id}/sync` — синхронизировать статус заказа с ЮKassa
- `POST /payments/webhook` — приём webhook от ЮKassa (с повторной проверкой через `GET /v3/payments/{id}`)

## Переменные окружения

- `PORT` — порт HTTP-сервера (по умолчанию `5000`)
- `PAYMENT_DB_HOST`, `PAYMENT_DB_PORT`, `PAYMENT_DB_NAME`, `PAYMENT_DB_USER`, `PAYMENT_DB_PASSWORD` (или `DATABASE_URL`)
- `CART_SERVICE_URL` (по умолчанию `http://cart:5000`)
- `CATALOG_SERVICE_URL` (по умолчанию `http://catalog:5000`)
- `YOOKASSA_API_URL` (по умолчанию `https://api.yookassa.ru/v3`), `YOOKASSA_SHOP_ID`, `YOOKASSA_SECRET_KEY`, `YOOKASSA_TEST_ONLY` (по умолчанию `true`)
- `PAYMENT_RETURN_URL` (по умолчанию `http://localhost:3000`)
- `HTTP_TIMEOUT_SECONDS` (по умолчанию `25.0`)

## Тесты и линтер

```bash
cd services/payment-service
poetry install
poetry run ruff check .
poetry run pytest
```
