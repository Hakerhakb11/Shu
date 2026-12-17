# Архитектура и стек

```mermaid
flowchart LR
    Browser["Браузер"] --> Storefront["Витрина"]
    Storefront --> Gateway["API Gateway"]
    Client["API-клиент"] --> Gateway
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
| [Витрина](../../frontend/README_RUS.md) | React, TypeScript, Vite, Nginx | Каталог, карточка, корзина, вход, форма продавца и модерация. Nginx обслуживает витрину и маршрутизирует запросы к API Gateway с того же origin. |
| [API Gateway](../../services/api-gateway/api-gateway) | Java 21, Spring Cloud Gateway, Spring Security, Maven | Маршруты `/auth/**`, `/catalog/**`, `/cart/**`. Проверяет RSA JWT на защищённых маршрутах. Удаляет клиентские `X-User-Id` и `X-User-Role`, формирует доверенный контекст из JWT. |
| [Auth](../../services/auth-service) | Java 21, Spring Boot, PostgreSQL, Flyway, Redis | Регистрация, вход, обновление и завершение сессий. Refresh-токен передаётся в HttpOnly cookie. Хеш refresh-токена хранится в PostgreSQL, отозванные access-токены учитываются в Redis. |
| [Catalog](../../services/catalog-service) | Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL, Redis | Объявления, категории, остатки, поиск и модерация. PostgreSQL хранит данные, Redis кэширует карточки. Миграция `002_book_descriptions` добавляет библиотеку описаний и учёт распознаваний. |
| [Cart](../../services/cart-service) | Python 3.12, FastAPI, Pydantic, Redis, HTTPX | Хранит позиции в Redis. Через внутренний пакетный API каталога получает текущие цены и доступность. Недоступные позиции видны в корзине и исключаются из итоговой суммы. |

Маршрут `POST /catalog/items/batch` закрыт на Gateway и вызывается корзиной внутри сети. Роли проверяют прикладные сервисы.

Catalog возвращает `condition`, `publisher` и `year` в публичном списке и карточке. Источник этих полей — `item_characteristics`. При дублях ключа используется последнее непустое значение по ID, при неизвестном значении возвращается `null`. Публичный список поддерживает `condition`, `publisher`, `year_from` и `year_to` и применяет их вместе с существующими фильтрами до пагинации.

Персональная подборка доступна через `GET /catalog/recommendations`, просмотры записываются через `POST /catalog/recommendations/views`. Gateway передаёт идентификатор из JWT. Catalog хранит сигналы в PostgreSQL, ограничивает вклад повторного просмотра одного объявления интервалом 24 часа и использует историю за 90 дней. Очистка истории доступна через `python -m app.recommendation_admin`.

Catalog загружает метаданные Open Library, аннотации из Википедии через Wikidata и аннотации DOAB. Распознавание требует доступного права. Каталог проверяет результат модели, резервирует использование и защищает списание от повтора запроса через `Idempotency-Key`. Серверные инструкции отделены от фото и извлечённого текста.

Локальная инфраструктура описана в [Docker Compose](../../docker-compose.yml): PostgreSQL 18, Redis 8 и контейнер Swagger UI для контрактов. Compose также объявляет `cart-postgres`; хранилище корзины в текущей реализации — Redis.

Контракты — [Auth](../../contracts/auth/openapi.yaml), [Catalog](../../contracts/catalog/openapi.yaml), [Cart](../../contracts/cart/openapi.yaml) и [схема события заказа](../../contracts/events/order-created.json).
