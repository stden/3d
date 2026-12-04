import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initDatabase } from '../../server/db.js';
import { buildGameBibleMarkdown, handleMcpRequest } from '../../server/mcp.js';
import { createMockReqRes } from './helpers/httpMock.js';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'crystal3d-mcp-unit-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'world.sqlite'));
}

async function startMcpHttpServer(db: ReturnType<typeof initDatabase>): Promise<{
  server: Server;
  url: string;
}> {
  const server = createServer((req, res) => {
    void handleMcpRequest(req, res, db);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${addr.port}/mcp` };
}

interface McpRpcResponse {
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
  };
  error?: { code: number; message: string };
}

async function callMcp(
  url: string,
  method: string,
  params: Record<string, unknown>,
  id = 1,
): Promise<McpRpcResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  if (text.trim().startsWith('{')) {
    return JSON.parse(text) as McpRpcResponse;
  }
  const dataLine = text.split('\n').find((line) => line.startsWith('data: '));
  if (!dataLine) {
    throw new Error(`Unexpected MCP response: ${text}`);
  }
  return JSON.parse(dataLine.slice(6)) as McpRpcResponse;
}

async function callTool(
  url: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; text: string }> {
  const rpc = await callMcp(url, 'tools/call', { name, arguments: args });
  return {
    isError: Boolean(rpc.result?.isError),
    text: rpc.result?.content?.[0]?.text ?? '',
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/mcp.ts', () => {
  it('buildGameBibleMarkdown exports complete Markdown documentation', () => {
    const db = createTempDb();
    const md = buildGameBibleMarkdown(db);
    expect(md).toContain('# Кристалл Жизни');
    expect(md).toContain('## Миры, Порталы и Биомы');
    expect(md).toContain('## Персонажи и Фракции');
    expect(md).toContain('## Лор, Механики и Орден Теней');
    db.close();
  });

  it('handles HTTP method/body errors and transport error branches cleanly', async () => {
    const db = createTempDb();

    // Non-POST -> 405
    const getCtx = createMockReqRes({ method: 'GET', url: '/mcp' });
    await handleMcpRequest(getCtx.req, getCtx.res, db);
    expect(getCtx.res.statusCode).toBe(405);
    expect(getCtx.res.getHeader('Allow')).toBe('POST');

    // Oversized body -> 413
    const bigCtx = createMockReqRes({
      method: 'POST',
      url: '/mcp',
      body: 'x'.repeat(512 * 1024 + 10),
    });
    await handleMcpRequest(bigCtx.req, bigCtx.res, db);
    expect(bigCtx.res.statusCode).toBe(413);

    // Invalid JSON -> 400
    const badJsonCtx = createMockReqRes({
      method: 'POST',
      url: '/mcp',
      body: '{invalid',
    });
    await handleMcpRequest(badJsonCtx.req, badJsonCtx.res, db);
    expect(badJsonCtx.res.statusCode).toBe(400);

    // Empty body & undefined req.method -> defaults to POST, parsedBody = undefined
    const spyOk = vi
      .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
      .mockImplementation((_req, res) => {
        res.writeHead(200);
        res.end('{}');
        return Promise.resolve();
      });
    const emptyCtx = createMockReqRes({ url: '/mcp', body: '' });
    await handleMcpRequest(emptyCtx.req, emptyCtx.res, db);
    expect(emptyCtx.res.statusCode).toBe(200);
    spyOk.mockRestore();

    // Transport error when headers NOT sent -> 500 JSON
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spyFail = vi
      .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
      .mockRejectedValue(new Error('boom'));
    const fail1 = createMockReqRes({ method: 'POST', body: '{}' });
    await handleMcpRequest(fail1.req, fail1.res, db);
    expect(fail1.res.statusCode).toBe(500);
    expect(fail1.res.json<{ error: { code: number } }>().error.code).toBe(-32603);

    // Transport error when headers ALREADY sent -> does not double-send
    const fail2 = createMockReqRes({ method: 'POST', body: '{}' });
    fail2.res.headersSent = true;
    await handleMcpRequest(fail2.req, fail2.res, db);
    expect(fail2.res.body).toBe('');

    spyFail.mockRestore();
    errSpy.mockRestore();
    db.close();
  });

  it('executes all 12 MCP tools across create, read, update, search, delete, and export paths', async () => {
    const db = createTempDb();
    const { server, url } = await startMcpHttpServer(db);
    try {
      const overview = JSON.parse((await callTool(url, 'get_game_overview')).text) as {
        meta: { active_title: string };
        stats: { biomes: number };
      };
      expect(overview.meta.active_title).toBe('Кристалл Жизни');
      expect(overview.stats.biomes).toBe(5);

      // update_game_overview: no-op args (fallback to current) + full args update
      const sameOverview = JSON.parse((await callTool(url, 'update_game_overview', {})).text) as {
        updated: boolean;
        meta: { active_title: string };
      };
      expect(sameOverview.updated).toBe(true);
      expect(sameOverview.meta.active_title).toBe('Кристалл Жизни');

      const updatedOverview = JSON.parse(
        (
          await callTool(url, 'update_game_overview', {
            active_title: 'Сердце Мира',
            alt_titles: ['Сердце Мира', 'Кристалл Жизни'],
            tagline: 'Новый слоган',
            genre: '3D Action RPG',
            coop_summary: 'Кооп на четверых',
            prologue: 'Новый пролог',
            main_goal: 'Спасти мир',
          })
        ).text,
      ) as { meta: { active_title: string; tagline: string } };
      expect(updatedOverview.meta.active_title).toBe('Сердце Мира');
      expect(updatedOverview.meta.tagline).toBe('Новый слоган');

      // list_biomes & get_biome (found + missing)
      const biomesList = JSON.parse((await callTool(url, 'list_biomes')).text) as {
        biomes: unknown[];
      };
      expect(biomesList.biomes).toHaveLength(5);

      const templeDetails = JSON.parse((await callTool(url, 'get_biome', { id: 'temple' })).text) as {
        biome: { id: string };
      };
      expect(templeDetails.biome.id).toBe('temple');

      const missingBiome = await callTool(url, 'get_biome', { id: 'missing-world' });
      expect(missingBiome.isError).toBe(true);

      // upsert_biome: new with defaults, existing partial, full explicit
      const createdBiome = JSON.parse(
        (await callTool(url, 'upsert_biome', { id: 'frost-peak', name: 'Ледяной Пик' })).text,
      ) as { saved: boolean; biome: { subtitle: string } };
      expect(createdBiome.saved).toBe(true);
      expect(createdBiome.biome.subtitle).toBe('Новый мир за порталом');

      const patchedExistingBiome = JSON.parse(
        (
          await callTool(url, 'upsert_biome', {
            id: 'frost-peak',
            name: 'Ледяной Пик II',
          })
        ).text,
      ) as { biome: { name: string } };
      expect(patchedExistingBiome.biome.name).toBe('Ледяной Пик II');

      const fullBiome = JSON.parse(
        (
          await callTool(url, 'upsert_biome', {
            id: 'frost-peak',
            name: 'Ледяной Пик III',
            subtitle: 'Мир V',
            summary: 'Ледники',
            atmosphere: 'Метель',
            inhabitants: 'Снежные совы',
            quests: 'Зажечь очаг',
            enemies: 'Ледяные тени',
            shard_name: 'Осколок Льда',
            npc_name: 'Фрея',
            npc_dialogue: 'Холодно!',
            lore_fragment: 'Свидетельство льда',
            accent_hex: '#88ddff',
            fog_hex: '#102030',
            order_index: 5,
          })
        ).text,
      ) as { biome: { shard_name: string } };
      expect(fullBiome.biome.shard_name).toBe('Осколок Льда');

      // delete_biome: success, missing, and cannot delete last remaining biome
      const delOk = JSON.parse((await callTool(url, 'delete_biome', { id: 'frost-peak' })).text) as {
        deleted: boolean;
      };
      expect(delOk.deleted).toBe(true);
      expect((await callTool(url, 'delete_biome', { id: 'frost-peak' })).isError).toBe(true);

      for (const bId of ['emerald-wilds', 'wind-archipelago', 'sunken-echo', 'ash-citadel']) {
        await callTool(url, 'delete_biome', { id: bId });
      }
      const lastDelErr = await callTool(url, 'delete_biome', { id: 'temple' });
      expect(lastDelErr.isError).toBe(true);

      // list_characters & upsert_character (new minimal, existing preserve, explicit null/all) & delete_character
      const chars = JSON.parse((await callTool(url, 'list_characters', { biome_id: 'temple' })).text) as {
        characters: unknown[];
      };
      expect(chars.characters).toHaveLength(3);

      const newChar = JSON.parse(
        (
          await callTool(url, 'upsert_character', {
            id: 'bard-npc',
            name: 'Бард',
            role: 'Союзник',
            description: 'Поёт о героях',
          })
        ).text,
      ) as { saved: boolean; character: { biome_id: string | null } };
      expect(newChar.saved).toBe(true);
      expect(newChar.character.biome_id).toBeNull();

      await callTool(url, 'upsert_character', {
        id: 'bard-npc',
        name: 'Бард Лиры',
        role: 'Союзник',
        biome_id: 'temple',
        description: 'Поёт у костра',
        motivation: 'Вдохновлять',
        abilities: 'Лютень света',
      });
      const updatedMinimalChar = JSON.parse(
        (
          await callTool(url, 'upsert_character', {
            id: 'bard-npc',
            name: 'Бард II',
            role: 'Союзник',
            description: 'Обновлённое описание',
          })
        ).text,
      ) as { character: { biome_id: string | null } };
      expect(updatedMinimalChar.character.biome_id).toBe('temple');

      const delCharOk = JSON.parse((await callTool(url, 'delete_character', { id: 'bard-npc' })).text) as {
        deleted: boolean;
      };
      expect(delCharOk.deleted).toBe(true);
      expect((await callTool(url, 'delete_character', { id: 'bard-npc' })).isError).toBe(true);

      // list_lore & upsert_lore & delete_lore
      const loreFiltered = JSON.parse((await callTool(url, 'list_lore', { category: 'legend' })).text) as {
        entries: unknown[];
      };
      expect(loreFiltered.entries).toHaveLength(3);

      const addedLore = JSON.parse(
        (
          await callTool(url, 'upsert_lore', {
            id: 'idea-lantern',
            category: 'idea',
            title: 'Фонарь предков',
            summary: 'Идея подсветки следов',
            content: 'Фонарь показывает скрытые руны.',
          })
        ).text,
      ) as { saved: boolean; entry: { tags: string[]; biome_id: string | null } };
      expect(addedLore.saved).toBe(true);
      expect(addedLore.entry.tags).toEqual([]);
      expect(addedLore.entry.biome_id).toBeNull();

      await callTool(url, 'upsert_lore', {
        id: 'idea-lantern',
        category: 'idea',
        title: 'Фонарь предков v2',
        summary: 'Улучшенный фонарь',
        content: 'Освещает порталы и следы.',
        biome_id: 'temple',
        tags: ['фонарь', 'механика'],
      });

      const delLoreOk = JSON.parse((await callTool(url, 'delete_lore', { id: 'idea-lantern' })).text) as {
        deleted: boolean;
      };
      expect(delLoreOk.deleted).toBe(true);
      expect((await callTool(url, 'delete_lore', { id: 'idea-lantern' })).isError).toBe(true);

      // search_world & export_game_bible
      const searchHit = JSON.parse((await callTool(url, 'search_world', { query: 'Старейшин' })).text) as {
        biomes: unknown[];
        characters: unknown[];
      };
      expect(searchHit.biomes.length).toBeGreaterThanOrEqual(1);
      expect(searchHit.characters.length).toBeGreaterThanOrEqual(1);

      const bible = await callTool(url, 'export_game_bible');
      expect(bible.text).toContain('# Сердце Мира');
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      db.close();
    }
  });
});
