import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockReqRes } from './helpers/httpMock.js';

const ORIGINAL_ENV = { ...process.env };
const EXIT_SENTINEL = new Error('PROCESS_EXIT_1');

function cleanupSignalListeners(
  beforeTerm: NodeJS.SignalsListener[],
  beforeInt: NodeJS.SignalsListener[],
): void {
  for (const fn of process.listeners('SIGTERM')) {
    if (!beforeTerm.includes(fn)) process.off('SIGTERM', fn);
  }
  for (const fn of process.listeners('SIGINT')) {
    if (!beforeInt.includes(fn)) process.off('SIGINT', fn);
  }
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
  vi.doUnmock('node:http');
  vi.doUnmock('../../server/db.js');
  vi.doUnmock('../../server/mcp.js');
  vi.doUnmock('../../server/oauth.js');
});

describe('server/index.ts', () => {
  it('exits with code 1 when MCP_ACCESS_TOKEN is missing or shorter than 32 chars', async () => {
    for (const badToken of [undefined, 'short-token']) {
      vi.resetModules();
      process.env = { ...ORIGINAL_ENV };
      if (badToken === undefined) delete process.env.MCP_ACCESS_TOKEN;
      else process.env.MCP_ACCESS_TOKEN = badToken;

      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const exitSpy = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => {
          throw EXIT_SENTINEL;
        }) as never);

      await expect(import('../../server/index.js')).rejects.toThrow(EXIT_SENTINEL);
      expect(exitSpy).toHaveBeenCalledWith(1);
      errSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  it('boots with default env, routes all endpoints, handles errors, and shuts down cleanly', async () => {
    const beforeTerm = process.listeners('SIGTERM');
    const beforeInt = process.listeners('SIGINT');

    const closeDbSpy = vi.fn();
    const fakeDb = { close: closeDbSpy };
    const getWorldSnapshotSpy = vi.fn(() => ({ meta: { active_title: 'Test' }, biomes: [] }));
    const handleMcpRequestSpy = vi.fn(async (_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200);
      res.end('mcp-ok');
    });
    const handleOAuthRouteSpy = vi.fn(async () => false);
    const isAuthorizedBearerSpy = vi.fn(() => false);
    const sendUnauthorizedMcpSpy = vi.fn((res: ServerResponse) => {
      res.writeHead(401);
      res.end('unauth');
    });
    const sendJsonSpy = vi.fn((res: ServerResponse, status: number, payload: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });

    let requestHandler!: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    const fakeServer = {
      listen: vi.fn((_port: number, _host: string, cb: () => void) => {
        cb();
      }),
      close: vi.fn((cb: () => void) => {
        cb();
      }),
    };

    vi.doMock('node:http', () => ({
      createServer: (handler: typeof requestHandler) => {
        requestHandler = handler;
        return fakeServer;
      },
    }));
    vi.doMock('../../server/db.js', () => ({
      initDatabase: vi.fn(() => fakeDb),
      getWorldSnapshot: getWorldSnapshotSpy,
    }));
    vi.doMock('../../server/mcp.js', () => ({
      handleMcpRequest: handleMcpRequestSpy,
    }));
    vi.doMock('../../server/oauth.js', () => ({
      MCP_CORS_HEADERS: { 'Access-Control-Allow-Origin': '*' },
      handleOAuthRoute: handleOAuthRouteSpy,
      isAuthorizedBearer: isAuthorizedBearerSpy,
      sendJson: sendJsonSpy,
      sendUnauthorizedMcp: sendUnauthorizedMcpSpy,
    }));

    delete process.env.PORT;
    delete process.env.HOST;
    delete process.env.PUBLIC_URL;
    delete process.env.DB_PATH;
    process.env.MCP_ACCESS_TOKEN = 'a'.repeat(32);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    try {
      await import('../../server/index.js');

      expect(fakeServer.listen).toHaveBeenCalledWith(8240, '127.0.0.1', expect.any(Function));

      // /api/health and /health (plus fallback url & method when omitted)
      const h1 = createMockReqRes({ method: 'GET', url: '/api/health' });
      await requestHandler(h1.req, h1.res);
      expect(h1.res.statusCode).toBe(200);
      const h1Json = h1.res.json<{ service: string; supported_clients: string[] }>();
      expect(h1Json.service).toBe('crystal3d-mcp');
      expect(h1Json.supported_clients).toEqual(expect.arrayContaining(['chatgpt', 'claude', 'grok']));

      const h2 = createMockReqRes({ method: 'GET', url: '/health' });
      await requestHandler(h2.req, h2.res);
      expect(h2.res.statusCode).toBe(200);

      // /api/world
      const wCtx = createMockReqRes({
        method: 'GET',
        url: '/api/world',
        headers: { host: '3d.hara.center' },
      });
      await requestHandler(wCtx.req, wCtx.res);
      expect(getWorldSnapshotSpy).toHaveBeenCalledWith(fakeDb);
      expect(wCtx.res.statusCode).toBe(200);

      // OAuth handled route
      handleOAuthRouteSpy.mockResolvedValueOnce(true);
      const oaCtx = createMockReqRes({ method: 'GET', url: '/authorize' });
      await requestHandler(oaCtx.req, oaCtx.res);
      expect(oaCtx.res.body).toBe('');

      // /mcp OPTIONS -> 204 + CORS
      const optCtx = createMockReqRes({ method: 'OPTIONS', url: '/mcp' });
      await requestHandler(optCtx.req, optCtx.res);
      expect(optCtx.res.statusCode).toBe(204);
      expect(optCtx.res.getHeader('access-control-allow-origin')).toBe('*');

      // /mcp unauthorized -> 401
      isAuthorizedBearerSpy.mockReturnValueOnce(false);
      const unauthCtx = createMockReqRes({ method: 'POST', url: '/mcp/sub' });
      await requestHandler(unauthCtx.req, unauthCtx.res);
      expect(sendUnauthorizedMcpSpy).toHaveBeenCalled();

      // /mcp authorized -> handleMcpRequest
      isAuthorizedBearerSpy.mockReturnValueOnce(true);
      const mcpCtx = createMockReqRes({ method: 'POST', url: '/mcp' });
      await requestHandler(mcpCtx.req, mcpCtx.res);
      expect(handleMcpRequestSpy).toHaveBeenCalledWith(mcpCtx.req, mcpCtx.res, fakeDb);

      // Unknown route (with omitted req.url and req.method) -> 404
      const notFoundCtx = createMockReqRes({});
      await requestHandler(notFoundCtx.req, notFoundCtx.res);
      expect(notFoundCtx.res.statusCode).toBe(404);

      // Unhandled error with headersSent = false -> 500 JSON
      handleOAuthRouteSpy.mockRejectedValueOnce(new Error('boom'));
      const errCtx1 = createMockReqRes({ method: 'GET', url: '/boom' });
      await requestHandler(errCtx1.req, errCtx1.res);
      expect(errCtx1.res.statusCode).toBe(500);

      // Unhandled error with headersSent = true -> skip sendJson
      handleOAuthRouteSpy.mockRejectedValueOnce(new Error('boom2'));
      const errCtx2 = createMockReqRes({ method: 'GET', url: '/boom2' });
      errCtx2.res.headersSent = true;
      await requestHandler(errCtx2.req, errCtx2.res);
      expect(errCtx2.res.body).toBe('');

      // Explicit env branch + SIGTERM / SIGINT shutdown handlers
      process.emit('SIGTERM');
      process.emit('SIGINT');
      expect(fakeServer.close).toHaveBeenCalledTimes(2);
      expect(closeDbSpy).toHaveBeenCalledTimes(2);
      expect(exitSpy).toHaveBeenCalledWith(0);
    } finally {
      cleanupSignalListeners(beforeTerm, beforeInt);
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  it('uses explicit PORT, HOST, PUBLIC_URL, and DB_PATH environment variables', async () => {
    const beforeTerm = process.listeners('SIGTERM');
    const beforeInt = process.listeners('SIGINT');

    const fakeDb = { close: vi.fn() };
    const initDbSpy = vi.fn(() => fakeDb);
    const fakeServer = {
      listen: vi.fn((_p: number, _h: string, cb: () => void) => cb()),
      close: vi.fn((cb: () => void) => cb()),
    };

    vi.doMock('node:http', () => ({ createServer: () => fakeServer }));
    vi.doMock('../../server/db.js', () => ({
      initDatabase: initDbSpy,
      getWorldSnapshot: vi.fn(),
    }));
    vi.doMock('../../server/mcp.js', () => ({ handleMcpRequest: vi.fn() }));
    vi.doMock('../../server/oauth.js', () => ({
      MCP_CORS_HEADERS: { 'Access-Control-Allow-Origin': '*' },
      handleOAuthRoute: vi.fn(async () => false),
      isAuthorizedBearer: vi.fn(() => false),
      sendJson: vi.fn(),
      sendUnauthorizedMcp: vi.fn(),
    }));

    process.env.PORT = '9999';
    process.env.HOST = '0.0.0.0';
    process.env.PUBLIC_URL = 'https://example.org/';
    process.env.DB_PATH = '/tmp/explicit.sqlite';
    process.env.MCP_ACCESS_TOKEN = 'b'.repeat(40);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await import('../../server/index.js');
      expect(initDbSpy).toHaveBeenCalledWith('/tmp/explicit.sqlite');
      expect(fakeServer.listen).toHaveBeenCalledWith(9999, '0.0.0.0', expect.any(Function));
    } finally {
      cleanupSignalListeners(beforeTerm, beforeInt);
      logSpy.mockRestore();
    }
  });
});
