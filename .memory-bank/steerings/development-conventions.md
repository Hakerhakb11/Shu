# Соглашения разработки

- Рабочий цикл и команды описаны в корневом [AGENTS.md](../../AGENTS.md). Сервисы находятся в `services/`, контракты в `contracts/`, проектная документация в `docs/`.
- При изменении публичного API проверь контракт OpenAPI и зависимых клиентов. При изменении схемы БД добавь миграцию Alembic для Catalog или Flyway для Auth.
- Коммиты атомарные. Формат — одно английское сообщение Conventional Commits. Базовые правила веток, PR и релизов находятся в [git-conventions](../../.agents/rules/git-conventions.md). Правила README и диаграмм — в [docs-conventions](../../.agents/rules/docs-conventions.md).
- Локальный `origin/HEAD` указывает на `main`. Базу PR сверяй с веткой разработки задачи. Для библиотечной функции база — `dev`.
