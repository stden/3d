import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initDatabase } from '../../server/db.js';
import {
  extractBearerToken,
  getClientIp,
  handleOAuthRoute,
  isAuthorizedBearer,
  randomToken,
  readBodyText,
  safeEqual,
  sendJson,
  sendUnauthorizedMcp,
  sha256Base64Url,
  sha256Hex,
  type OAuthConfig,
} from '../../server/oauth.js';
import { createMockReqRes } from './helpers/httpMock.js';

const tempDirs: string[] = [];
const MASTER_TOKEN = 'M'.repeat(40);
const CFG: OAuthConfig = {
  publicUrl: 'https://3d.hara.center',
  masterToken: MASTER_TOKEN,
};

function createDb(): DatabaseSync {
  const dir = mkdtempSync(join(tmpdir(), 'crystal3d-oauth-unit-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'world.sqlite'));
}

async function runOAuth(
  db: DatabaseSync,
  opts: {
    method?: string;
    path: string;
    headers?: Record<string, string | undefined>;
    remoteAddress?: string;
    body?: string;
  },
  mod: { handleOAuthRoute: typeof handleOAuthRoute } = { handleOAuthRoute },
) {
  const { req, res } = createMockReqRes({
    method: opts.method,
    url: opts.path,
    headers: opts.headers,
    remoteAddress: opts.remoteAddress ?? '10.0.0.1',
    body: opts.body,
  });
  const url = new URL(opts.path, CFG.publicUrl);
  const handled = await mod.handleOAuthRoute(req, res, url, db, CFG);
  return { handled, res };
}

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/oauth.ts helpers', () => {
  it('computes SHA-256 hashes, constant-time equality, and random tokens', () => {
    expect(sha256Hex('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Base64Url('abc')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(safeEqual('secret', 'secret')).toBe(true);
    expect(safeEqual('secret', 'different-length')).toBe(false);
    expect(randomToken().length).toBeGreaterThan(30);
    expect(randomToken(8).length).toBeGreaterThan(8);
  });

  it('extracts client IP from x-real-ip, x-forwarded-for, socket, or fallback', () => {
    expect(getClientIp(createMockReqRes({ headers: { 'x-real-ip': ' 1.2.3.4 ' } }).req)).toBe('1.2.3.4');
    expect(
      getClientIp(
        createMockReqRes({
          headers: { 'x-real-ip': '   ', 'x-forwarded-for': '5.6.7.8, 9.9.9.9' },
        }).req,
      ),
    ).toBe('9.9.9.9');
    expect(
      getClientIp(
        createMockReqRes({
          headers: { 'x-forwarded-for': ' , ' },
          remoteAddress: '127.0.0.9',
        }).req,
      ),
    ).toBe('127.0.0.9');
    expect(getClientIp(createMockReqRes({}).req)).toBe('unknown');
  });

  it('readBodyText handles chunks, size limits with settled guard, and stream errors', async () => {
    const okCtx = createMockReqRes();
    const okPromise = readBodyText(okCtx.req, 100);
    okCtx.rawReq.emit('data', Buffer.from('hello '));
    okCtx.rawReq.emit('data', Buffer.from('world'));
    okCtx.rawReq.emit('end');
    await expect(okPromise).resolves.toBe('hello world');

    const bigCtx = createMockReqRes();
    const bigPromise = readBodyText(bigCtx.req, 4);
    bigCtx.rawReq.emit('data', Buffer.from('12345'));
    // Subsequent events after settled must be no-ops
    bigCtx.rawReq.emit('data', Buffer.from('67890'));
    bigCtx.rawReq.emit('end');
    bigCtx.rawReq.emit('error', new Error('late'));
    await expect(bigPromise).rejects.toThrow('PAYLOAD_TOO_LARGE');
    expect(bigCtx.rawReq.destroyed).toBe(true);

    const errCtx = createMockReqRes();
    const errPromise = readBodyText(errCtx.req, 100);
    errCtx.rawReq.emit('error', new Error('stream failed'));
    errCtx.rawReq.emit('error', new Error('second error'));
    await expect(errPromise).rejects.toThrow('stream failed');
  });

  it('validates Bearer tokens and sends WWW-Authenticate challenge', () => {
    const db = createDb();
    expect(extractBearerToken(createMockReqRes({}).req)).toBeNull();
    expect(
      extractBearerToken(createMockReqRes({ headers: { authorization: 'Basic xyz' } }).req),
    ).toBeNull();
    expect(
      extractBearerToken(
        createMockReqRes({ headers: { authorization: 'Bearer  tok123  ' } }).req,
      ),
    ).toBe('tok123');

    expect(isAuthorizedBearer(createMockReqRes({}).req, db, MASTER_TOKEN)).toBe(false);
    expect(
      isAuthorizedBearer(
        createMockReqRes({ headers: { authorization: `Bearer ${MASTER_TOKEN}` } }).req,
        db,
        MASTER_TOKEN,
      ),
    ).toBe(true);

    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).run(sha256Hex('valid-access'), 'access', 'c1', 'mcp', now + 600);
    db.prepare(
      'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).run(sha256Hex('expired-access'), 'access', 'c1', 'mcp', now - 10);

    expect(
      isAuthorizedBearer(
        createMockReqRes({ headers: { authorization: 'Bearer valid-access' } }).req,
        db,
        MASTER_TOKEN,
      ),
    ).toBe(true);
    expect(
      isAuthorizedBearer(
        createMockReqRes({ headers: { authorization: 'Bearer expired-access' } }).req,
        db,
        MASTER_TOKEN,
      ),
    ).toBe(false);

    const { res } = createMockReqRes();
    sendUnauthorizedMcp(res, CFG.publicUrl);
    expect(res.statusCode).toBe(401);
    expect(res.getHeader('WWW-Authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');

    const { res: res2 } = createMockReqRes();
    sendJson(res2, 200, { ok: true }, { 'X-Custom': 'yes' });
    expect(res2.getHeader('X-Custom')).toBe('yes');
    db.close();
  });
});

describe('server/oauth.ts routes', () => {
  it('handles discovery metadata, OIDC fallback, CORS preflight, unmatched paths, and method fallback', async () => {
    const db = createDb();

    const miss = await runOAuth(db, { path: '/unknown' }); // omitted method -> GET
    expect(miss.handled).toBe(false);

    for (const preflightPath of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/openid-configuration',
      '/register',
      '/token',
      '/revoke',
    ]) {
      const opt = await runOAuth(db, { method: 'OPTIONS', path: preflightPath });
      expect(opt.handled).toBe(true);
      expect(opt.res.statusCode).toBe(204);
      expect(opt.res.getHeader('access-control-allow-origin')).toBe('*');
    }

    const pr1 = await runOAuth(db, {
      method: 'GET',
      path: '/.well-known/oauth-protected-resource',
    });
    expect(pr1.handled).toBe(true);
    expect(pr1.res.json<{ resource: string }>().resource).toBe('https://3d.hara.center/mcp');
    expect(pr1.res.getHeader('access-control-allow-origin')).toBe('*');

    const pr2 = await runOAuth(db, {
      method: 'GET',
      path: '/.well-known/oauth-protected-resource/mcp',
    });
    expect(pr2.res.statusCode).toBe(200);

    for (const asmPath of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-authorization-server/mcp',
      '/.well-known/openid-configuration',
      '/.well-known/openid-configuration/mcp',
    ]) {
      const authMeta = await runOAuth(db, {
        method: 'GET',
        path: asmPath,
      });
      expect(authMeta.res.statusCode).toBe(200);
      expect(authMeta.res.json<{ issuer: string }>().issuer).toBe('https://3d.hara.center');
    }

    // Native desktop schemes (Claude, Cursor, VS Code, Windsurf) accepted; non-allowlisted rejected
    const nativeReg = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.98',
      body: JSON.stringify({
        client_name: 'Desktop Clients',
        redirect_uris: [
          'claude://oauth/callback',
          'cursor://anysphere.cursor-retrieval/oauth/callback',
          'vscode://ms.vscode/auth',
          'vscode-insiders://ms.vscode/auth',
          'windsurf://auth/callback',
        ],
      }),
    });
    expect(nativeReg.res.statusCode).toBe(201);

    db.close();
  });

  it('covers /register validation, auth methods, client pruning at MAX_DCR_CLIENTS, and limits', async () => {
    const db = createDb();

    // 413 oversized payload
    const tooBig = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.1',
      body: 'x'.repeat(32 * 1024 + 5),
    });
    expect(tooBig.res.statusCode).toBe(413);

    // 400 bad JSON & empty JSON
    const badJson = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.2',
      body: '{oops',
    });
    expect(badJson.res.statusCode).toBe(400);

    const emptyJson = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.3',
      body: '',
    });
    expect(emptyJson.res.statusCode).toBe(400);

    // Invalid redirect_uris variants
    for (const uris of [
      'not-an-array',
      ['https://ok.example/cb#frag'],
      ['ftp://bad.example/cb'],
      ['not a url'],
      ['http://remote.example/cb'],
      [`https://example.com/${'a'.repeat(520)}`],
    ]) {
      const r = await runOAuth(db, {
        method: 'POST',
        path: '/register',
        remoteAddress: '10.1.0.4',
        body: JSON.stringify({ redirect_uris: uris }),
      });
      expect(r.res.statusCode).toBe(400);
    }

    // Seed 200 clients so next register triggers oldest-20 pruning
    const insertOld = db.prepare(
      `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at)
       VALUES (?, NULL, ?, ?, 'none', ?)`,
    );
    for (let i = 0; i < 200; i++) {
      insertOld.run(`old_${i}`, 'Old', JSON.stringify(['https://example.com/cb']), i + 1);
    }

    // Valid public & confidential registrations with valid redirects + auth method/name fallbacks
    const pubReg = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.5',
      body: JSON.stringify({
        client_name: '   ',
        redirect_uris: ['http://localhost/cb', 'http://127.0.0.1/cb', 'http://[::1]/cb'],
        token_endpoint_auth_method: 'unsupported_method',
      }),
    });
    expect(pubReg.res.statusCode).toBe(201);
    expect(pubReg.res.json<{ client_name: string; client_secret?: string }>().client_name).toBe(
      'MCP Client',
    );
    expect(pubReg.res.json<{ client_secret?: string }>().client_secret).toBeUndefined();

    const privReg = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.6',
      body: JSON.stringify({
        client_name: 123, // non-string -> default
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
    });
    expect(privReg.res.statusCode).toBe(201);
    const privData = privReg.res.json<{ client_secret?: string }>();
    expect(privData.client_secret).toBeTruthy();

    // When all >= MAX_DCR_CLIENTS have active tokens, pruning deletes 0 -> 429 too_many_clients
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const allClients = db.prepare('SELECT client_id FROM oauth_clients').all() as Array<{ client_id: string }>;
    const insTok = db.prepare(
      'INSERT INTO oauth_tokens (token_hash, kind, client_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)',
    );
    const insMissing = db.prepare(
      'INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at) VALUES (?, NULL, ?, ?, ?, ?)',
    );
    for (let i = allClients.length; i < 200; i++) {
      const cid = `active_${i}`;
      insMissing.run(cid, 'Active', JSON.stringify(['https://example.com/cb']), 'none', 1000 + i);
      insTok.run(sha256Hex(`tok_${cid}`), 'access', cid, 'mcp', futureExp);
    }
    for (const c of allClients) {
      insTok.run(sha256Hex(`tok_${c.client_id}`), 'access', c.client_id, 'mcp', futureExp);
    }
    const cappedReg = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.7',
      body: JSON.stringify({ redirect_uris: ['https://example.com/cb'] }),
    });
    expect(cappedReg.res.statusCode).toBe(429);
    expect(cappedReg.res.json<{ error: string }>().error).toBe('too_many_clients');

    // /register rate limit (>20 requests from same IP)
    for (let i = 0; i < 20; i++) {
      await runOAuth(db, {
        method: 'POST',
        path: '/register',
        remoteAddress: '10.1.0.99',
        body: '{}',
      });
    }
    const rateLimited = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.1.0.99',
      body: '{}',
    });
    expect(rateLimited.res.statusCode).toBe(429);

    db.close();
  });

  it('covers GET/POST /authorize, PKCE, token exchange, refresh, revoke, and error paths', async () => {
    const db = createDb();
    const challenge = sha256Base64Url('verifier-123');
    const redirectUri = 'https://chat.example.com/cb';

    // Register public client & confidential client
    const pubRes = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.2.0.1',
      body: JSON.stringify({
        client_name: 'Client <One> & "Two" \'Three\'',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
      }),
    });
    const pubId = pubRes.res.json<{ client_id: string }>().client_id;

    const privRes = await runOAuth(db, {
      method: 'POST',
      path: '/register',
      remoteAddress: '10.2.0.2',
      body: JSON.stringify({
        client_name: 'ConfClient',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
    });
    const privData = privRes.res.json<{ client_id: string; client_secret: string }>();

    // GET /authorize parameter validation failures + missing search params
    for (const q of [
      '',
      `?response_type=token&client_id=${pubId}`,
      `?response_type=code`,
      `?response_type=code&client_id=${pubId}&redirect_uri=ftp://bad`,
      `?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=plain&code_challenge=${challenge}`,
      `?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}&resource=not-a-url`,
      `?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}&resource=${encodeURIComponent('https://evil.example/mcp')}`,
      `?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}&resource=${encodeURIComponent('https://3d.hara.center/other')}`,
      `?response_type=code&client_id=unknown&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}`,
      `?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent('https://other.example/cb')}&code_challenge_method=S256&code_challenge=${challenge}`,
    ]) {
      const res = await runOAuth(db, {
        method: 'GET',
        path: `/authorize${q}`,
        remoteAddress: '10.2.0.3',
      });
      expect(res.res.statusCode).toBe(400);
    }

    // Broken redirect_uris_json in DB -> treated as []
    db.prepare(
      `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at)
       VALUES ('broken-json-client', NULL, 'Broken', '{bad', 'none', 1)`,
    ).run();
    const brokenClientRes = await runOAuth(db, {
      method: 'GET',
      path: `/authorize?response_type=code&client_id=broken-json-client&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}`,
      remoteAddress: '10.2.0.3',
    });
    expect(brokenClientRes.res.statusCode).toBe(400);

    // Valid GET /authorize with empty scope (defaults to 'mcp'), RFC 8707 resource, & HTML escaping
    for (const resParam of ['https://3d.hara.center/', 'https://3d.hara.center/mcp', 'https://3d.hara.center/mcp/sse']) {
      const okResGet = await runOAuth(db, {
        method: 'GET',
        path: `/authorize?response_type=code&client_id=${pubId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}&scope=&state=st1&resource=${encodeURIComponent(resParam)}`,
        remoteAddress: '10.2.0.4',
      });
      expect(okResGet.res.statusCode).toBe(200);
      expect(okResGet.res.body).toContain('&lt;One&gt; &amp; &quot;Two&quot; &#39;Three&#39;');
    }

    // GET /authorize rate limit (>60)
    for (let i = 0; i < 60; i++) {
      await runOAuth(db, { method: 'GET', path: '/authorize', remoteAddress: '10.2.0.99' });
    }
    const authGet429 = await runOAuth(db, {
      method: 'GET',
      path: '/authorize',
      remoteAddress: '10.2.0.99',
    });
    expect(authGet429.res.statusCode).toBe(429);

    // POST /authorize 413 & invalid params & wrong token
    const postAuthBig = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.5',
      body: 'x'.repeat(32 * 1024 + 5),
    });
    expect(postAuthBig.res.statusCode).toBe(413);

    const postAuthBadParams = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.5',
      body: new URLSearchParams({}).toString(),
    });
    expect(postAuthBadParams.res.statusCode).toBe(400);

    const postAuthMissingTok = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.5',
      body: new URLSearchParams({
        response_type: 'code',
        client_id: pubId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }).toString(),
    });
    expect(postAuthMissingTok.res.statusCode).toBe(401);

    const postAuthWrongTok = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.5',
      body: new URLSearchParams({
        response_type: 'code',
        client_id: pubId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        token: 'wrong-token',
      }).toString(),
    });
    expect(postAuthWrongTok.res.statusCode).toBe(401);
    expect(postAuthWrongTok.res.body).toContain('Неверный ключ доступа');

    // Valid POST /authorize WITH state
    const postAuthOkState = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.6',
      body: new URLSearchParams({
        response_type: 'code',
        client_id: pubId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 's1',
        scope: 'mcp',
        token: MASTER_TOKEN,
      }).toString(),
    });
    expect(postAuthOkState.res.statusCode).toBe(302);
    const loc1 = new URL(postAuthOkState.res.getHeader('Location')!);
    expect(loc1.searchParams.get('state')).toBe('s1');
    const code1 = loc1.searchParams.get('code')!;

    // Valid POST /authorize WITHOUT state (for confidential client)
    const postAuthNoState = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.7',
      body: new URLSearchParams({
        response_type: 'code',
        client_id: privData.client_id,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        token: MASTER_TOKEN,
      }).toString(),
    });
    expect(postAuthNoState.res.statusCode).toBe(302);
    const code2 = new URL(postAuthNoState.res.getHeader('Location')!).searchParams.get('code')!;

    // POST /authorize rate limit (>30)
    for (let i = 0; i < 30; i++) {
      await runOAuth(db, { method: 'POST', path: '/authorize', remoteAddress: '10.2.0.98', body: '' });
    }
    const postAuth429 = await runOAuth(db, {
      method: 'POST',
      path: '/authorize',
      remoteAddress: '10.2.0.98',
      body: '',
    });
    expect(postAuth429.res.statusCode).toBe(429);

    // POST /token edge cases & error branches
    const tokBig = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: 'x'.repeat(32 * 1024 + 5),
    });
    expect(tokBig.res.statusCode).toBe(413);

    const tokBadJson = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    expect(tokBadJson.res.statusCode).toBe(400);

    // JSON body empty '' + ignored nested field + numbers/booleans -> missing client_id 400
    const tokEmptyJson = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      headers: { 'content-type': 'application/json' },
      body: '',
    });
    expect(tokEmptyJson.res.statusCode).toBe(400);

    const tokTypedJson = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ num: 1, nested: { a: 1 } }),
    });
    expect(tokTypedJson.res.statusCode).toBe(400);

    // Invalid Basic headers (non-Basic, missing ':', bad URI encoding)
    for (const authHdr of [
      'Bearer xyz',
      `Basic ${Buffer.from('no-colon').toString('base64')}`,
      `Basic ${Buffer.from('%E0%A4%A:secret').toString('base64')}`,
    ]) {
      const r = await runOAuth(db, {
        method: 'POST',
        path: '/token',
        remoteAddress: '10.2.0.8',
        headers: { authorization: authHdr },
        body: 'grant_type=authorization_code',
      });
      expect(r.res.statusCode).toBe(400);
    }

    // RFC 8707 invalid resource on /token -> 400 invalid_target
    const tokBadResource = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'authorization_code',
        resource: 'https://evil.example/mcp',
      }).toString(),
    });
    expect(tokBadResource.res.statusCode).toBe(400);
    expect(tokBadResource.res.json<{ error: string }>().error).toBe('invalid_target');

    // Unknown client -> 401
    const tokUnknownClient = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({ client_id: 'nope' }).toString(),
    });
    expect(tokUnknownClient.res.statusCode).toBe(401);

    // Confidential client wrong secret -> 401
    const tokWrongSecret = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({
        client_id: privData.client_id,
        client_secret: 'wrong',
      }).toString(),
    });
    expect(tokWrongSecret.res.statusCode).toBe(401);

    // authorization_code: missing fields -> 400
    const tokMissingFields = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'authorization_code',
      }).toString(),
    });
    expect(tokMissingFields.res.statusCode).toBe(400);

    // authorization_code: unknown/wrong-redirect/wrong-pkce -> 400
    const tokUnknownCode = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'authorization_code',
        code: 'missing-code',
        redirect_uri: redirectUri,
        code_verifier: 'verifier-123',
      }).toString(),
    });
    expect(tokUnknownCode.res.statusCode).toBe(400);

    // Insert temporary code to test wrong PKCE verifier
    const pkceTestCode = 'pkce-bad-code';
    db.prepare(
      'INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      sha256Hex(pkceTestCode),
      pubId,
      redirectUri,
      challenge,
      'mcp',
      Math.floor(Date.now() / 1000) + 120,
    );
    const tokWrongPkce = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'authorization_code',
        code: pkceTestCode,
        redirect_uri: redirectUri,
        code_verifier: 'wrong-verifier',
      }).toString(),
    });
    expect(tokWrongPkce.res.statusCode).toBe(400);

    // Valid authorization_code exchange via form (public client) & via Basic Auth (confidential client)
    const tokOk1 = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.8',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'authorization_code',
        code: code1,
        redirect_uri: redirectUri,
        code_verifier: 'verifier-123',
      }).toString(),
    });
    expect(tokOk1.res.statusCode).toBe(200);
    const tokPayload1 = tokOk1.res.json<{ access_token: string; refresh_token: string }>();

    const basicCreds = Buffer.from(
      `${encodeURIComponent(privData.client_id)}:${encodeURIComponent(privData.client_secret)}`,
    ).toString('base64');
    const tokOk2 = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      headers: {
        authorization: `Basic ${basicCreds}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: code2,
        redirect_uri: redirectUri,
        code_verifier: 'verifier-123',
      }),
    });
    expect(tokOk2.res.statusCode).toBe(200);

    // refresh_token error & success branches
    const refMissing = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      body: new URLSearchParams({ client_id: pubId, grant_type: 'refresh_token' }).toString(),
    });
    expect(refMissing.res.statusCode).toBe(400);

    const refBad = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'refresh_token',
        refresh_token: 'nonexistent',
      }).toString(),
    });
    expect(refBad.res.statusCode).toBe(400);

    const refOk = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'refresh_token',
        refresh_token: tokPayload1.refresh_token,
      }).toString(),
    });
    expect(refOk.res.statusCode).toBe(200);
    const refreshed = refOk.res.json<{ access_token: string; refresh_token: string }>();

    // Unsupported & missing grant_type -> 400
    const badGrant = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      body: new URLSearchParams({
        client_id: pubId,
        grant_type: 'client_credentials',
      }).toString(),
    });
    expect(badGrant.res.statusCode).toBe(400);

    const emptyGrant = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.9',
      body: new URLSearchParams({ client_id: pubId }).toString(),
    });
    expect(emptyGrant.res.statusCode).toBe(400);

    // /token rate limit (>60)
    for (let i = 0; i < 60; i++) {
      await runOAuth(db, { method: 'POST', path: '/token', remoteAddress: '10.2.0.97', body: '' });
    }
    const tok429 = await runOAuth(db, {
      method: 'POST',
      path: '/token',
      remoteAddress: '10.2.0.97',
      body: '',
    });
    expect(tok429.res.statusCode).toBe(429);

    // POST /revoke: 413, invalid json fallback, without token, with token
    const revBig = await runOAuth(db, {
      method: 'POST',
      path: '/revoke',
      body: 'x'.repeat(32 * 1024 + 5),
    });
    expect(revBig.res.statusCode).toBe(413);

    const revBadJson = await runOAuth(db, {
      method: 'POST',
      path: '/revoke',
      headers: { 'content-type': 'application/json' },
      body: '{invalid',
    });
    expect(revBadJson.res.statusCode).toBe(200);

    const revOk = await runOAuth(db, {
      method: 'POST',
      path: '/revoke',
      body: new URLSearchParams({ token: refreshed.access_token }).toString(),
    });
    expect(revOk.res.statusCode).toBe(200);
    expect(revOk.res.json<{ revoked: boolean }>().revoked).toBe(true);

    db.close();
  });

  it('prunes expired rateBuckets at MAX_RATE_KEYS (4096) and rejects overflow when all active', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    vi.resetModules();
    const oauthFresh = await import('../../server/oauth.js');
    const db = createDb();

    // Fill 4095 expired entries at t=0
    for (let i = 0; i < 4095; i++) {
      const ip = `192.0.${Math.floor(i / 256)}.${i % 256}`;
      await runOAuth(
        db,
        { method: 'GET', path: '/authorize', remoteAddress: ip },
        oauthFresh,
      );
    }

    // Advance 30s and add 1 active IP -> total 4096 entries (4095 old, 1 recent)
    vi.advanceTimersByTime(30_000);
    await runOAuth(
      db,
      { method: 'GET', path: '/authorize', remoteAddress: '198.51.100.1' },
      oauthFresh,
    );

    // Advance another 31s -> first 4095 expired, 198.51.100.1 kept -> size becomes 2!
    vi.advanceTimersByTime(31_000);
    const afterPrune = await runOAuth(
      db,
      { method: 'GET', path: '/authorize', remoteAddress: '198.51.100.2' },
      oauthFresh,
    );
    expect(afterPrune.res.statusCode).toBe(400); // not 429

    // Now fill all remaining slots up to 4096 within the current window so prune leaves size === 4096 -> 429
    for (let i = 0; i < 4094; i++) {
      const ip = `203.0.${Math.floor(i / 256)}.${i % 256}`;
      await runOAuth(
        db,
        { method: 'GET', path: '/authorize', remoteAddress: ip },
        oauthFresh,
      );
    }
    const fullTableRes = await runOAuth(
      db,
      { method: 'GET', path: '/authorize', remoteAddress: '203.1.0.1' },
      oauthFresh,
    );
    expect(fullTableRes.res.statusCode).toBe(429);

    db.close();
  });
});
