import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as HttpModule from 'node:http';
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpPair } from '../helpers/httpMocks.js';

const tempDirs: string[] = [];
const originalEnv = { ...process.env };

function makeTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-index-test-'));
  tempDirs.push(dir);
  return join(dir, 'index.sqlite');
}

afterEach(() => {
  process.env = { ...originalEnv };
  vi.resetModules();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/index entrypoint', () => {
  it('exits with code 1 when MCP_ACCESS_TOKEN is missing or too short', async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('PROCESS_EXIT_1');
    }) as never);

    vi.doMock('node:http', () => ({
      createServer: vi.fn(),
    }));

    delete process.env.MCP_ACCESS_TOKEN;
    await expect(import('../../../server/index.js')).rejects.toThrow('PROCESS_EXIT_1');
    expect(exitSpy).toHaveBeenCalledWith(1);

    vi.resetModules();
    process.env.MCP_ACCESS_TOKEN = 'short-token';
    await expect(import('../../../server/index.js')).rejects.toThrow('PROCESS_EXIT_1');
  });

  it('starts HTTP server, dispatches API/OAuth/MCP/404/500 routes, and shuts down cleanly on signals', async () => {
    vi.resetModules();
    const token = 'valid-master-token-with-plenty-of-length-123456';
    process.env.MCP_ACCESS_TOKEN = token;
    process.env.DB_PATH = makeTempDbPath();
    process.env.PORT = '0';
    process.env.HOST = '127.0.0.1';
    process.env.PUBLIC_URL = 'https://3d.hara.center/';

    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    const actualHttp = await vi.importActual<typeof HttpModule>('node:http');
    let capturedHandler!: RequestListener;
    let realServer!: Server;
    const origClose = { spy: null as ReturnType<typeof vi.fn> | null };

    vi.doMock('node:http', () => ({
      createServer: (handler: RequestListener) => {
        capturedHandler = handler;
        realServer = actualHttp.createServer(handler);
        const realListen = realServer.listen.bind(realServer);
        realServer.listen = ((_p: number, h: string, cb?: () => void) => realListen(0, h, cb)) as typeof realServer.listen;
        origClose.spy = vi.spyOn(realServer, 'close');
        return realServer;
      },
    }));

    const sigtermHandlers: Array<() => void> = [];
    const sigintHandlers: Array<() => void> = [];
    const onSpy = vi.spyOn(process, 'on').mockImplementation(((event: string, fn: () => void) => {
      if (event === 'SIGTERM') sigtermHandlers.push(fn);
      if (event === 'SIGINT') sigintHandlers.push(fn);
      return process;
    }) as never);

    await import('../../../server/index.js');
    await new Promise<void>((resolve) => {
      if (realServer.listening) resolve();
      else realServer.once('listening', resolve);
    });
    const port = (realServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    expect(onSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));
    expect(onSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));

    // /api/health and /health
    for (const path of ['/api/health', '/health']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as { mcp_endpoint: string };
      expect(data.mcp_endpoint).toBe('https://3d.hara.center/mcp');
    }

    // /api/world
    const worldRes = await fetch(`${base}/api/world`);
    expect(worldRes.status).toBe(200);
    expect(((await worldRes.json()) as { biomes: unknown[] }).biomes).toHaveLength(5);

    // Delegated OAuth route
    const oauthRes = await fetch(`${base}/.well-known/oauth-authorization-server`);
    expect(oauthRes.status).toBe(200);

    // /mcp OPTIONS -> 204
    const optRes = await fetch(`${base}/mcp`, { method: 'OPTIONS' });
    expect(optRes.status).toBe(204);

    // /mcp/ without auth -> 401
    const unauthRes = await fetch(`${base}/mcp/`, { method: 'POST', body: '{}' });
    expect(unauthRes.status).toBe(401);

    // /mcp with master bearer -> 200 JSON-RPC
    const authMcp = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_game_overview', arguments: {} } }),
    });
    expect(authMcp.status).toBe(200);

    // 404 fallback + missing method/url/host defaults
    const notFound = createHttpPair({});
    await capturedHandler(notFound.req, notFound.res);
    expect(notFound.mockRes.statusCode).toBe(404);

    // Unhandled error with !headersSent -> 500
    const throwingReq = {
      get method() {
        return 'GET';
      },
      get url() {
        throw new Error('bad url getter');
      },
      headers: {},
    } as unknown as IncomingMessage;
    const errPair = createHttpPair({});
    await capturedHandler(throwingReq, errPair.res);
    expect(errPair.mockRes.statusCode).toBe(500);

    // Unhandled error when headersSent === true -> no writeHead
    const sentPair = createHttpPair({});
    sentPair.mockRes.writeHead(202, {});
    await capturedHandler(throwingReq, sentPair.res as ServerResponse);
    expect(sentPair.mockRes.statusCode).toBe(202);

    // Shutdown signals (close mocks safe repeat close without double-closing sqlite)
    sigtermHandlers[0]?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(origClose.spy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);

    // Also invoke SIGINT branch safely (with mocked close since db/server already closed)
    origClose.spy!.mockImplementation((() => realServer) as never);
    sigintHandlers[0]?.();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});
