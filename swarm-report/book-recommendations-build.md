# Отчёт о сборке системы рекомендаций

`slug: book-recommendations`

`spawn_mode: parallel`

## Изменения

- **Catalog.** Авторизованные GET `/catalog/recommendations` и POST `/catalog/recommendations/views`. Миграция `004_recommendation_views`, подборка по категории и автору, очистка истёкших просмотров. Обновлён контракт Catalog. Файлы в `services/catalog-service/app/`, `migrations/`, `tests/` и `contracts/catalog/openapi.yaml`.
- **Витрина.** После регистрации открывает чистый каталог с блоком «Рекомендуем». Просмотр записывается после показа опубликованной карточки. Запросы привязаны к текущей сессии, карточки и действия корзины переиспользуются. Файлы в `frontend/src/` и `frontend/tests/recommendations.spec.ts`.
- **Покупки.** Этап 4 зависит от доверенного источника подтверждённых заказов. В этом релизе используются просмотры и данные каталога.

## Проверки

- `npm run build` — `40 modules transformed`.
- `npm run test:browser` — `14 passed (6.4s), 1 skipped`. Браузерный набор проверяет регистрацию на 360 и 1280 px, восстановление сессии, поведение при сбое рекомендаций, запись просмотра и смену аккаунта во время запроса. Отдельный сценарий `through the running Gateway` — `1 passed`.
- Catalog: `poetry run ruff check .` — `All checks passed!`, `poetry run ruff format --check .` — `51 files already formatted`, `poetry run pytest` — `34 passed, 4 warnings in 8.80s`. Маршруты и схемы рекомендаций в OpenAPI совпали с FastAPI.
- `docker compose config -q` — код 0. Изолированные образы Auth, Gateway, Cart и frontend собраны, `nginx -t` вернул `test is successful`.
- PostgreSQL — `Running upgrade 003_open_library_edition_id -> 004_recommendation_views`. Миграция сохранила тестовую книгу. Двенадцать параллельных записей одного просмотра создали один сигнал. Проверены обновление после 24 часов и запрос доступных кандидатов. При 241 дубликате подборка по-прежнему включала две более старые разные книги.
- Живой сценарий через Chromium, Nginx и Gateway подтвердил регистрацию, разные категории в стартовой подборке, изменение ранга после просмотра, изоляцию аккаунтов, отказ гостю и выход.
- Ревью выполняется.

## Эксплуатация

После обновления Catalog схема применяется через Alembic при запуске Compose. Вручную очистить историю старше 90 дней можно из каталога сервиса командой `poetry run python -m app.recommendation_admin`. Планировщик очистки в этом релизе отсутствует.
