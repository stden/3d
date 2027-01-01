import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { getWorldSnapshot, initDatabase } from './db.js';
import { handleMcpRequest } from './mcp.js';
import { handleOAuthRoute, isAuthorizedBearer, sendJson, sendUnauthorizedMcp } from './oauth.js';

const PORT = Number(process.env.PORT ?? 8240);
const HOST = process.env.HOST ?? '127.0.0.1';
const PUBLIC_URL = (process.env.PUBLIC_URL ?? 'https://3d.hara.center').replace(/\/+$/, '');
const DB_PATH = process.env.DB_PATH ?? '/srv/3d.hara.center/data/crystal_world.sqlite';
const MASTER_TOKEN = (process.env.MCP_ACCESS_TOKEN ?? '').trim();

if (!MASTER_TOKEN || MASTER_TOKEN.length < 32) {
  console.error('MCP_ACCESS_TOKEN must be configured (at least 32 characters)');
  process.exit(1);
}

const db = initDatabase(DB_PATH);

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const hostHeader = req.headers.host ?? `${HOST}:${PORT}`;
    const url = new URL(req.url ?? '/', `http://${hostHeader}`);
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/health')) {
      sendJson(res, 200, {
        status: 'ok',
        service: 'crystal3d-mcp',
        mcp_endpoint: `${PUBLIC_URL}/mcp`,
        oauth_metadata: `${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp`,
        supported_clients: ['chatgpt', 'claude', 'grok', 'claude-code', 'cursor', 'vscode'],
      });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/world') {
      sendJson(res, 200, getWorldSnapshot(db));
      return;
    }

    const handledOAuth = await handleOAuthRoute(req, res, url, db, {
      publicUrl: PUBLIC_URL,
      masterToken: MASTER_TOKEN,
    });
    if (handledOAuth) return;

    if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) {
      if (method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (!isAuthorizedBearer(req, db, MASTER_TOKEN)) {
        sendUnauthorizedMcp(res, PUBLIC_URL);
        return;
      }
      await handleMcpRequest(req, res, db);
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  } catch (err) {
    console.error('Unhandled request error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'internal_error' });
    }
  }
}

const httpServer = createServer((req, res) => {
  void handleHttpRequest(req, res);
});

httpServer.listen(PORT, HOST, () => {
  console.log(`crystal3d-mcp listening on http://${HOST}:${PORT} (public: ${PUBLIC_URL})`);
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}, closing server...`);
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
