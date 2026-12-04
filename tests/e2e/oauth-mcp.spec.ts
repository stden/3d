import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';

const TEST_MASTER_TOKEN =
  process.env.E2E_MCP_TOKEN ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function parseMcpSse(raw: string): { result?: Record<string, unknown>; error?: unknown } {
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      return JSON.parse(line.slice(5).trim()) as {
        result?: Record<string, unknown>;
        error?: unknown;
      };
    }
  }
  return JSON.parse(raw) as { result?: Record<string, unknown>; error?: unknown };
}

async function callMcpTool(
  request: APIRequestContext,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const res = await request.post('/mcp', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    },
    data: {
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 100_000),
      method: 'tools/call',
      params: { name, arguments: args },
    },
  });
  expect(res.status()).toBe(200);
  const parsed = parseMcpSse(await res.text());
  expect(parsed.error).toBeUndefined();
  const content = (parsed.result?.content as Array<{ text: string }> | undefined) ?? [];
  return content[0]?.text ?? '';
}

test.describe('OAuth 2.1 + ChatGPT Remote MCP', () => {
  test('publishes OAuth discovery metadata and enforces Bearer auth on /mcp', async ({ request }) => {
    const prmRes = await request.get('/.well-known/oauth-protected-resource/mcp');
    expect(prmRes.status()).toBe(200);
    const prm = (await prmRes.json()) as { resource: string; scopes_supported: string[] };
    expect(prm.resource).toContain('/mcp');
    expect(prm.scopes_supported).toContain('mcp');

    const asmRes = await request.get('/.well-known/oauth-authorization-server');
    expect(asmRes.status()).toBe(200);
    const asm = (await asmRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(asm.authorization_endpoint).toContain('/authorize');
    expect(asm.token_endpoint).toContain('/token');
    expect(asm.registration_endpoint).toContain('/register');
    expect(asm.code_challenge_methods_supported).toContain('S256');

    const oidcRes = await request.get('/.well-known/openid-configuration');
    expect(oidcRes.status()).toBe(200);
    const oidc = (await oidcRes.json()) as { token_endpoint: string };
    expect(oidc.token_endpoint).toContain('/token');

    // Desktop client DCR (Cursor/Claude/VS Code custom URI scheme) + X-API-Key header check (Grok/server-to-server)
    const cursorReg = await request.post('/register', {
      data: {
        client_name: 'Cursor IDE',
        redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(cursorReg.status()).toBe(201);

    const apiKeyRes = await request.post('/mcp', {
      headers: {
        'X-API-Key': TEST_MASTER_TOKEN,
        Accept: 'application/json, text/event-stream',
      },
      data: { jsonrpc: '2.0', id: 100, method: 'tools/list', params: {} },
    });
    expect(apiKeyRes.status()).toBe(200);

    const unauth = await request.post('/mcp', {
      data: { jsonrpc: '2.0', id: 1, method: 'initialize' },
    });
    expect(unauth.status()).toBe(401);
    const wwwAuth = unauth.headers()['www-authenticate'] ?? '';
    expect(wwwAuth).toContain('Bearer resource_metadata=');
    expect(wwwAuth).toContain('/.well-known/oauth-protected-resource/mcp');
  });

  test('completes DCR, browser PKCE consent, MCP CRUD tools, refresh, and revoke', async ({
    page,
    request,
    baseURL,
  }) => {
    const redirectUri = `${baseURL}/oauth-callback`;

    // Invalid redirect_uri rejected
    const badReg = await request.post('/register', {
      data: {
        client_name: 'Bad Client',
        redirect_uris: ['javascript:alert(1)'],
      },
    });
    expect(badReg.status()).toBe(400);

    // Valid RFC 7591 registration
    const regRes = await request.post('/register', {
      data: {
        client_name: 'Playwright MCP Client',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(regRes.status()).toBe(201);
    const client = (await regRes.json()) as { client_id: string };
    expect(client.client_id).toMatch(/^c3d_/);

    // PKCE S256 challenge
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = 'pw_state_987';

    const authUrl = new URL('/authorize', baseURL);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', client.client_id);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('scope', 'mcp');

    await page.goto(authUrl.toString());
    await expect(page.getByText('Playwright MCP Client')).toBeVisible();

    // Wrong key returns 401 and error message
    await page.getByLabel('Ключ доступа владельца (MCP_ACCESS_TOKEN)').fill('wrong-token');
    await page.getByRole('button', { name: 'Разрешить доступ' }).click();
    await expect(page.getByRole('alert')).toContainText('Неверный ключ доступа');

    // Valid key redirects to redirect_uri?code=...&state=...
    await page.getByLabel('Ключ доступа владельца (MCP_ACCESS_TOKEN)').fill(TEST_MASTER_TOKEN);
    await page.getByRole('button', { name: 'Разрешить доступ' }).click();
    await page.waitForURL((url) => url.pathname === '/oauth-callback');

    const cbUrl = new URL(page.url());
    const code = cbUrl.searchParams.get('code') ?? '';
    expect(code.length).toBeGreaterThan(10);
    expect(cbUrl.searchParams.get('state')).toBe(state);

    // Wrong code_verifier fails
    const badTok = await request.post('/token', {
      form: {
        grant_type: 'authorization_code',
        client_id: client.client_id,
        code,
        redirect_uri: redirectUri,
        code_verifier: 'invalid_verifier',
      },
    });
    expect(badTok.status()).toBe(400);

    // Need a fresh code because codes are single-use
    await page.goto(authUrl.toString());
    await page.getByLabel('Ключ доступа владельца (MCP_ACCESS_TOKEN)').fill(TEST_MASTER_TOKEN);
    await page.getByRole('button', { name: 'Разрешить доступ' }).click();
    await page.waitForURL((url) => url.pathname === '/oauth-callback');
    const freshCode = new URL(page.url()).searchParams.get('code') ?? '';

    const tokRes = await request.post('/token', {
      form: {
        grant_type: 'authorization_code',
        client_id: client.client_id,
        code: freshCode,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
    });
    expect(tokRes.status()).toBe(200);
    const tok = (await tokRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    expect(tok.token_type).toBe('Bearer');

    // MCP initialize & tools/list
    const initRes = await request.post('/mcp', {
      headers: {
        Authorization: `Bearer ${tok.access_token}`,
        Accept: 'application/json, text/event-stream',
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'playwright-e2e', version: '1.0' },
        },
      },
    });
    expect(initRes.status()).toBe(200);

    const listRes = await request.post('/mcp', {
      headers: {
        Authorization: `Bearer ${tok.access_token}`,
        Accept: 'application/json, text/event-stream',
      },
      data: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    });
    expect(listRes.status()).toBe(200);
    const listParsed = parseMcpSse(await listRes.text());
    const toolNames = (listParsed.result?.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toHaveLength(14);
    expect(toolNames).toContain('get_game_overview');
    expect(toolNames).toContain('export_game_bible');

    // Biome CRUD via MCP
    await callMcpTool(request, tok.access_token, 'upsert_biome', {
      id: 'e2e-frost-ridge',
      name: 'Ледяной Хребет Эха',
      shard_name: 'Осколок Инея',
    });
    const gotBiome = JSON.parse(
      await callMcpTool(request, tok.access_token, 'get_biome', { id: 'e2e-frost-ridge' }),
    ) as { biome: { name: string } };
    expect(gotBiome.biome.name).toBe('Ледяной Хребет Эха');
    await callMcpTool(request, tok.access_token, 'delete_biome', { id: 'e2e-frost-ridge' });

    // Character & Lore CRUD + search + export
    await callMcpTool(request, tok.access_token, 'upsert_character', {
      id: 'e2e-bard',
      name: 'Бард Лиры',
      role: 'Союзник',
      description: 'Хранит песни о Кристалле',
    });
    await callMcpTool(request, tok.access_token, 'upsert_lore', {
      id: 'e2e-song',
      category: 'idea',
      title: 'Баллада о Портале',
      summary: 'Тестовая баллада',
      content: 'Песня о пяти осколках.',
    });

    const search = JSON.parse(
      await callMcpTool(request, tok.access_token, 'search_world', { query: 'Баллада' }),
    ) as { lore: Array<{ id: string }> };
    expect(search.lore.some((l) => l.id === 'e2e-song')).toBe(true);

    const bible = await callMcpTool(request, tok.access_token, 'export_game_bible');
    expect(bible).toContain('# Кристалл Жизни');
    expect(bible).toContain('Бард Лиры');

    await callMcpTool(request, tok.access_token, 'delete_character', { id: 'e2e-bard' });
    await callMcpTool(request, tok.access_token, 'delete_lore', { id: 'e2e-song' });

    // Refresh token rotation & revoke
    const refRes = await request.post('/token', {
      form: {
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: tok.refresh_token,
      },
    });
    expect(refRes.status()).toBe(200);
    const tok2 = (await refRes.json()) as { access_token: string };

    const revRes = await request.post('/revoke', {
      form: { token: tok2.access_token },
    });
    expect(revRes.status()).toBe(200);

    const postRevoke = await request.post('/mcp', {
      headers: { Authorization: `Bearer ${tok2.access_token}` },
      data: { jsonrpc: '2.0', id: 9, method: 'tools/list', params: {} },
    });
    expect(postRevoke.status()).toBe(401);
  });
});
