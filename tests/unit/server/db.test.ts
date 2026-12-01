import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
} from '../../../server/db.js';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-db-test-'));
  tempDirs.push(dir);
  return join(dir, 'nested', 'test.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/db', () => {
  it('returns ISO timestamps from nowIso', () => {
    expect(nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('seeds a fresh database cleanly and is idempotent on re-init', () => {
    const dbPath = createTempDbPath();
    const db1 = initDatabase(dbPath);
    const snap1 = getWorldSnapshot(db1);
    expect(snap1.meta.active_title).toBe('Кристалл Жизни');
    expect(snap1.biomes).toHaveLength(5);
    expect(snap1.characters).toHaveLength(5);
    expect(snap1.lore).toHaveLength(8);
    expect(snap1.stats).toEqual({ biomes: 5, characters: 5, lore: 8, shards: 5 });
    db1.close();

    // Mutate one field and reopen to exercise the non-empty seed skip branches
    const db2 = initDatabase(dbPath);
    db2.prepare('UPDATE project_meta SET active_title = ? WHERE id = 1').run('Custom Title');
    db2.close();

    const db3 = initDatabase(dbPath);
    expect(getProjectMeta(db3).active_title).toBe('Custom Title');
    expect(listBiomes(db3)).toHaveLength(5);
    db3.close();
  });

  it('handles malformed alt_titles_json and missing biome lookups', () => {
    const db = initDatabase(createTempDbPath());
    db.prepare('UPDATE project_meta SET alt_titles_json = ? WHERE id = 1').run('{not-valid-json');
    const meta = getProjectMeta(db);
    expect(meta.alt_titles).toEqual([meta.active_title]);

    expect(getBiome(db, 'temple')?.id).toBe('temple');
    expect(getBiome(db, 'nonexistent')).toBeNull();
    db.close();
  });

  it('filters characters by role, biome_id, or both', () => {
    const db = initDatabase(createTempDbPath());
    expect(listCharacters(db)).toHaveLength(5);
    expect(listCharacters(db, { role: 'Кооперативные' }).length).toBeGreaterThanOrEqual(1);
    expect(listCharacters(db, { biome_id: 'ash-citadel' }).length).toBeGreaterThanOrEqual(1);
    expect(listCharacters(db, { role: 'антагонист', biome_id: 'ash-citadel' })).toHaveLength(1);
    db.close();
  });

  it('filters lore by category, biome_id, query, and handles malformed tags_json', () => {
    const db = initDatabase(createTempDbPath());
    expect(listLore(db, { category: 'legend' })).toHaveLength(3);
    expect(listLore(db, { biome_id: 'sunken-echo' }).length).toBeGreaterThanOrEqual(1);
    expect(listLore(db, { query: 'Орден' }).length).toBeGreaterThanOrEqual(1);

    db.prepare("UPDATE lore_entries SET tags_json = 'broken-json' WHERE id = 'legend-meteor'").run();
    const updated = listLore(db).find((e) => e.id === 'legend-meteor');
    expect(updated?.tags).toEqual([]);

    // Empty shard_name reduces shards count in stats
    db.prepare("UPDATE biomes SET shard_name = '   ' WHERE id = 'temple'").run();
    const snap = getWorldSnapshot(db);
    expect(snap.stats.shards).toBe(4);
    db.close();
  });
});
