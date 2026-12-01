import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { initDatabase } from '../../../server/db.js';
import { buildGameBibleMarkdown, createCrystalMcpServer, handleMcpRequest } from '../../../server/mcp.js';
import { createHttpPair } from '../helpers/httpMocks.js';

const tempDirs: string[] = [];
const openServers: Server[] = [];

function openTestDb() {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-mcp-test-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'mcp.sqlite'));
}

async function startMcpServer(db: ReturnType<typeof initDatabase>): Promise<string> {
  const srv = createServer((req, res) => {
    void handleMcpRequest(req, res, db);
  });
  openServers.push(srv);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}/mcp`;
}

async function callMcpRpc(
  endpoint: string,
  payload: unknown,
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(payload),
  });
  const raw = await res.text();
  let parsed: Record<string, unknown> = {};
  if (raw.includes('data:')) {
    const dataLine = raw
      .split('\n')
      .find((line) => line.startsWith('data:'))
      ?.slice(5)
      .trim();
    if (dataLine) parsed = JSON.parse(dataLine) as Record<string, unknown>;
  } else if (raw.trim()) {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  }
  return { statusCode: res.status, body: parsed };
}

async function callTool(endpoint: string, name: string, args: Record<string, unknown> = {}) {
  return callMcpRpc(endpoint, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (openServers.length > 0) {
    const srv = openServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/mcp', () => {
  it('builds Markdown game bible and handles HTTP error statuses', async () => {
    const db = openTestDb();
    const md = buildGameBibleMarkdown(db);
    expect(md).toContain('# Кристалл Жизни');
    expect(md).toContain('## Миры, Порталы и Биомы');
    expect(md).toContain('## Персонажи и Фракции');
    expect(md).toContain('## Лор, Механики и Орден Теней');

    // Non-POST returns 405
    const getPair = createHttpPair({ method: 'GET', url: '/mcp' });
    await handleMcpRequest(getPair.req, getPair.res, db);
    expect(getPair.mockRes.statusCode).toBe(405);

    // Payload > 512KB returns 413
    const bigPair = createHttpPair({ method: 'POST', url: '/mcp', body: 'x'.repeat(513 * 1024) });
    await handleMcpRequest(bigPair.req, bigPair.res, db);
    expect(bigPair.mockRes.statusCode).toBe(413);

    // Invalid JSON returns 400
    const badJsonPair = createHttpPair({ method: 'POST', url: '/mcp', body: '{invalid' });
    await handleMcpRequest(badJsonPair.req, badJsonPair.res, db);
    expect(badJsonPair.mockRes.statusCode).toBe(400);

    // Undefined method defaults to POST (and invalid JSON hits 400 after fallback)
    const noMethodPair = createHttpPair({ url: '/mcp', body: '{bad' });
    (noMethodPair.req as { method?: string }).method = undefined;
    await handleMcpRequest(noMethodPair.req, noMethodPair.res, db);
    expect(noMethodPair.mockRes.statusCode).toBe(400);

    // Empty body on real HTTP endpoint hits parsedBody = undefined branch
    const endpoint = await startMcpServer(db);
    const emptyRes = await fetch(endpoint, { method: 'POST', body: '' });
    expect(emptyRes.status).toBeGreaterThanOrEqual(400);

    db.close();
  });

  it('catches connect/transport errors both before and after headers are sent', async () => {
    const db = openTestDb();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Before headers sent -> 500 JSON-RPC error
    vi.spyOn(McpServer.prototype, 'connect').mockRejectedValueOnce(new Error('connect failed'));
    const pair1 = createHttpPair({
      method: 'POST',
      url: '/mcp',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    await handleMcpRequest(pair1.req, pair1.res, db);
    expect(pair1.mockRes.statusCode).toBe(500);

    // After headers sent -> leaves existing response intact
    vi.spyOn(McpServer.prototype, 'connect').mockRejectedValueOnce(new Error('late fail'));
    const pair2 = createHttpPair({
      method: 'POST',
      url: '/mcp',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    pair2.mockRes.writeHead(202, {});
    await handleMcpRequest(pair2.req, pair2.res, db);
    expect(pair2.mockRes.statusCode).toBe(202);
    db.close();
  });

  it('executes every MCP tool handler including update, upsert, search, delete, and error paths', async () => {
    const db = openTestDb();
    const server = createCrystalMcpServer(db);
    expect(server).toBeInstanceOf(McpServer);
    const endpoint = await startMcpServer(db);

    // get_game_overview & update_game_overview (partial + full)
    const overview = await callTool(endpoint, 'get_game_overview');
    expect(overview.statusCode).toBe(200);
    expect(JSON.stringify(overview.body)).toContain('Кристалл Жизни');

    const partialUpdate = await callTool(endpoint, 'update_game_overview', {});
    expect(partialUpdate.statusCode).toBe(200);
    const fullUpdate = await callTool(endpoint, 'update_game_overview', {
      active_title: 'Сердце Мира Updated',
      alt_titles: ['Alt1'],
      tagline: 'New tagline',
      genre: 'RPG',
      coop_summary: 'Coop',
      prologue: 'Prologue',
      main_goal: 'Goal',
    });
    expect(JSON.stringify(fullUpdate.body)).toContain('Сердце Мира Updated');

    // list_biomes & get_biome (found + missing)
    const biomes = await callTool(endpoint, 'list_biomes');
    expect(biomes.statusCode).toBe(200);
    expect(JSON.stringify(await callTool(endpoint, 'get_biome', { id: 'temple' }))).toContain('Храм');
    expect(JSON.stringify(await callTool(endpoint, 'get_biome', { id: 'missing-biome' }))).toContain('isError');

    // upsert_biome (new with all defaults, then partial override of existing)
    const createdBiome = await callTool(endpoint, 'upsert_biome', {
      id: 'star-sanctuary',
      name: 'Звёздный Предел',
    });
    expect(JSON.stringify(createdBiome.body)).toContain('Звёздный Предел');
    expect(JSON.stringify(createdBiome.body)).toContain('Новый мир за порталом');

    const updatedBiome = await callTool(endpoint, 'upsert_biome', {
      id: 'star-sanctuary',
      name: 'Звёздный Предел II',
      subtitle: 'Sub II',
      summary: 'Summary II',
      atmosphere: 'Atm',
      inhabitants: 'Inh',
      quests: 'Q',
      enemies: 'E',
      shard_name: 'Shard II',
      npc_name: 'NPC',
      npc_dialogue: 'Dial',
      lore_fragment: 'Lore',
      accent_hex: '#112233',
      fog_hex: '#010203',
      order_index: 9,
    });
    expect(JSON.stringify(updatedBiome.body)).toContain('#112233');

    // delete_biome (success, not found, last biome forbidden)
    expect(JSON.stringify(await callTool(endpoint, 'delete_biome', { id: 'star-sanctuary' }))).toContain('deleted');
    expect(JSON.stringify(await callTool(endpoint, 'delete_biome', { id: 'no-such' }))).toContain('isError');
    for (const id of ['emerald-wilds', 'wind-archipelago', 'sunken-echo', 'ash-citadel']) {
      await callTool(endpoint, 'delete_biome', { id });
    }
    expect(JSON.stringify(await callTool(endpoint, 'delete_biome', { id: 'temple' }))).toContain('последний');

    // list_characters, upsert_character (with & without optional fields), delete_character
    expect((await callTool(endpoint, 'list_characters', { role: 'Герой' })).statusCode).toBe(200);
    expect(
      JSON.stringify(
        await callTool(endpoint, 'upsert_character', {
          id: 'custom-char',
          name: 'Арианна',
          role: 'Спутник',
          description: 'Маг порталов',
        }),
      ),
    ).toContain('Арианна');
    expect(
      JSON.stringify(
        await callTool(endpoint, 'upsert_character', {
          id: 'custom-char',
          name: 'Арианна II',
          role: 'Спутник',
          biome_id: 'temple',
          description: 'Маг порталов',
          motivation: 'Защита мира',
          abilities: 'Порталы',
        }),
      ),
    ).toContain('Защита мира');
    expect(JSON.stringify(await callTool(endpoint, 'delete_character', { id: 'custom-char' }))).toContain('deleted');
    expect(JSON.stringify(await callTool(endpoint, 'delete_character', { id: 'missing-char' }))).toContain('isError');

    // list_lore, upsert_lore (with & without optionals), delete_lore
    expect((await callTool(endpoint, 'list_lore', { category: 'legend' })).statusCode).toBe(200);
    await callTool(endpoint, 'upsert_lore', {
      id: 'new-lore',
      category: 'idea',
      title: 'Идея',
      summary: 'Кратко',
      content: 'Подробно',
    });
    await callTool(endpoint, 'upsert_lore', {
      id: 'new-lore',
      category: 'idea',
      title: 'Идея 2',
      summary: 'Кратко 2',
      content: 'Подробно 2',
      biome_id: 'temple',
      tags: ['test'],
    });
    expect(JSON.stringify(await callTool(endpoint, 'delete_lore', { id: 'new-lore' }))).toContain('deleted');
    expect(JSON.stringify(await callTool(endpoint, 'delete_lore', { id: 'missing-lore' }))).toContain('isError');

    // search_world & export_game_bible
    expect(JSON.stringify(await callTool(endpoint, 'search_world', { query: 'Храм' }))).toContain('temple');
    expect(JSON.stringify(await callTool(endpoint, 'export_game_bible'))).toContain('Сердце Мира Updated');

    db.close();
  });
});
