# 3d.hara.center — «Кристалл Жизни» / «Сердце Мира»

Интерактивный 3D-движок на TypeScript + Three.js и удалённый Streamable HTTP MCP-сервер с OAuth 2.1 (`PKCE S256` + RFC 7591 DCR + RFC 8707 `resource`), `Authorization: Bearer` и `X-API-Key` для **ChatGPT**, **Claude**, **Grok (xAI API)**, **Cursor / VS Code / Windsurf** и **Gemini CLI**.

## Структура

- `src/engine/` — 3D-движок: процедурные текстуры (`textures.ts`), фиксированная 3D-физика (`physics.ts`), частицы (`particles.ts`), генератор 5 миров (`worldBuilder.ts`), игровой цикл и миникарта (`gameEngine.ts`).
- `server/` — Node.js + TypeScript + `node:sqlite` (`DatabaseSync`) + `@modelcontextprotocol/sdk`:
  - `GET /api/health` — статус сервиса.
  - `GET /api/world` — живое состояние мира для 3D-движка.
  - `POST /mcp` — удалённый Streamable HTTP MCP-эндпоинт (12 инструментов управления мирами, персонажами и лором).
  - OAuth 2.1 / OIDC discovery: `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`, `/register`, `/authorize`, `/token`, `/revoke`.
- `benchmarks/` — TypeScript-бенчмарки (`tinybench`) для горячих путей 3D-физики и SQLite/MCP/OAuth.

## Сборка, линтеры, тесты и бенчмарки

```bash
npm install
npm run lint           # tsc + eslint + stylelint + html-validate + knip + dependency-cruiser + prettier
npm run check          # lint + build + строгий CSP-аудит dist/ + size-limit
npm run lint:audit     # npm audit --omit=dev --audit-level=high
npm run lint:ci        # actionlint (.github/workflows/ci.yml)
npm run lint:secrets   # gitleaks (.gitleaks.toml)
npm run test:coverage  # Vitest + V8 coverage (порог 100%)
npm run bench          # сборка и прогон бенчмарков физики и SQLite/MCP/OAuth
npm run test:e2e       # сквозные Playwright-тесты + Axe WCAG A/AA аудит (изолированная БД)
```

Сервис управляется через `systemd`: `crystal3d-mcp.service` (секреты и порт хранятся в `/etc/crystal3d-mcp.env`).

## Подключение по MCP

- **Endpoint:** `https://3d.hara.center/mcp`
- **OAuth 2.1:** `PKCE S256` + динамическая регистрация (`/register`), поддерживаются `https://`, loopback `http://`, а также desktop URI (`claude://`, `cursor://`, `vscode://`, `vscode-insiders://`, `windsurf://`) и RFC 8707 `resource`.
- **Токен доступа:** `MCP_ACCESS_TOKEN` из `/etc/crystal3d-mcp.env` (на форме согласия OAuth либо напрямую в заголовках `Authorization: Bearer <token>` / `X-API-Key: <token>`).

### 1. ChatGPT (Connectors / Developer Mode)

1. **Settings -> Apps & Connectors -> Create** -> **MCP Server URL:** `https://3d.hara.center/mcp`.
2. **Authentication:** `OAuth` (ChatGPT автоматически использует `/.well-known/*` и `/register`).
3. На странице подтверждения вставьте `MCP_ACCESS_TOKEN`.

### 2. Claude (`claude.ai`, Claude Code, Claude Desktop)

- **claude.ai:** добавьте **Custom Connector** с URL `https://3d.hara.center/mcp` и подтвердите доступ OAuth 2.1.
- **Claude Code:**
  ```bash
  claude mcp add --transport http crystal3d https://3d.hara.center/mcp
  ```
- **Claude Desktop (`claude_desktop_config.json`):**
  ```json
  {
    "mcpServers": {
      "crystal3d": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://3d.hara.center/mcp"]
      }
    }
  }
  ```

### 3. Grok (xAI API / Responses API)

Передайте инструмент MCP в `tools` при обращении к xAI API:

```json
{
  "type": "mcp",
  "server_label": "crystal3d",
  "server_url": "https://3d.hara.center/mcp",
  "authorization": "Bearer <MCP_ACCESS_TOKEN>"
}
```

Также поддерживается передача токена в заголовке `X-API-Key: <MCP_ACCESS_TOKEN>`.

### 4. Cursor, VS Code, Windsurf и Gemini CLI

```json
{
  "mcpServers": {
    "crystal3d": {
      "url": "https://3d.hara.center/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_ACCESS_TOKEN>"
      }
    }
  }
}
```

Gemini CLI:

```bash
gemini mcp add --transport http crystal3d https://3d.hara.center/mcp
```
