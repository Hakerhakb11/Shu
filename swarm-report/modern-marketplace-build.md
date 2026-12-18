# Отчёт о сборке витрины Shu

`slug: modern-marketplace`

`spawn_mode: parallel`

## Изменения

- **Catalog.** Метаданные объявления берутся из действующих характеристик. Список и карточка возвращают `condition`, `publisher` и `year`. Фильтрация применяется в SQL до пагинации. Обновлены OpenAPI и тесты. Файлы в `services/catalog-service/app/`, `services/catalog-service/tests/` и `contracts/catalog/openapi.yaml`.
- **Frontend.** Перенесён React/Vite-клиент из `origin/feat/front-end` (`2a3d25c`). Обновлены каталог, карточка и редактор продавца. Фильтры и открытая карточка хранятся в URL. Добавлены браузерные тесты, инструкции запуска на двух языках и lockfile. Файлы в `frontend/`.
- **Compose.** Витрина работает через Nginx и Gateway. Исправлен контекст сборки Gateway и настроено подключение Auth к PostgreSQL, Redis и RSA-ключам. Файлы `docker-compose.yml`, `.env.example`, `frontend/Dockerfile`, `frontend/nginx.conf` и `frontend/vite.config.ts`.

Источник изменений backend — рабочая `feat/book-description-library` (`5f635f1`). Общая база с frontend — `dev` (`879e524`). Запись характеристик через seller API и внутренний batch-ответ Cart совместимы с существующими клиентами.

## Проверки

- `poetry run ruff check .` в Catalog — `All checks passed!`
- `poetry run ruff format --check .` в Catalog — `45 files already formatted`.
- `poetry run pytest` в Catalog — `29 passed, 4 warnings in 8.87s`.
- `poetry run pytest` в Cart — `18 passed in 0.15s`.
- `poetry run ruff check .` и `poetry run ruff format --check .` в Cart — существующие `Found 11 errors` (`B008`) и `3 files would be reformatted`. Под `services/cart-service/` нет изменений относительно HEAD.
- `poetry run alembic upgrade head` в изолированной PostgreSQL — `003_open_library_edition_id`. Прямой тест PostgreSQL прошёл полнотекстовый поиск, буквальный фильтр издательства на кириллице, дубли, некорректный год, пагинацию и обновление старого объявления.
- Схемы list/detail/batch и параметры списка сверены между контрактом Catalog и FastAPI.
- `docker compose config -q` — код 0. Catalog ответил пустой выдачей из изолированной базы, Cart вернул `{"status":"ok","redis":"ok"}`.
- `npm run build` — `38 modules transformed`. Витрина использует Vite 6.4.6. `npm audit --audit-level=moderate` — `found 0 vulnerabilities`.
- `npm run test:browser` — `5 passed`. Проверены ширины 360 и 1280 px, ссылки и история, повтор после ошибки, защита от устаревшей выдачи и старые характеристики в форме продавца.
- Отдельный браузерный тест с `STOREFRONT_URL` — `1 passed`. Chromium получил JSON каталога через собранный Nginx и Gateway.
- Сборка Auth, Gateway, Catalog, Cart и frontend в отдельном Compose-проекте прошла. `nginx -t` — `test is successful`. Сквозной сценарий с `Origin` витрины проверил вход и refresh, публикацию продавцом и одобрение модератором, комбинированную фильтрацию в PostgreSQL, чтение через Redis, доступность в Cart и выход. Внешний запрос batch и POST с чужим `Origin` отклонены.
- Vite с тестовым upstream — `Vite Origin forwarding: 3/3 passed`. Прокси убирает заголовок `Origin` только при совпадении схемы и host с адресом витрины.
- Повторный `code-review` — `verdict: ship`. Исправлены нормализация пробелов, отображение дублей, очистка старого года и работа входа через веб-прокси.
