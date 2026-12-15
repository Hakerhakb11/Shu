# Архитектура и стек

```mermaid
flowchart LR
    Client["Клиент"] --> Gateway["API Gateway"]
    Gateway --> Auth["Auth Service"]
    Gateway --> Catalog["Catalog Service"]
    Gateway --> Cart["Cart Service"]
    Auth --> AuthDB[("Auth PostgreSQL")]
    Auth --> Redis[("Redis")]
    Catalog --> CatalogDB[("Catalog PostgreSQL")]
    Catalog --> Redis
    Cart --> Redis
    Cart -->|"POST /catalog/items/batch"| Catalog
    Catalog -->|"Распознавание по фото"| OpenAI["OpenAI"]
```

| Сервис | Стек | Ответственность |
|---|---|---|
| [API Gateway](../../services/api-gateway/api-gateway) | Java 21, Spring Cloud Gateway, Spring Security, Maven | Маршруты `/auth/**`, `/catalog/**`, `/cart/**`. Проверяет RSA JWT на защищённых маршрутах. Удаляет клиентские `X-User-Id` и `X-User-Role`, формирует доверенный контекст из JWT. |
| [Auth](../../services/auth-service) | Java 21, Spring Boot, PostgreSQL, Flyway, Redis | Регистрация, вход, обновление и завершение сессий. Refresh-токен передаётся в HttpOnly cookie. Хеш refresh-токена хранится в PostgreSQL, отозванные access-токены учитываются в Redis. |
| [Catalog](../../services/catalog-service) | Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL, Redis | Объявления, категории, остатки, поиск и модерация. PostgreSQL хранит данные, Redis кэширует карточки. Миграция `002_book_descriptions` добавляет библиотеку описаний и учёт распознаваний. |
| [Cart](../../services/cart-service) | Python 3.12, FastAPI, Pydantic, Redis, HTTPX | Хранит позиции в Redis. Через внутренний пакетный API каталога получает текущие цены и доступность. Недоступные позиции видны в корзине и исключаются из итоговой суммы. |

Маршрут `POST /catalog/items/batch` закрыт на Gateway и вызывается корзиной внутри сети. Роли проверяют прикладные сервисы.

Catalog загружает метаданные Open Library, аннотации из Википедии через Wikidata и аннотации DOAB. Распознавание требует доступного права. Каталог проверяет результат модели, резервирует использование и защищает списание от повтора запроса через `Idempotency-Key`. Серверные инструкции отделены от фото и извлечённого текста.

Локальная инфраструктура описана в [Docker Compose](../../docker-compose.yml): PostgreSQL 18, Redis 8 и контейнер Swagger UI для контрактов. Compose также объявляет `cart-postgres`; хранилище корзины в текущей реализации — Redis.

Контракты — [Auth](../../contracts/auth/openapi.yaml), [Catalog](../../contracts/catalog/openapi.yaml), [Cart](../../contracts/cart/openapi.yaml) и [схема события заказа](../../contracts/events/order-created.json).
