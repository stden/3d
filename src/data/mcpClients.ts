export type McpClientId = 'chatgpt' | 'claude' | 'grok' | 'claude-code' | 'ide' | 'curl';

export interface McpClientGuide {
  id: McpClientId;
  label: string;
  badge: string;
  authMode: string;
  steps: string[];
  snippetTitle: string;
  snippet: string;
}

export const MCP_ENDPOINT_URL = 'https://3d.hara.center/mcp';

export const MCP_CLIENT_GUIDES: McpClientGuide[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    badge: 'OpenAI Connectors / OAuth 2.1',
    authMode: 'OAuth 2.1 (PKCE S256 + DCR) или Bearer-токен',
    steps: [
      'Откройте Settings → Connectors (или Apps & Connectors) → Create connector.',
      'Укажите MCP Server URL: https://3d.hara.center/mcp и выберите Authentication: OAuth.',
      'На экране подтверждения OAuth введите MCP_ACCESS_TOKEN и разрешите доступ к миру.',
    ],
    snippetTitle: 'Параметры ChatGPT MCP Connector',
    snippet: `{
  "name": "Crystal of Life 3D",
  "mcp_server_url": "${MCP_ENDPOINT_URL}",
  "authentication": "OAuth",
  "oauth_discovery": "https://3d.hara.center/.well-known/oauth-protected-resource/mcp"
}`,
  },
  {
    id: 'claude',
    label: 'Claude',
    badge: 'claude.ai & Claude Desktop',
    authMode: 'OAuth 2.1 (claude:// + RFC 8707) или mcp-remote',
    steps: [
      'В claude.ai: Settings → Connectors → Add custom connector и вставьте https://3d.hara.center/mcp (вход через OAuth).',
      'Для Claude Desktop (claude_desktop_config.json) используйте конфигурацию с mcp-remote ниже.',
      'Перезапустите Claude Desktop и подтвердите доступ через браузер или Bearer-заголовок.',
    ],
    snippetTitle: 'claude_desktop_config.json',
    snippet: `{
  "mcpServers": {
    "crystal-of-life-3d": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${MCP_ENDPOINT_URL}"]
    }
  }
}`,
  },
  {
    id: 'grok',
    label: 'Grok',
    badge: 'xAI Grok / Remote MCP',
    authMode: 'Streamable HTTP + OAuth 2.1 или Authorization: Bearer',
    steps: [
      'В настройках Grok Tools / xAI API Remote MCP добавьте удалённый сервер Streamable HTTP.',
      'Укажите URL https://3d.hara.center/mcp и выберите OAuth или заголовок Authorization: Bearer <MCP_ACCESS_TOKEN>.',
      'Проверьте вызов инструментов get_game_overview, list_biomes и upsert_lore.',
    ],
    snippetTitle: 'xAI Grok Remote MCP Tool JSON',
    snippet: `{
  "type": "mcp",
  "server_label": "crystal_of_life_3d",
  "server_url": "${MCP_ENDPOINT_URL}",
  "headers": {
    "Authorization": "Bearer <MCP_ACCESS_TOKEN>"
  }
}`,
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    badge: 'CLI',
    authMode: 'HTTP MCP + OAuth 2.1 или Bearer-токен',
    steps: [
      'Выполните команду добавления удалённого HTTP MCP-сервера в терминале.',
      'Запустите /mcp внутри Claude Code и завершите OAuth-вход (или передайте --header).',
    ],
    snippetTitle: 'Команда Claude Code CLI',
    snippet: `claude mcp add --transport http crystal-of-life-3d ${MCP_ENDPOINT_URL}`,
  },
  {
    id: 'ide',
    label: 'Cursor / VS Code',
    badge: 'IDE & Windsurf',
    authMode: 'Native Deep-Link OAuth (cursor:// / vscode:// / windsurf://) или Bearer',
    steps: [
      'Откройте ~/.cursor/mcp.json, .vscode/mcp.json или конфиг Windsurf и добавьте секцию ниже.',
      'Включите сервер и авторизуйтесь через браузер (схемы cursor://, vscode://, windsurf:// разрешены) или вставьте Bearer-токен.',
    ],
    snippetTitle: 'mcp.json (Cursor / VS Code / Windsurf)',
    snippet: `{
  "mcpServers": {
    "crystal-of-life-3d": {
      "url": "${MCP_ENDPOINT_URL}",
      "headers": {
        "Authorization": "Bearer <MCP_ACCESS_TOKEN>"
      }
    }
  }
}`,
  },
  {
    id: 'curl',
    label: 'cURL / API',
    badge: 'Streamable HTTP JSON-RPC',
    authMode: 'Bearer-токен напрямую',
    steps: [
      'Отправьте POST-запрос на https://3d.hara.center/mcp с заголовками Accept и Authorization.',
      'После изменения мира нажмите «Обновить из MCP» в кодексе игры для мгновенной синхронизации.',
    ],
    snippetTitle: 'Проверка через cURL',
    snippet: `curl -X POST ${MCP_ENDPOINT_URL} \\
  -H "Authorization: Bearer <MCP_ACCESS_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  },
];
