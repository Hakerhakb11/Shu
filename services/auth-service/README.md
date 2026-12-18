# Auth Service

Auth Service реализован по Clean Architecture и предоставляет API регистрации, аутентификации, управления сессиями, ролями (переход `CLIENT` → `SELLER`) и пользовательскими профилями.

## Запуск

Из корня проекта:

```bash
docker compose up -d auth-postgres redis auth
```

Локально с уже запущенными PostgreSQL и Redis:

```bash
cd services/auth-service
mvn spring-boot:run
```

Запуск модульных тестов:

```bash
cd services/auth-service
mvn test
```

## Конфигурация

Переменные окружения (см. `src/main/resources/application.yaml`):

- `SERVER_PORT` — HTTP-порт сервиса внутри контейнера/локально (по умолчанию `8080`, в Docker пробрасывается как `${AUTH_SERVICE_PORT:-8081}:8080`);
- `AUTH_DB_URL` — JDBC URL PostgreSQL (по умолчанию `jdbc:postgresql://localhost:5432/auth_db`);
- `AUTH_DB_USER`, `AUTH_DB_PASSWORD` — учетные данные БД (`auth_user` / `auth_password`);
- `REDIS_HOST`, `REDIS_PORT` — Redis для blacklist access-токенов (по умолчанию `localhost:6379`);
- `AUTH_ACCESS_TTL_SECONDS` — срок жизни access-токена в секундах (по умолчанию `900`);
- `AUTH_REFRESH_TTL_DAYS` — срок жизни refresh-сессии в днях (по умолчанию `30`);
- `AUTH_COOKIE_SECURE` — флаг `Secure` для cookie `refreshToken` (по умолчанию `false`);
- `AUTH_JWT_PRIVATE_KEY_PEM` — RSA private key в формате PKCS#8 PEM;
- `AUTH_JWT_PUBLIC_KEY_PEM` — RSA public key в формате X.509 PEM;
- `AUTH_DEFAULT_MODERATOR_EMAIL` — email модератора по умолчанию (по умолчанию `moderator@shu.local`);
- `AUTH_DEFAULT_MODERATOR_PASSWORD` — пароль модератора по умолчанию, минимум 6 символов (по умолчанию `moderator123`).

Если `AUTH_JWT_PRIVATE_KEY_PEM` не задан, сервис генерирует RSA-пару при запуске. Для нескольких экземпляров сервиса и проверки токенов в `api-gateway` ключи необходимо передавать из внешнего конфигурационного окружения.

При старте `DefaultModeratorInitializer` автоматически создает учетную запись модератора (`MODERATOR`, отображаемое имя `Модератор`), если пользователя с `AUTH_DEFAULT_MODERATOR_EMAIL` еще нет в базе.

## API

Контракт: `contracts/auth/openapi.yaml`.

### Аутентификация и роли

- `POST /auth/register` — регистрация нового пользователя (`email`, `password` от 6 символов, опционально `role`: `CLIENT` или `SELLER`, по умолчанию `CLIENT`, и `displayName` от 2 до 100 символов). Если `displayName` не указано, используется локальная часть email; автоматически генерируется уникальный `publicId` вида `id-xxxxxxxx`.
- `POST /auth/login` — вход по `email` и `password`; возвращает `accessToken` (`Bearer`) и устанавливает HttpOnly cookie `refreshToken`.
- `POST /auth/refresh` — обновление `accessToken` по HttpOnly cookie `refreshToken` с ротацией refresh-токена (`Set-Cookie`).
- `POST /auth/logout` — отзыв refresh-токена в PostgreSQL, очистка cookie `refreshToken` (`Max-Age=0`) и, при переданном заголовке `Authorization: Bearer ...`, добавление `jti` access-токена в blacklist в Redis до истечения срока действия токена.
- `POST /auth/become-seller` — переход пользователя из роли `CLIENT` в `SELLER` (сценарий как на Avito: все новые пользователи начинают как покупатели и становятся продавцами при публикации объявления). Перевыпускает `accessToken` с новой ролью и ротирует cookie `refreshToken` (идемпотентно для уже существующего `SELLER`).

### Профили пользователей

- `GET /auth/profile` — получение полного профиля текущего пользователя по Bearer access-токену (`id`, `publicId`, `email`, `displayName`, `avatarUrl`, `role`).
- `PUT /auth/profile` — обновление `displayName` (2–100 символов) и `avatarUrl` (`http(s)://...` или растровое изображение `data:image/(png|jpeg|jpg|webp|gif);base64,...` длиной до 200 000 символов; пустое значение/null сбрасывает аватар).
- `GET /auth/users/{userId}` — получение публичного профиля пользователя по UUID (без `email`, для чата и карточек книг).
- `POST /auth/users/batch` — пакетное получение публичных профилей по списку `userIds` (до 100 UUID за запрос, без `email`).

Refresh-токен передается в HttpOnly cookie `refreshToken` (`SameSite=Strict`, `Path=/auth`) и хранится в PostgreSQL только в виде SHA-256 хэша.

## JWT Claims (RS256)

Access-токен подписывается приватным RSA-ключом и содержит:

- `sub` — UUID пользователя;
- `jti` — UUID токена (используется для отзыва в Redis при logout);
- `role` — роль пользователя (`CLIENT`, `SELLER`, `MODERATOR`, `ADMIN`, `COURIER`);
- `iat`, `exp` — время выпуска и истечения токена.

## Ответственность сервиса

- регистрация и валидация учетных данных;
- аутентификация (вход) и хэширование паролей (BCrypt);
- выпуск RS256 access JWT и управление refresh-сессиями с ротацией и отзывом;
- отзыв access-токенов через Redis (`jti` blacklist) при logout;
- управление ролями (включая переход `CLIENT` → `SELLER` через `/auth/become-seller` и инициализацию дефолтного модератора);
- хранение, редактирование и выдача профилей пользователей (`displayName`, `publicId`, `avatarUrl`), включая публичные профили без раскрытия `email`.

## База данных и хранилище

Схема PostgreSQL управляется миграциями Flyway (`V1__init_auth.sql`, `V2__add_user_profile_fields.sql`):

- `users` (`id`, `email`, `password_hash`, `role`, `display_name`, `public_id`, `avatar_url`) — учетные записи и профили пользователей;
- `refresh_tokens` (`id`, `user_id`, `token_hash`, `expires_at`, `revoked`) — активные и отозванные refresh-сессии.

Redis используется для хранения отозванных `jti` access-токенов с TTL до их истечения.

## Роли

```text
CLIENT
SELLER
MODERATOR
ADMIN
COURIER
```
