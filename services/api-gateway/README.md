# API Gateway

Единая точка входа в микросервисы маркетплейса `Shu`. Реализован на базе Spring Cloud Gateway (WebFlux) и Spring Security OAuth2 Resource Server (RS256 JWT).

## Ответственность

- приём внешних HTTP- и WebSocket-запросов;
- маршрутизация запросов к микросервисам по префиксам путей (путь передаётся без обрезки);
- настройка глобального CORS с `allow-credentials: true` (для передачи HttpOnly cookie `refreshToken`);
- проверка подписи JWT публичным RSA-ключом (`RS256`);
- очистка клиентских заголовков `X-User-Id` / `X-User-Role` и проброс доверенных значений из проверенного JWT;
- блокировка внутренних межсервисных эндпоинтов снаружи;
- публикация healthcheck (`/actuator/health`).

## Структура проекта

```text
services/api-gateway/
├── README.md
└── api-gateway/
    ├── Dockerfile
    ├── pom.xml
    └── src/main/
        ├── java/com/shu/gateway/
        │   ├── GatewayApplication.java  # Точка входа Spring Boot
        │   ├── RoutesConfig.java        # Маршруты HTTP и WebSocket
        │   ├── SecurityConfig.java      # Правила доступа и извлечение Bearer JWT
        │   └── UserHeadersFilter.java   # Санитизация и проброс X-User-Id / X-User-Role
        └── resources/
            └── application.yml          # Порт, CORS, JWT, URL сервисов, actuator
```

## Маршруты (`RoutesConfig`)

```text
/auth/**      → auth-service    (AUTH_SERVICE_URL, по умолчанию http://auth:8080)
/catalog/**   → catalog-service (CATALOG_SERVICE_URL, по умолчанию http://catalog:5000)
/cart/**      → cart-service    (CART_SERVICE_URL, по умолчанию http://cart:5000)
/chat/ws      → chat-service WS (CHAT_SERVICE_URL с заменой http → ws)
/chat/**      → chat-service    (CHAT_SERVICE_URL, по умолчанию http://chat:5000)
/payments/**  → payment-service (PAYMENT_SERVICE_URL, по умолчанию http://payment:5000)
```

## Правила доступа и JWT (`SecurityConfig` и `UserHeadersFilter`)

- **Публичные (`permitAll`)**:
  - `OPTIONS /**` (CORS preflight);
  - `/actuator/health/**`;
  - `/auth/**` — JWT на Gateway не проверяется (`BearerTokenConverter` возвращает `Mono.empty()`), чтобы `refresh`, `logout` и вход работали и при истёкшем токене;
  - `POST /payments/webhook` — уведомления от ЮKassa (без пользовательского JWT);
  - `GET /catalog/items`, `GET /catalog/items/*`, `GET /catalog/categories`, `GET /catalog/regions`, `GET /catalog/images/*` — публичное чтение каталога и загруженных обложек.
- **Запрещённые снаружи (`denyAll`)**:
  - `POST /catalog/items/batch` (внутренний вызов из `cart-service`);
  - `/catalog/internal/**` (внутренние вызовы из `payment-service`).
- **Защищённые (`authenticated`)**:
  - все остальные маршруты (включая корзину, чат, заказы и платежи, профиль/создание/редактирование/модерацию в каталоге).
  - Для WebSocket `/chat/ws` токен извлекается из заголовка `Authorization: Bearer ...`, а при его отсутствии — из query-параметра `access_token` или `token`.

Перед проксированием `UserHeadersFilter` принудительно удаляет заголовки `X-User-Id` и `X-User-Role`, пришедшие от клиента, и для аутентифицированного пользователя выставляет:

```http
X-User-Id: <jwt.sub>
X-User-Role: <jwt.role>
```

Проверку конкретных ролей (`CLIENT`, `SELLER`, `MODERATOR`) выполняют сами целевые микросервисы по заголовку `X-User-Role`.

## Конфигурация (`application.yml`)

- `JWT_PUBLIC_KEY_LOCATION` — путь к публичному RSA-ключу в PEM-формате (по умолчанию `file:/keys/public.pem`);
- `JWT_ROLE_CLAIM` — имя claim в JWT с ролью пользователя (по умолчанию `role`);
- `CORS_ALLOWED_ORIGINS` — разрешённые origins через запятую (по умолчанию `http://localhost:3000`);
- `AUTH_SERVICE_URL` (`http://auth:8080`), `CATALOG_SERVICE_URL` (`http://catalog:5000`), `CART_SERVICE_URL` (`http://cart:5000`), `CHAT_SERVICE_URL` (`http://chat:5000`), `PAYMENT_SERVICE_URL` (`http://payment:5000`).

Порт сервиса: `8080` (в Docker пробрасывается как `${API_GATEWAY_PORT:-8080}:8080`).

## Запуск и сборка

Из корня проекта:

```bash
docker compose up -d api-gateway
```

Локально (Java 21 / Maven):

```bash
cd services/api-gateway/api-gateway
mvn test-compile
mvn spring-boot:run
```
