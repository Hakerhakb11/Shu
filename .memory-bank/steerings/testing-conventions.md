# Проверки и тесты

| Область | Рабочий каталог | Команды |
|---|---|---|
| Catalog и Cart | Каталог соответствующего сервиса | `poetry install --no-interaction`, `poetry run ruff check .`, `poetry run ruff format --check .`, `poetry run pytest` |
| Auth | `services/auth-service` | `mvn -B test` |
| API Gateway | `services/api-gateway/api-gateway` | `mvn -B test` |
| Docker Compose | Корень проекта | `docker compose config -q` |

CI использует Python 3.12 и Java 21. Команды взяты из [workflow-файлов](../../.github/workflows). У [workflow Gateway](../../.github/workflows/api-gateway-ci.yml) рабочий каталог указан уровнем выше `pom.xml`.

Изменения миграций, массового импорта и параллельного списания проверяй на отдельной PostgreSQL. [Тесты распознавания](../../services/catalog-service/tests/test_book_descriptions.py) подменяют модель. Для отдельной проверки живого OpenAI нужен настроенный API-ключ.
