# 3d.hara.center — «Кристалл Жизни» / «Сердце Мира»

Интерактивный 3D-движок на TypeScript + Three.js и удалённый MCP-сервер с OAuth 2.1 (PKCE S256 + RFC 7591) для подключения к ChatGPT.

## Структура

- `src/engine/` — 3D-движок: процедурные текстуры (`textures.ts`), фиксированная 3D-физика (`physics.ts`), частицы (`particles.ts`), генератор 5 миров (`worldBuilder.ts`), игровой цикл и миникарта (`gameEngine.ts`).
- `server/` — Node.js + TypeScript + `node:sqlite` (`DatabaseSync`) + `@modelcontextprotocol/sdk`:
  - `GET /api/health` — статус сервиса.
  - `GET /api/world` — живое состояние мира для 3D-движка.
  - `POST /mcp` — удалённый Streamable HTTP MCP-эндпоинт (14 инструментов).
  - OAuth 2.1: `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/register`, `/authorize`, `/token`, `/revoke`.
- `benchmarks/` — TypeScript-бенчмарки (`tinybench`) для горячих путей 3D-физики и SQLite/MCP/OAuth.

## Сборка, линтеры, бенчмарки и E2E-тесты

```bash
npm install
npm run lint      # tsc (client, server, bench, e2e) + eslint + stylelint
npm run check     # lint + build + строгий CSP-аудит dist/
npm run bench     # сборка и прогон бенчмарков физики и SQLite/MCP/OAuth
npm run test:e2e  # сквозные Playwright-тесты (изолированная временная БД)
```

Для вывода результатов бенчмарков в JSON: `node dist-bench/run.mjs --json`.

Сервис управляется через `systemd`: `crystal3d-mcp.service` (секреты и порт хранятся в `/etc/crystal3d-mcp.env`).

## Подключение к ChatGPT (MCP Connector)

1. URL MCP-сервера: `https://3d.hara.center/mcp`
2. Аутентификация: `OAuth` (поддерживаются `/.well-known/*` и динамическая регистрация `/register` + PKCE `S256`).
3. На экране подтверждения введите `MCP_ACCESS_TOKEN` из `/etc/crystal3d-mcp.env`.
