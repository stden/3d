import { spawn } from 'node:child_process';
import { createReadStream, existsSync, rmSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT_DIR = resolve(new URL('../..', import.meta.url).pathname);
const DIST_DIR = join(ROOT_DIR, 'dist');
const FRONT_PORT = Number(process.env.E2E_PORT ?? 4190);
const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT ?? 4191);
const TEST_TOKEN =
  process.env.E2E_MCP_TOKEN ??
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const TEMP_DB = join(tmpdir(), `crystal3d-e2e-${process.pid}-${Date.now()}.sqlite`);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
};

const MCP_PATHS = new Set([
  '/mcp',
  '/authorize',
  '/token',
  '/register',
  '/revoke',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/openid-configuration',
  '/.well-known/openid-configuration/mcp',
]);

function isMcpRoute(pathname) {
  return MCP_PATHS.has(pathname) || pathname.startsWith('/mcp/');
}

function applySecurityHeaders(res, pathname) {
  if (isMcpRoute(pathname)) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; style-src 'self' 'unsafe-inline'; form-action *; frame-ancestors 'none'; object-src 'none'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-Id',
    );
  } else {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }
}

const backend = spawn(process.execPath, [join(ROOT_DIR, 'dist-server', 'index.js')], {
  cwd: ROOT_DIR,
  env: {
    ...process.env,
    PORT: String(BACKEND_PORT),
    HOST: '127.0.0.1',
    PUBLIC_URL: `http://127.0.0.1:${FRONT_PORT}`,
    DB_PATH: TEMP_DB,
    MCP_ACCESS_TOKEN: TEST_TOKEN,
  },
  stdio: 'inherit',
});

function removeTempDbFiles() {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${TEMP_DB}${suffix}`, { force: true });
  }
}

let server = null;
let cleaningUp = false;
async function shutdown(code) {
  if (cleaningUp) return;
  cleaningUp = true;
  server?.close();
  if (backend.exitCode === null && !backend.killed) {
    await new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        backend.kill('SIGKILL');
        resolveExit();
      }, 1500);
      backend.once('exit', () => {
        clearTimeout(timer);
        resolveExit();
      });
      backend.kill('SIGTERM');
    });
  }
  removeTempDbFiles();
  process.exit(code);
}

process.on('exit', removeTempDbFiles);
process.on('SIGTERM', () => void shutdown(0));
process.on('SIGINT', () => void shutdown(0));

async function waitForBackend() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${BACKEND_PORT}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('E2E backend did not become ready in time');
}

function proxyToBackend(req, res, pathname) {
  applySecurityHeaders(res, pathname);
  if (isMcpRoute(pathname) && req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const upstream = httpRequest(
    {
      hostname: '127.0.0.1',
      port: BACKEND_PORT,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (upRes) => {
      for (const [key, value] of Object.entries(upRes.headers)) {
        if (value !== undefined) res.setHeader(key, value);
      }
      res.writeHead(upRes.statusCode ?? 502);
      upRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'bad_gateway', detail: String(err) }));
  });
  req.pipe(upstream);
}

function serveStatic(req, res, pathname) {
  applySecurityHeaders(res, pathname);
  if (pathname === '/oauth-callback') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html lang="en"><body><h1>OAuth Callback</h1></body></html>');
    return;
  }

  const cleanRel = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = join(DIST_DIR, cleanRel);
  const filePath = candidate.startsWith(DIST_DIR) && existsSync(candidate) && statSync(candidate).isFile()
    ? candidate
    : join(DIST_DIR, 'index.html');

  const ext = extname(filePath);
  const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': ext === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600',
  });
  createReadStream(filePath).pipe(res);
}

await waitForBackend();

server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${FRONT_PORT}`);
  if (isMcpRoute(url.pathname) || url.pathname.startsWith('/api/') || url.pathname === '/health') {
    proxyToBackend(req, res, url.pathname);
    return;
  }
  serveStatic(req, res, url.pathname);
});

server.listen(FRONT_PORT, '127.0.0.1', () => {
  console.log(`E2E test server ready on http://127.0.0.1:${FRONT_PORT} (db: ${TEMP_DB})`);
});
