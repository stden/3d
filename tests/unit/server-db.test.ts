import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getBiome,
  getProjectMeta,
  getWorldSnapshot,
  initDatabase,
  listBiomes,
  listCharacters,
  listLore,
  nowIso,
} from '../../server/db.js';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'crystal3d-db-unit-'));
  tempDirs.push(dir);
  return join(dir, 'world.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/db.ts', () => {
  it('nowIso returns a valid ISO timestamp', () => {
    const ts = nowIso();
    expect(Number.isNaN(Date.parse(ts))).toBe(false);
    expect(ts.endsWith('Z')).toBe(true);
  });

  it('initDatabase seeds empty tables once and skips re-seeding on reopen', () => {
    const dbPath = createTempDbPath();
    const db1 = initDatabase(dbPath);
    const snap1 = getWorldSnapshot(db1);
    expect(snap1.meta.active_title).toBe('Кристалл Жизни');
    expect(snap1.stats).toEqual({
      biomes: 5,
      characters: 5,
      lore: 8,
      shards: 5,
    });
    db1.close();

    const db2 = initDatabase(dbPath);
    const snap2 = getWorldSnapshot(db2);
    expect(snap2.biomes).toHaveLength(5);
    expect(snap2.characters).toHaveLength(5);
    expect(snap2.lore).toHaveLength(8);
    db2.close();
  });

  it('getProjectMeta parses alt_titles_json and falls back when JSON is malformed', () => {
    const db: DatabaseSync = initDatabase(createTempDbPath());
    const meta = getProjectMeta(db);
    expect(meta.alt_titles).toEqual(['Кристалл Жизни', 'Сердце Мира']);

    db.prepare('UPDATE project_meta SET alt_titles_json = ? WHERE id = 1').run('{not-valid-json');
    const fallbackMeta = getProjectMeta(db);
    expect(fallbackMeta.alt_titles).toEqual([fallbackMeta.active_title]);
    db.close();
  });

  it('listBiomes and getBiome return seeded biomes or null', () => {
    const db = initDatabase(createTempDbPath());
    const biomes = listBiomes(db);
    expect(biomes.map((b) => b.id)).toEqual([
      'temple',
      'emerald-wilds',
      'wind-archipelago',
      'sunken-echo',
      'ash-citadel',
    ]);
    expect(getBiome(db, 'temple')?.shard_name).toBe('Осколок Первого Света');
    expect(getBiome(db, 'non-existent')).toBeNull();
    db.close();
  });

  it('listCharacters filters by role, biome_id, both, or neither', () => {
    const db = initDatabase(createTempDbPath());
    expect(listCharacters(db)).toHaveLength(5);
    expect(listCharacters(db, { role: 'Протагонист' })).toHaveLength(1);
    expect(listCharacters(db, { biome_id: 'ash-citadel' })).toHaveLength(2);
    expect(
      listCharacters(db, { role: 'антагонист', biome_id: 'ash-citadel' }),
    ).toHaveLength(1);
    db.close();
  });

  it('listLore filters by category, biome_id, query, and falls back on bad tags_json', () => {
    const db = initDatabase(createTempDbPath());
    expect(listLore(db)).toHaveLength(8);
    expect(listLore(db, { category: 'legend' })).toHaveLength(3);
    expect(listLore(db, { biome_id: 'sunken-echo' })).toHaveLength(1);
    expect(listLore(db, { query: 'Орден Теней' }).length).toBeGreaterThanOrEqual(1);
    expect(
      listLore(db, {
        category: 'order_of_shadows',
        biome_id: 'ash-citadel',
        query: 'Пепельной Цитадели',
      }),
    ).toHaveLength(1);

    db.prepare('UPDATE lore_entries SET tags_json = ? WHERE id = ?').run('bad-json', 'legend-meteor');
    const broken = listLore(db).find((e) => e.id === 'legend-meteor');
    expect(broken?.tags).toEqual([]);
    db.close();
  });

  it('getWorldSnapshot counts non-empty shard_name biomes accurately', () => {
    const db = initDatabase(createTempDbPath());
    db.prepare('UPDATE biomes SET shard_name = ? WHERE id = ?').run('   ', 'ash-citadel');
    const snap = getWorldSnapshot(db);
    expect(snap.stats.biomes).toBe(5);
    expect(snap.stats.shards).toBe(4);
    db.close();
  });
});
