import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initDatabase } from '../../../server/db.js';
import {
  extractBearerToken,
  getClientIp,
  handleOAuthRoute,
  isAuthorizedBearer,
  readBodyText,
  sendJson,
  sendUnauthorizedMcp,
  sha256Base64Url,
  sha256Hex,
} from '../../../server/oauth.js';
import { createHttpPair, MockIncomingMessage, type MockRequestOptions } from '../helpers/httpMocks.js';

const tempDirs: string[] = [];
const MASTER = 'super-secret-master-token-at-least-32-chars';
const PUBLIC_URL = 'https://3d.hara.center';

function openTestDb() {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-oauth-test-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'oauth.sqlite'));
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/oauth helpers', () => {
  it('computes hashes, extracts client IPs, and handles body reading edge cases', async () => {
    expect(sha256Hex('abc')).toHaveLength(64);
    expect(sha256Base64Url('abc')).not.toContain('=');

    expect(getClientIp(createHttpPair({ headers: { 'x-real-ip': ' 198.51.100.1 ' } }).req)).toBe('198.51.100.1');
    expect(
      getClientIp(createHttpPair({ headers: { 'x-forwarded-for': '203.0.113.1, 198.51.100.9 ' } }).req),
    ).toBe('198.51.100.9');
    expect(
      getClientIp(createHttpPair({ headers: { 'x-forwarded-for': '  ,  ' }, remoteAddress: '127.0.0.1' }).req),
    ).toBe('127.0.0.1');
    expect(getClientIp(createHttpPair().req)).toBe('unknown');

    // readBodyText oversize + late chunk after settled + end after settled
    const bigReq = new MockIncomingMessage();
    const bigPromise = readBodyText(bigReq as unknown as IncomingMessage, 5);
    bigReq.emit('data', Buffer.from('123456'));
    bigReq.emit('data', Buffer.from('78')); // hits `if (settled) return;`
    bigReq.emit('end'); // hits `if (!settled)` false branch on end
    bigReq.emit('error', new Error('late')); // hits `if (!settled)` false branch on error
    await expect(bigPromise).rejects.toThrow('PAYLOAD_TOO_LARGE');

    // readBodyText stream error
    const errReq = new MockIncomingMessage();
    const errPromise = readBodyText(errReq as unknown as IncomingMessage, 100);
    errReq.emit('error', new Error('boom'));
    await expect(errPromise).rejects.toThrow('boom');

    // Bearer parsing & send helpers
    const pair = createHttpPair({ headers: { authorization: 'Bearer   my-tok  ' } });
    expect(extractBearerToken(pair.req)).toBe('my-tok');
    expect(extractBearerToken(createHttpPair().req)).toBeNull();
    expect(extractBearerToken(createHttpPair({ headers: { authorization: 'Basic abc' } }).req)).toBeNull();

    const db = openTestDb();
    expect(isAuthorizedBearer(createHttpPair().req, db, MASTER)).toBe(false);
    expect(isAuthorizedBearer(createHttpPair({ headers: { authorization: `Bearer ${MASTER}` } }).req, db, MASTER)).toBe(
      true,
    );

    const authPair = createHttpPair();
    sendUnauthorizedMcp(authPair.req ? authPair.res : authPair.res, PUBLIC_URL);
    expect(authPair.mockRes.statusCode).toBe(401);
    expect(authPair.mockRes.headers['www-authenticate']).toContain(PUBLIC_URL);

    const jPair = createHttpPair();
    sendJson(jPair.res, 201, { ok: true }, { 'X-Custom': 'yes' });
    expect(jPair.mockRes.statusCode).toBe(201);
    expect(jPair.mockRes.headers['x-custom']).toBe('yes');
    db.close();
  });
});

describe('server/oauth routes', () => {
  it('serves discovery metadata endpoints and returns false for unknown routes', async () => {
    const db = openTestDb();
    const cfg = { publicUrl: PUBLIC_URL, masterToken: MASTER };

    for (const pathname of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
    ]) {
      const { req, res, mockRes } = createHttpPair({ method: 'GET', url: pathname });
      const handled = await handleOAuthRoute(req, res, new URL(pathname, PUBLIC_URL), db, cfg);
      expect(handled).toBe(true);
      expect(mockRes.statusCode).toBe(200);
    }

    // Default method undefined fallback + unmatched path
    const unknownPair = createHttpPair({ url: '/unmatched' });
    expect(await handleOAuthRoute(unknownPair.req, unknownPair.res, new URL('/unmatched', PUBLIC_URL), db, cfg)).toBe(
      false,
    );
    db.close();
  });

  it('validates /register inputs, caps, and rate limiting including bucket eviction', async () => {
    const db = openTestDb();
    const cfg = { publicUrl: PUBLIC_URL, masterToken: MASTER };

    const callRegister = async (
      body: string,
      ip = '198.51.100.20',
      extra: Partial<MockRequestOptions> = {},
    ) => {
      const { req, res, mockRes } = createHttpPair({
        method: 'POST',
        url: '/register',
        body,
        remoteAddress: ip,
        ...extra,
      });
      await handleOAuthRoute(req, res, new URL('/register', PUBLIC_URL), db, cfg);
      return mockRes;
    };

    // Too large
    const bigRes = await callRegister('x'.repeat(33 * 1024), '198.51.100.21');
    expect(bigRes.statusCode).toBe(413);

    // Invalid JSON
    const badJson = await callRegister('{bad', '198.51.100.22');
    expect(badJson.statusCode).toBe(400);

    // Invalid redirect_uri permutations + empty body (`rawBody || '{}'`) fallback:
    expect((await callRegister('', '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister('{}', '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: 'not-arr' }), '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: ['not a url'] }), '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: ['https://app.example/cb#frag'] }), '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: ['http://remote.example/cb'] }), '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: ['ftp://files.example/cb'] }), '198.51.100.23')).statusCode).toBe(400);
    expect((await callRegister(JSON.stringify({ redirect_uris: [''] }), '198.51.100.23')).statusCode).toBe(400);

    // Confidential client with empty client_name fallback + localhost HTTP URI
    const conf = await callRegister(
      JSON.stringify({
        client_name: '   ',
        redirect_uris: ['http://localhost:9000/cb', 'http://127.0.0.1/cb', 'http://[::1]/cb'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
      '198.51.100.24',
    );
    expect(conf.statusCode).toBe(201);
    const confJson = conf.bodyJson<{ client_id: string; client_secret: string }>();
    expect(confJson.client_secret).toBeTruthy();

    // MAX_DCR_CLIENTS cap check (insert 200 rows -> registration prunes 20 oldest and succeeds)
    const stmt = db.prepare(
      'INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at) VALUES (?, NULL, ?, ?, ?, ?)',
    );
    for (let i = 0; i < 200; i++) {
      stmt.run(`cap_${i}`, 'Cap', JSON.stringify(['https://app.example/cb']), 'none', 1);
    }
    const capped = await callRegister(
      JSON.stringify({ redirect_uris: ['https://app.example/cb'] }),
      '198.51.100.25',
    );
    expect(capped.statusCode).toBe(201);
    const remaining = db.prepare('SELECT COUNT(*) AS cnt FROM oauth_clients').get() as { cnt: number };
    expect(remaining.cnt).toBeLessThan(200);

    // Rate limit 20 requests on same IP -> 21st hits 429
    for (let i = 0; i < 20; i++) {
      await callRegister('{}', '198.51.100.26');
    }
    const limited = await callRegister('{}', '198.51.100.26');
    expect(limited.statusCode).toBe(429);

    // Exercise MAX_RATE_KEYS eviction across 4100 unique IPs with time shift past cutoff for some
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);
    for (let i = 0; i < 4105; i++) {
      if (i === 2000) nowSpy.mockReturnValue(1_000_000 + 61_000);
      await callRegister(JSON.stringify({}), `10.${Math.floor(i / 256)}.${i % 256}.1`);
    }
    // Same IP within window at MAX_RATE_KEYS returns 429 when un-evictable (re-test fresh window)
    nowSpy.mockReturnValue(1_000_000 + 61_000);
    for (let i = 0; i < 4100; i++) {
      await callRegister(JSON.stringify({}), `172.16.${Math.floor(i / 256)}.${i % 256}`);
    }
    const saturated = await callRegister(JSON.stringify({}), '172.16.250.250');
    expect(saturated.statusCode).toBe(429);

    db.close();
  });

  it('exercises full PKCE authorization_code, refresh_token, and /revoke lifecycle + all error paths', async () => {
    const db = openTestDb();
    const cfg = { publicUrl: PUBLIC_URL, masterToken: MASTER };

    // Register public & confidential clients
    const regPub = createHttpPair({
      method: 'POST',
      url: '/register',
      body: JSON.stringify({
        client_name: 'Client <One> & "Two" \'Three\'',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      }),
      remoteAddress: '203.0.113.10',
    });
    await handleOAuthRoute(regPub.req, regPub.res, new URL('/register', PUBLIC_URL), db, cfg);
    const pubClient = regPub.mockRes.bodyJson<{ client_id: string }>();

    const regSec = createHttpPair({
      method: 'POST',
      url: '/register',
      body: JSON.stringify({
        client_name: 'Confidential',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
      remoteAddress: '203.0.113.11',
    });
    await handleOAuthRoute(regSec.req, regSec.res, new URL('/register', PUBLIC_URL), db, cfg);
    const secClient = regSec.mockRes.bodyJson<{ client_id: string; client_secret: string }>();

    const verifier = 'v'.repeat(50);
    const challenge = sha256Base64Url(verifier);
    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';

    // GET /authorize error branches
    for (const qs of [
      'response_type=token',
      'response_type=code',
      'response_type=code&client_id=c1&redirect_uri=bad',
      'response_type=code&client_id=c1&redirect_uri=https://chatgpt.com/connector_platform_oauth_redirect&code_challenge=short&code_challenge_method=S256',
      'response_type=code&client_id=missing&redirect_uri=https://chatgpt.com/connector_platform_oauth_redirect&code_challenge=' + challenge + '&code_challenge_method=S256',
      `response_type=code&client_id=${pubClient.client_id}&redirect_uri=https://evil.example/cb&code_challenge=${challenge}&code_challenge_method=S256`,
    ]) {
      const pair = createHttpPair({ method: 'GET', url: `/authorize?${qs}` });
      await handleOAuthRoute(pair.req, pair.res, new URL(`/authorize?${qs}`, PUBLIC_URL), db, cfg);
      expect(pair.mockRes.statusCode).toBe(400);
    }

    // Seed client with broken redirect_uris_json to hit verifyAuthorizeParams catch
    db.prepare('INSERT INTO oauth_clients VALUES (?, NULL, ?, ?, ?, 1)').run(
      'broken_client',
      'Broken',
      'not-json',
      'none',
    );
    const brokenAuth = createHttpPair({
      method: 'GET',
      url: `/authorize?response_type=code&client_id=broken_client&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256`,
    });
    await handleOAuthRoute(
      brokenAuth.req,
      brokenAuth.res,
      new URL(brokenAuth.mockReq.url!, PUBLIC_URL),
      db,
      cfg,
    );
    expect(brokenAuth.mockRes.statusCode).toBe(400);

    // GET /authorize rate limit (> 60)
    for (let i = 0; i < 60; i++) {
      const p = createHttpPair({ method: 'GET', url: '/authorize', remoteAddress: '203.0.113.21' });
      await handleOAuthRoute(p.req, p.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    }
    const authGetLimited = createHttpPair({ method: 'GET', url: '/authorize', remoteAddress: '203.0.113.21' });
    await handleOAuthRoute(authGetLimited.req, authGetLimited.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(authGetLimited.mockRes.statusCode).toBe(429);

    // GET /authorize success (with explicit whitespace scope -> default 'mcp' fallback, plus HTML escaping)
    const getAuth = createHttpPair({
      method: 'GET',
      url: `/authorize?response_type=code&client_id=${pubClient.client_id}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256&state=s1&scope=%20`,
    });
    await handleOAuthRoute(getAuth.req, getAuth.res, new URL(getAuth.mockReq.url!, PUBLIC_URL), db, cfg);
    expect(getAuth.mockRes.statusCode).toBe(200);
    expect(getAuth.mockRes.bodyText()).toContain('&lt;One&gt; &amp; &quot;Two&quot; &#39;Three&#39;');

    // POST /authorize oversized (>32KB) + empty body (`?? ''`) + missing token (`?? ''`) + wrong token + valid approval
    const bigAuth = createHttpPair({ method: 'POST', url: '/authorize', body: 'a'.repeat(33 * 1024), remoteAddress: '203.0.113.12' });
    await handleOAuthRoute(bigAuth.req, bigAuth.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(bigAuth.mockRes.statusCode).toBe(413);

    const emptyAuthPost = createHttpPair({ method: 'POST', url: '/authorize', body: '', remoteAddress: '203.0.113.12' });
    await handleOAuthRoute(emptyAuthPost.req, emptyAuthPost.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(emptyAuthPost.mockRes.statusCode).toBe(400);

    const baseForm = new URLSearchParams({
      response_type: 'code',
      client_id: pubClient.client_id,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st_1',
    });

    const missingTok = createHttpPair({
      method: 'POST',
      url: '/authorize',
      body: baseForm.toString(),
      remoteAddress: '203.0.113.12',
    });
    await handleOAuthRoute(missingTok.req, missingTok.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(missingTok.mockRes.statusCode).toBe(401);

    const wrongTok = createHttpPair({
      method: 'POST',
      url: '/authorize',
      body: new URLSearchParams({ ...Object.fromEntries(baseForm), token: 'wrong' }).toString(),
      remoteAddress: '203.0.113.12',
    });
    await handleOAuthRoute(wrongTok.req, wrongTok.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(wrongTok.mockRes.statusCode).toBe(401);

    // Valid authorize WITH state
    const okAuth = createHttpPair({
      method: 'POST',
      url: '/authorize',
      body: new URLSearchParams({ ...Object.fromEntries(baseForm), token: MASTER }).toString(),
      remoteAddress: '203.0.113.13',
    });
    await handleOAuthRoute(okAuth.req, okAuth.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(okAuth.mockRes.statusCode).toBe(302);
    const issuedUrl = new URL(String(okAuth.mockRes.headers.location));
    const code = issuedUrl.searchParams.get('code')!;
    expect(issuedUrl.searchParams.get('state')).toBe('st_1');

    // Valid authorize WITHOUT state (secClient)
    const noStateForm = new URLSearchParams({
      response_type: 'code',
      client_id: secClient.client_id,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      token: MASTER,
    });
    const okAuthNoState = createHttpPair({
      method: 'POST',
      url: '/authorize',
      body: noStateForm.toString(),
      remoteAddress: '203.0.113.14',
    });
    await handleOAuthRoute(okAuthNoState.req, okAuthNoState.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    const secCode = new URL(String(okAuthNoState.mockRes.headers.location)).searchParams.get('code')!;

    // Rate limit POST /authorize (> 30)
    for (let i = 0; i < 30; i++) {
      const p = createHttpPair({ method: 'POST', url: '/authorize', body: 'response_type=bad', remoteAddress: '203.0.113.15' });
      await handleOAuthRoute(p.req, p.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    }
    const authRl = createHttpPair({ method: 'POST', url: '/authorize', body: 'x', remoteAddress: '203.0.113.15' });
    await handleOAuthRoute(authRl.req, authRl.res, new URL('/authorize', PUBLIC_URL), db, cfg);
    expect(authRl.mockRes.statusCode).toBe(429);

    // /token error paths
    const postToken = async (
      body: string,
      headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' },
      ip = '203.0.113.16',
    ) => {
      const p = createHttpPair({ method: 'POST', url: '/token', body, headers, remoteAddress: ip });
      await handleOAuthRoute(p.req, p.res, new URL('/token', PUBLIC_URL), db, cfg);
      return p.mockRes;
    };

    expect((await postToken('z'.repeat(33 * 1024), {}, '203.0.113.17')).statusCode).toBe(413);
    expect((await postToken('{bad', { 'content-type': 'application/json' }, '203.0.113.18')).statusCode).toBe(400);
    expect((await postToken('')).statusCode).toBe(400); // missing client_id
    expect((await postToken('client_id=unknown')).statusCode).toBe(401);
    expect((await postToken(`client_id=${secClient.client_id}&client_secret=wrong`)).statusCode).toBe(401);

    // JSON body with boolean/number fields + malformed Basic auth header fallback
    expect(
      (
        await postToken(
          JSON.stringify({ client_id: secClient.client_id, grant_type: 'x', num: 1, flag: true, nested: {} }),
          {
            'content-type': 'application/json',
            authorization: `Basic ${Buffer.from('no-colon').toString('base64')}`,
          },
        )
      ).statusCode,
    ).toBe(401);

    // Malformed percent encoding in Basic auth catch
    expect(
      (
        await postToken(
          JSON.stringify({ grant_type: 'x' }),
          {
            'content-type': 'application/json',
            authorization: `Basic ${Buffer.from('%E0%A4%A:sec').toString('base64')}`,
          },
        )
      ).statusCode,
    ).toBe(400);

    // authorization_code missing params / invalid PKCE / expired/unknown code
    expect((await postToken(`grant_type=authorization_code&client_id=${pubClient.client_id}`)).statusCode).toBe(400);
    expect(
      (
        await postToken(
          new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: pubClient.client_id,
            code: 'missing',
            redirect_uri: redirectUri,
            code_verifier: verifier,
          }).toString(),
        )
      ).statusCode,
    ).toBe(400);

    // Valid token exchange with wrong PKCE verifier consumes single-use code on failure
    expect(
      (
        await postToken(
          new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: pubClient.client_id,
            code,
            redirect_uri: redirectUri,
            code_verifier: 'wrong-verifier'.repeat(5),
          }).toString(),
        )
      ).statusCode,
    ).toBe(400);

    // Exchange confidential client code via HTTP Basic auth
    const basicAuth = Buffer.from(`${encodeURIComponent(secClient.client_id)}:${encodeURIComponent(secClient.client_secret)}`).toString('base64');
    const tokRes = await postToken(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: secCode,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }).toString(),
      {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${basicAuth}`,
      },
    );
    expect(tokRes.statusCode).toBe(200);
    const tokens = tokRes.bodyJson<{ access_token: string; refresh_token: string }>();

    // Access token works on MCP bearer check
    expect(
      isAuthorizedBearer(
        createHttpPair({ headers: { authorization: `Bearer ${tokens.access_token}` } }).req,
        db,
        MASTER,
      ),
    ).toBe(true);

    // refresh_token error paths + success + unsupported grant_type
    expect(
      (
        await postToken(
          new URLSearchParams({ grant_type: 'refresh_token', client_id: secClient.client_id, client_secret: secClient.client_secret }).toString(),
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await postToken(
          new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: secClient.client_id,
            client_secret: secClient.client_secret,
            refresh_token: 'nonexistent',
          }).toString(),
        )
      ).statusCode,
    ).toBe(400);

    const refreshed = await postToken(
      new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: secClient.client_id,
        client_secret: secClient.client_secret,
        refresh_token: tokens.refresh_token,
      }).toString(),
    );
    expect(refreshed.statusCode).toBe(200);
    const refreshedTokens = refreshed.bodyJson<{ access_token: string }>();

    const badGrant = await postToken(
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: secClient.client_id,
        client_secret: secClient.client_secret,
      }).toString(),
    );
    expect(badGrant.statusCode).toBe(400);

    // Rate limit POST /token (> 60)
    for (let i = 0; i < 60; i++) {
      await postToken('', {}, '203.0.113.19');
    }
    expect((await postToken('', {}, '203.0.113.19')).statusCode).toBe(429);

    // POST /revoke paths: too large, empty JSON (`raw || '{}'`), missing content-type, bad JSON, with token
    const revBig = createHttpPair({ method: 'POST', url: '/revoke', body: 'x'.repeat(33 * 1024) });
    await handleOAuthRoute(revBig.req, revBig.res, new URL('/revoke', PUBLIC_URL), db, cfg);
    expect(revBig.mockRes.statusCode).toBe(413);

    const revEmptyJson = createHttpPair({
      method: 'POST',
      url: '/revoke',
      body: '',
      headers: { 'content-type': 'application/json' },
    });
    await handleOAuthRoute(revEmptyJson.req, revEmptyJson.res, new URL('/revoke', PUBLIC_URL), db, cfg);
    expect(revEmptyJson.mockRes.statusCode).toBe(200);

    const revNoCt = createHttpPair({ method: 'POST', url: '/revoke', body: '' });
    await handleOAuthRoute(revNoCt.req, revNoCt.res, new URL('/revoke', PUBLIC_URL), db, cfg);
    expect(revNoCt.mockRes.statusCode).toBe(200);

    const revBad = createHttpPair({
      method: 'POST',
      url: '/revoke',
      body: '{bad',
      headers: { 'content-type': 'application/json' },
    });
    await handleOAuthRoute(revBad.req, revBad.res, new URL('/revoke', PUBLIC_URL), db, cfg);
    expect(revBad.mockRes.statusCode).toBe(200);

    const revOk = createHttpPair({
      method: 'POST',
      url: '/revoke',
      body: `token=${encodeURIComponent(refreshedTokens.access_token)}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    await handleOAuthRoute(revOk.req, revOk.res, new URL('/revoke', PUBLIC_URL), db, cfg);
    expect(revOk.mockRes.statusCode).toBe(200);
    expect(
      isAuthorizedBearer(
        createHttpPair({ headers: { authorization: `Bearer ${refreshedTokens.access_token}` } }).req,
        db,
        MASTER,
      ),
    ).toBe(false);

    db.close();
  });
});
