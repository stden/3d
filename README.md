# 3d.hara.center — «Кристалл Жизни» / «Сердце Мира»

Интерактивный 3D-движок на TypeScript + Three.js и удалённый Streamable HTTP MCP-сервер с OAuth 2.1 (PKCE `S256` + RFC 7591 DCR + RFC 8707 `resource` + OIDC Discovery + CORS) для подключения к **ChatGPT, Claude, Grok, Claude Code, Cursor, VS Code, Windsurf** и любым совместимым MCP-клиентам.

## Структура

- `src/engine/` — 3D-движок: процедурные текстуры (`textures.ts`), фиксированная 3D-физика (`physics.ts`), частицы (`particles.ts`), генератор 5 миров (`worldBuilder.ts`), игровой цикл и миникарта (`gameEngine.ts`).
- `src/data/` — канонический лор (`lore.ts`) и конфигурации подключения MCP-клиентов (`mcpClients.ts`).
- `server/` — Node.js + TypeScript + `node:sqlite` (`DatabaseSync`) + `@modelcontextprotocol/sdk`:
  - `GET /api/health` — статус сервиса, `oauth_metadata` и `supported_clients`.
  - `GET /api/world` — живое состояние мира для 3D-движка.
  - `POST /mcp` (`OPTIONS /mcp` 204 CORS) — удалённый Streamable HTTP MCP-эндпоинт (14 инструментов).
  - OAuth 2.1 / OIDC Discovery:
    - `/.well-known/oauth-protected-resource` и `/.well-known/oauth-protected-resource/mcp`
    - `/.well-known/oauth-authorization-server`, `/.well-known/oauth-authorization-server/mcp`, `/.well-known/openid-configuration`, `/.well-known/openid-configuration/mcp`
    - `/register` (RFC 7591, до 10 `redirect_uris`, `https:`, loopback `http:`, а также deep-link схемы `claude://`, `cursor://`, `vscode://`, `vscode-insiders://`, `windsurf://`)
    - `/authorize`, `/token` (с валидацией RFC 8707 `resource`), `/revoke`
- `benchmarks/` — TypeScript-бенчмарки (`tinybench`) для горячих путей 3D-физики и SQLite/MCP/OAuth.

## Подключение по MCP

Общий URL MCP-сервера: `https://3d.hara.center/mcp`

### 1. ChatGPT (OpenAI MCP Connector)
1. **Settings → Connectors → Create connector**.
2. **MCP Server URL:** `https://3d.hara.center/mcp`
3. **Authentication:** `OAuth` (на экране подтверждения введите `MCP_ACCESS_TOKEN` из `/etc/crystal3d-mcp.env`).

### 2. Claude (`claude.ai` и Claude Desktop)
- **Web (`claude.ai`):** *Settings → Connectors → Add custom connector* → `https://3d.hara.center/mcp` (вход по OAuth 2.1).
- **Claude Desktop** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "crystal-of-life-3d": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://3d.hara.center/mcp"]
    }
  }
}
```

### 3. Grok (xAI Remote MCP)
Подключите удалённый Streamable HTTP MCP через OAuth или Bearer-токен:
```json
{
  "type": "mcp",
  "server_label": "crystal_of_life_3d",
  "server_url": "https://3d.hara.center/mcp",
  "headers": {
    "Authorization": "Bearer <MCP_ACCESS_TOKEN>"
  }
}
```

### 4. Claude Code / Cursor / VS Code / Windsurf
```bash
claude mcp add --transport http crystal-of-life-3d https://3d.hara.center/mcp
```
Для `mcp.json` (Cursor / VS Code / Windsurf) поддерживаются как Bearer-токен, так и нативные OAuth-схемы `cursor://`, `vscode://`, `vscode-insiders://`, `windsurf://`:
```json
{
  "mcpServers": {
    "crystal-of-life-3d": {
      "url": "https://3d.hara.center/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_ACCESS_TOKEN>"
      }
    }
  }
}
```

## Сборка, линтеры, тесты, бенчмарки и E2E

```bash
npm install
npm run lint           # tsc (client, server, bench, e2e, test) + eslint + stylelint
npm run check          # lint + build + строгий CSP-аудит dist/
npm run test:coverage  # Vitest юнит/интеграционные тесты со 100% порогом покрытия
npm run bench          # сборка и прогон бенчмарков физики и SQLite/MCP/OAuth
npm run test:e2e       # сквозные Playwright-тесты (изолированная временная БД)
```

Для вывода результатов бенчмарков в JSON: `node dist-bench/run.mjs --json`.

Сервис управляется через `systemd`: `crystal3d-mcp.service` (секреты и порт хранятся в `/etc/crystal3d-mcp.env`).
