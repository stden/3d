import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';

const CODE_TTL_SECS = 300;
const ACCESS_TTL_SECS = 3600;
const REFRESH_TTL_SECS = 30 * 86_400;
const MAX_REDIRECT_URIS = 10;
const MAX_CLIENT_NAME_CHARS = 100;
const MAX_DCR_CLIENTS = 200;
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_KEYS = 4096;

const rateBuckets = new Map<string, number[]>();

export interface OAuthConfig {
  publicUrl: string;
  masterToken: string;
}

export const MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version',
};

const ALLOWED_NATIVE_SCHEMES = new Set([
  'claude:',
  'cursor:',
  'vscode:',
  'vscode-insiders:',
  'windsurf:',
]);

const PROTECTED_RESOURCE_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
]);

const AUTH_SERVER_METADATA_PATHS = new Set([
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp',
  '/.well-known/openid-configuration',
  '/.well-known/openid-configuration/mcp',
]);

const CORS_PREFLIGHT_PATHS = new Set([
  ...PROTECTED_RESOURCE_PATHS,
  ...AUTH_SERVER_METADATA_PATHS,
  '/register',
  '/token',
  '/revoke',
]);

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getClientIp(req: IncomingMessage): string {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function checkRate(bucket: string, ip: string, limit: number): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const key = `${bucket}:${ip}`;
  if (rateBuckets.size >= MAX_RATE_KEYS && !rateBuckets.has(key)) {
    for (const [k, times] of rateBuckets.entries()) {
      const kept = times.filter((t) => t >= cutoff);
      if (kept.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, kept);
    }
    if (rateBuckets.size >= MAX_RATE_KEYS) return false;
  }
  const list = (rateBuckets.get(key) ?? []).filter((t) => t >= cutoff);
  if (list.length >= limit) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

export async function readBodyText(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

export function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...MCP_CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  });
  res.end(html);
}

function oauthError(
  res: ServerResponse,
  status: number,
  error: string,
  errorDescription: string,
): void {
  sendJson(res, status, { error, error_description: errorDescription });
}

function isAllowedRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 512) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.hash) return false;
  if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
  if (parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  }
  return ALLOWED_NATIVE_SCHEMES.has(parsed.protocol);
}

function isAllowedResource(raw: string, publicUrl: string): boolean {
  if (!raw) return true;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const pubOrigin = new URL(publicUrl).origin;
  return (
    parsed.origin === pubOrigin &&
    (parsed.pathname === '/' || parsed.pathname === '/mcp' || parsed.pathname.startsWith('/mcp/'))
  );
}

function parseFormOrJson(raw: string, contentType: string): Record<string, string> {
  if (contentType.includes('application/json')) {
    const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    }
    return out;
  }
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function extractBasicClient(req: IncomingMessage): { clientId: string; clientSecret: string } | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.toLowerCase().startsWith('basic ')) return null;
  const encoded = auth.slice(6).trim();
  try {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    if (idx === -1) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, idx)),
      clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : null;
}

export function isAuthorizedBearer(
  req: IncomingMessage,
  db: DatabaseSync,
  masterToken: string,
): boolean {
  const token = extractBearerToken(req);
  if (!token) return false;
  if (safeEqual(token, masterToken)) return true;

  const hash = sha256Hex(token);
  const now = nowSec();
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM oauth_tokens WHERE token_hash = ? AND kind = 'access' AND expires_at > ?",
    )
    .get(hash, now) as { ok?: number } | undefined;
  return Boolean(row?.ok);
}

export function sendUnauthorizedMcp(res: ServerResponse, publicUrl: string): void {
  sendJson(
    res,
    401,
    { error: 'unauthorized', error_description: 'Требуется Bearer-токен или авторизация OAuth' },
    {
      'WWW-Authenticate': `Bearer resource_metadata="${publicUrl}/.well-known/oauth-protected-resource/mcp", scope="mcp"`,
    },
  );
}

interface AuthorizeParams {
  response_type: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  state: string;
  scope: string;
  resource: string;
}

interface VerifiedClient {
  client_id: string;
  client_name: string;
  scope: string;
}

function verifyAuthorizeParams(
  db: DatabaseSync,
  params: AuthorizeParams,
  publicUrl: string,
): { ok: true; client: VerifiedClient } | { ok: false; status: number; code: string; message: string } {
  if (params.response_type !== 'code') {
    return { ok: false, status: 400, code: 'unsupported_response_type', message: 'Поддерживается только response_type=code' };
  }
  if (!params.client_id) {
    return { ok: false, status: 400, code: 'invalid_request', message: 'Отсутствует client_id' };
  }
  if (!params.redirect_uri || !isAllowedRedirectUri(params.redirect_uri)) {
    return { ok: false, status: 400, code: 'invalid_request', message: 'Недопустимый redirect_uri' };
  }
  if (params.code_challenge_method !== 'S256' || !params.code_challenge || params.code_challenge.length < 43) {
    return { ok: false, status: 400, code: 'invalid_request', message: 'Требуется PKCE code_challenge_method=S256' };
  }
  if (!isAllowedResource(params.resource, publicUrl)) {
    return { ok: false, status: 400, code: 'invalid_target', message: 'Недопустимый параметр resource' };
  }

  const row = db
    .prepare('SELECT client_id, client_name, redirect_uris_json FROM oauth_clients WHERE client_id = ?')
    .get(params.client_id) as
    | { client_id: string; client_name: string; redirect_uris_json: string }
    | undefined;
  if (!row) {
    return { ok: false, status: 400, code: 'invalid_client', message: 'Неизвестный client_id' };
  }

  let uris: string[];
  try {
    uris = JSON.parse(row.redirect_uris_json) as string[];
  } catch {
    uris = [];
  }
  if (!uris.includes(params.redirect_uri)) {
    return { ok: false, status: 400, code: 'invalid_request', message: 'redirect_uri не зарегистрирован для этого клиента' };
  }

  const scope = params.scope.trim() || 'mcp';
  return {
    ok: true,
    client: {
      client_id: row.client_id,
      client_name: row.client_name,
      scope,
    },
  };
}

function renderConsentHtml(
  params: AuthorizeParams,
  client: VerifiedClient,
  errorMessage: string | null,
): string {
  const errHtml = errorMessage
    ? `<div class="err" role="alert">${escapeHtml(errorMessage)}</div>`
    : '';
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Авторизация MCP — Кристалл Жизни / 3d.hara.center</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 20% 20%, #102a38 0%, #090b16 65%);
      color: #edf4ff;
    }
    .card {
      width: 100%;
      max-width: 440px;
      padding: 28px;
      border-radius: 18px;
      background: rgba(14, 19, 34, 0.92);
      border: 1px solid rgba(70, 240, 200, 0.28);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #46f0c8;
      background: rgba(70, 240, 200, 0.12);
      border: 1px solid rgba(70, 240, 200, 0.3);
    }
    h1 { margin: 14px 0 8px; font-size: 22px; line-height: 1.25; }
    p { margin: 0 0 16px; color: #b7c4dc; font-size: 14px; line-height: 1.5; }
    .client-box {
      padding: 12px 14px;
      margin-bottom: 18px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.09);
      font-size: 13px;
    }
    .client-box strong { color: #ffffff; }
    label { display: block; margin-bottom: 8px; font-size: 13px; color: #d6e2f5; }
    input[type="password"] {
      width: 100%;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(7, 10, 18, 0.9);
      color: #ffffff;
      font-size: 15px;
      margin-bottom: 16px;
    }
    input[type="password"]:focus {
      outline: none;
      border-color: #46f0c8;
      box-shadow: 0 0 0 3px rgba(70, 240, 200, 0.18);
    }
    button {
      width: 100%;
      padding: 12px 16px;
      border: 0;
      border-radius: 10px;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      color: #061417;
      background: linear-gradient(135deg, #46f0c8, #57b8ff);
    }
    button:hover { filter: brightness(1.06); }
    .err {
      padding: 10px 12px;
      border-radius: 10px;
      margin-bottom: 14px;
      background: rgba(255, 92, 92, 0.15);
      border: 1px solid rgba(255, 92, 92, 0.45);
      color: #ffb4b4;
      font-size: 13px;
    }
    .hint { margin-top: 14px; font-size: 12px; color: #8b9bb7; text-align: center; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">3d.hara.center • MCP OAuth 2.1</span>
    <h1>Подключить «Кристалл Жизни» к ИИ-клиенту</h1>
    <p>ChatGPT, Claude, Grok или другой MCP-клиент запрашивает доступ к чтению и редактированию мира игры (название, биомы, персонажи, легенды, Орден Теней).</p>
    <div class="client-box">
      <div>Клиент: <strong>${escapeHtml(client.client_name)}</strong></div>
      <div>Права: <code>${escapeHtml(client.scope)}</code></div>
    </div>
    ${errHtml}
    <form method="POST" action="/authorize">
      <input type="hidden" name="response_type" value="${escapeHtml(params.response_type)}">
      <input type="hidden" name="client_id" value="${escapeHtml(params.client_id)}">
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirect_uri)}">
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.code_challenge)}">
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.code_challenge_method)}">
      <input type="hidden" name="state" value="${escapeHtml(params.state)}">
      <input type="hidden" name="scope" value="${escapeHtml(client.scope)}">
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}">
      <label for="token">Ключ доступа владельца (MCP_ACCESS_TOKEN)</label>
      <input id="token" name="token" type="password" required autocomplete="current-password" placeholder="Вставьте ключ администратора">
      <button type="submit">Разрешить доступ</button>
    </form>
    <p class="hint">После подтверждения браузер вернётся в ChatGPT, Claude, Grok или ваш MCP-клиент.</p>
  </main>
</body>
</html>`;
}

function pruneExpiredOAuth(db: DatabaseSync): void {
  const now = nowSec();
  db.prepare('DELETE FROM oauth_codes WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM oauth_tokens WHERE expires_at <= ?').run(now);
}

export async function handleOAuthRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: DatabaseSync,
  cfg: OAuthConfig,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  const path = url.pathname;

  if (method === 'OPTIONS' && CORS_PREFLIGHT_PATHS.has(path)) {
    res.writeHead(204, MCP_CORS_HEADERS);
    res.end();
    return true;
  }

  if (method === 'GET' && PROTECTED_RESOURCE_PATHS.has(path)) {
    sendJson(res, 200, {
      resource: `${cfg.publicUrl}/mcp`,
      authorization_servers: [cfg.publicUrl],
      scopes_supported: ['mcp'],
      bearer_methods_supported: ['header'],
      resource_documentation: `${cfg.publicUrl}/`,
    });
    return true;
  }

  if (method === 'GET' && AUTH_SERVER_METADATA_PATHS.has(path)) {
    sendJson(res, 200, {
      issuer: cfg.publicUrl,
      authorization_endpoint: `${cfg.publicUrl}/authorize`,
      token_endpoint: `${cfg.publicUrl}/token`,
      registration_endpoint: `${cfg.publicUrl}/register`,
      revocation_endpoint: `${cfg.publicUrl}/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['mcp'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      service_documentation: `${cfg.publicUrl}/`,
    });
    return true;
  }

  if (method === 'POST' && path === '/register') {
    const ip = getClientIp(req);
    if (!checkRate('register', ip, 20)) {
      oauthError(res, 429, 'rate_limit_exceeded', 'Слишком много запросов регистрации');
      return true;
    }
    let rawBody: string;
    try {
      rawBody = await readBodyText(req, 32 * 1024);
    } catch {
      oauthError(res, 413, 'invalid_request', 'Слишком большое тело запроса');
      return true;
    }

    let body: {
      client_name?: unknown;
      redirect_uris?: unknown;
      token_endpoint_auth_method?: unknown;
    };
    try {
      body = JSON.parse(rawBody || '{}') as typeof body;
    } catch {
      oauthError(res, 400, 'invalid_client_metadata', 'Некорректный JSON');
      return true;
    }

    const redirectUris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === 'string')
      : [];
    if (
      redirectUris.length === 0 ||
      redirectUris.length > MAX_REDIRECT_URIS ||
      !redirectUris.every(isAllowedRedirectUri)
    ) {
      oauthError(res, 400, 'invalid_redirect_uri', 'Нужен хотя бы один корректный redirect_uri');
      return true;
    }

    const authMethod =
      typeof body.token_endpoint_auth_method === 'string' &&
      ['none', 'client_secret_post', 'client_secret_basic'].includes(body.token_endpoint_auth_method)
        ? body.token_endpoint_auth_method
        : 'none';

    const clientNameRaw = typeof body.client_name === 'string' ? body.client_name.trim() : 'MCP Client';
    const clientName = (clientNameRaw || 'MCP Client').slice(0, MAX_CLIENT_NAME_CHARS);

    const clientId = `c3d_${randomToken(18)}`;
    const issuedSecret = authMethod === 'none' ? null : randomToken(32);
    const secretHash = issuedSecret ? sha256Hex(issuedSecret) : null;
    const createdAt = nowSec();

    pruneExpiredOAuth(db);
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM oauth_clients').get() as { cnt: number };
    if (cntRow.cnt >= MAX_DCR_CLIENTS) {
      db.prepare(
        `DELETE FROM oauth_clients WHERE client_id IN (
           SELECT c.client_id FROM oauth_clients c
           WHERE NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.client_id = c.client_id AND t.expires_at > ?)
             AND NOT EXISTS (SELECT 1 FROM oauth_codes k WHERE k.client_id = c.client_id AND k.expires_at > ?)
           ORDER BY c.created_at ASC LIMIT 20
         )`,
      ).run(createdAt, createdAt);
      const afterRow = db.prepare('SELECT COUNT(*) AS cnt FROM oauth_clients').get() as { cnt: number };
      if (afterRow.cnt >= MAX_DCR_CLIENTS) {
        oauthError(res, 429, 'too_many_clients', 'Достигнут лимит зарегистрированных клиентов');
        return true;
      }
    }

    db.prepare(
      `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(clientId, secretHash, clientName, JSON.stringify(redirectUris), authMethod, createdAt);

    const response: Record<string, unknown> = {
      client_id: clientId,
      client_id_issued_at: createdAt,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: authMethod,
    };
    if (issuedSecret) {
      response.client_secret = issuedSecret;
      response.client_secret_expires_at = 0;
    }
    sendJson(res, 201, response);
    return true;
  }

  if (method === 'GET' && path === '/authorize') {
    const ip = getClientIp(req);
    if (!checkRate('authorize_get', ip, 60)) {
      oauthError(res, 429, 'rate_limit_exceeded', 'Слишком много запросов');
      return true;
    }
    const params: AuthorizeParams = {
      response_type: url.searchParams.get('response_type') ?? '',
      client_id: url.searchParams.get('client_id') ?? '',
      redirect_uri: url.searchParams.get('redirect_uri') ?? '',
      code_challenge: url.searchParams.get('code_challenge') ?? '',
      code_challenge_method: url.searchParams.get('code_challenge_method') ?? '',
      state: url.searchParams.get('state') ?? '',
      scope: url.searchParams.get('scope') ?? 'mcp',
      resource: url.searchParams.get('resource') ?? '',
    };
    const verified = verifyAuthorizeParams(db, params, cfg.publicUrl);
    if (!verified.ok) {
      oauthError(res, verified.status, verified.code, verified.message);
      return true;
    }
    sendHtml(res, 200, renderConsentHtml(params, verified.client, null));
    return true;
  }

  if (method === 'POST' && path === '/authorize') {
    const ip = getClientIp(req);
    if (!checkRate('authorize_post', ip, 30)) {
      oauthError(res, 429, 'rate_limit_exceeded', 'Слишком много попыток авторизации');
      return true;
    }
    let rawBody: string;
    try {
      rawBody = await readBodyText(req, 32 * 1024);
    } catch {
      oauthError(res, 413, 'invalid_request', 'Слишком большое тело запроса');
      return true;
    }
    const form = new URLSearchParams(rawBody);
    const params: AuthorizeParams = {
      response_type: form.get('response_type') ?? '',
      client_id: form.get('client_id') ?? '',
      redirect_uri: form.get('redirect_uri') ?? '',
      code_challenge: form.get('code_challenge') ?? '',
      code_challenge_method: form.get('code_challenge_method') ?? '',
      state: form.get('state') ?? '',
      scope: form.get('scope') ?? 'mcp',
      resource: form.get('resource') ?? '',
    };
    const verified = verifyAuthorizeParams(db, params, cfg.publicUrl);
    if (!verified.ok) {
      oauthError(res, verified.status, verified.code, verified.message);
      return true;
    }

    const suppliedToken = (form.get('token') ?? '').trim();
    if (!suppliedToken || !safeEqual(suppliedToken, cfg.masterToken)) {
      sendHtml(res, 401, renderConsentHtml(params, verified.client, 'Неверный ключ доступа'));
      return true;
    }

    pruneExpiredOAuth(db);
    const code = randomToken(32);
    const codeHash = sha256Hex(code);
    db.prepare(
      `INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      codeHash,
      verified.client.client_id,
      params.redirect_uri,
      params.code_challenge,
      verified.client.scope,
      nowSec() + CODE_TTL_SECS,
    );

    const redirectTarget = new URL(params.redirect_uri);
    redirectTarget.searchParams.set('code', code);
    if (params.state) redirectTarget.searchParams.set('state', params.state);

    res.writeHead(302, {
      Location: redirectTarget.toString(),
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });
    res.end();
    return true;
  }

  if (method === 'POST' && path === '/token') {
    const ip = getClientIp(req);
    if (!checkRate('token', ip, 60)) {
      oauthError(res, 429, 'rate_limit_exceeded', 'Слишком много запросов токена');
      return true;
    }
    let rawBody: string;
    try {
      rawBody = await readBodyText(req, 32 * 1024);
    } catch {
      oauthError(res, 413, 'invalid_request', 'Слишком большое тело запроса');
      return true;
    }

    const contentType = String(req.headers['content-type'] ?? '');
    let fields: Record<string, string>;
    try {
      fields = parseFormOrJson(rawBody, contentType);
    } catch {
      oauthError(res, 400, 'invalid_request', 'Не удалось разобрать тело запроса');
      return true;
    }

    const basic = extractBasicClient(req);
    const clientId = fields.client_id || basic?.clientId || '';
    const clientSecret = fields.client_secret || basic?.clientSecret || '';
    const grantType = fields.grant_type || '';
    if (!isAllowedResource(fields.resource ?? '', cfg.publicUrl)) {
      oauthError(res, 400, 'invalid_target', 'Недопустимый параметр resource');
      return true;
    }

    if (!clientId) {
      oauthError(res, 400, 'invalid_client', 'Отсутствует client_id');
      return true;
    }

    const clientRow = db
      .prepare('SELECT client_id, client_secret_hash, token_endpoint_auth_method FROM oauth_clients WHERE client_id = ?')
      .get(clientId) as
      | { client_id: string; client_secret_hash: string | null; token_endpoint_auth_method: string }
      | undefined;

    if (!clientRow) {
      oauthError(res, 401, 'invalid_client', 'Неизвестный клиент');
      return true;
    }
    if (clientRow.client_secret_hash) {
      if (!clientSecret || !safeEqual(sha256Hex(clientSecret), clientRow.client_secret_hash)) {
        oauthError(res, 401, 'invalid_client', 'Неверный client_secret');
        return true;
      }
    }

    pruneExpiredOAuth(db);

    if (grantType === 'authorization_code') {
      const code = fields.code || '';
      const redirectUri = fields.redirect_uri || '';
      const codeVerifier = fields.code_verifier || '';
      if (!code || !redirectUri || !codeVerifier) {
        oauthError(res, 400, 'invalid_request', 'Не хватает code, redirect_uri или code_verifier');
        return true;
      }

      const codeHash = sha256Hex(code);
      const codeRow = db
        .prepare('SELECT code_hash, client_id, redirect_uri, code_challenge, scope, expires_at FROM oauth_codes WHERE code_hash = ?')
        .get(codeHash) as
        | {
            code_hash: string;
            client_id: string;
            redirect_uri: string;
            code_challenge: string;
            scope: string;
            expires_at: number;
          }
        | undefined;

      // Single-use code: delete immediately upon lookup.
      db.prepare('DELETE FROM oauth_codes WHERE code_hash = ?').run(codeHash);

      if (
        !codeRow ||
        codeRow.expires_at <= nowSec() ||
        codeRow.client_id !== clientId ||
        codeRow.redirect_uri !== redirectUri
      ) {
        oauthError(res, 400, 'invalid_grant', 'Код авторизации недействителен или истёк');
        return true;
      }

      const expectedChallenge = sha256Base64Url(codeVerifier);
      if (!safeEqual(expectedChallenge, codeRow.code_challenge)) {
        oauthError(res, 400, 'invalid_grant', 'Ошибка проверки PKCE code_verifier');
        return true;
      }

      const accessToken = randomToken(32);
      const refreshToken = randomToken(32);
      const now = nowSec();
      db.prepare(
        'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
      ).run(sha256Hex(accessToken), 'access', clientId, codeRow.scope, now + ACCESS_TTL_SECS);
      db.prepare(
        'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
      ).run(sha256Hex(refreshToken), 'refresh', clientId, codeRow.scope, now + REFRESH_TTL_SECS);

      sendJson(res, 200, {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TTL_SECS,
        refresh_token: refreshToken,
        scope: codeRow.scope,
      });
      return true;
    }

    if (grantType === 'refresh_token') {
      const refreshToken = fields.refresh_token || '';
      if (!refreshToken) {
        oauthError(res, 400, 'invalid_request', 'Отсутствует refresh_token');
        return true;
      }
      const refreshHash = sha256Hex(refreshToken);
      const tokRow = db
        .prepare("SELECT token_hash, client_id, scope, expires_at FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'")
        .get(refreshHash) as
        | { token_hash: string; client_id: string; scope: string; expires_at: number }
        | undefined;

      if (!tokRow || tokRow.expires_at <= nowSec() || tokRow.client_id !== clientId) {
        oauthError(res, 400, 'invalid_grant', 'refresh_token недействителен или истёк');
        return true;
      }

      db.prepare('DELETE FROM oauth_tokens WHERE token_hash = ?').run(refreshHash);

      const nextAccess = randomToken(32);
      const nextRefresh = randomToken(32);
      const now = nowSec();
      db.prepare(
        'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
      ).run(sha256Hex(nextAccess), 'access', clientId, tokRow.scope, now + ACCESS_TTL_SECS);
      db.prepare(
        'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
      ).run(sha256Hex(nextRefresh), 'refresh', clientId, tokRow.scope, now + REFRESH_TTL_SECS);

      sendJson(res, 200, {
        access_token: nextAccess,
        token_type: 'Bearer',
        expires_in: ACCESS_TTL_SECS,
        refresh_token: nextRefresh,
        scope: tokRow.scope,
      });
      return true;
    }

    oauthError(res, 400, 'unsupported_grant_type', 'Поддерживаются authorization_code и refresh_token');
    return true;
  }

  if (method === 'POST' && path === '/revoke') {
    let rawBody: string;
    try {
      rawBody = await readBodyText(req, 32 * 1024);
    } catch {
      oauthError(res, 413, 'invalid_request', 'Слишком большое тело запроса');
      return true;
    }
    const contentType = String(req.headers['content-type'] ?? '');
    let fields: Record<string, string>;
    try {
      fields = parseFormOrJson(rawBody, contentType);
    } catch {
      fields = {};
    }
    if (fields.token) {
      db.prepare('DELETE FROM oauth_tokens WHERE token_hash = ?').run(sha256Hex(fields.token));
    }
    sendJson(res, 200, { revoked: true });
    return true;
  }

  return false;
}
