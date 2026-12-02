import { describe, expect, it } from 'vitest';
import { DEFAULT_WORLD } from '../../src/data/lore';

describe('src/data/lore.ts', () => {
  it('exposes complete default world metadata, biomes, characters, lore, and matching stats', () => {
    expect(DEFAULT_WORLD.meta.id).toBe(1);
    expect(DEFAULT_WORLD.meta.active_title).toBe('Кристалл Жизни');
    expect(DEFAULT_WORLD.meta.alt_titles).toEqual(['Кристалл Жизни', 'Сердце Мира']);

    expect(DEFAULT_WORLD.biomes).toHaveLength(5);
    expect(DEFAULT_WORLD.biomes.map((b) => b.id)).toEqual([
      'temple',
      'emerald-wilds',
      'wind-archipelago',
      'sunken-echo',
      'ash-citadel',
    ]);
    for (const biome of DEFAULT_WORLD.biomes) {
      expect(biome.shard_name.trim().length).toBeGreaterThan(0);
      expect(biome.accent_hex).toMatch(/^#[0-9a-f]{6}$/i);
      expect(biome.fog_hex).toMatch(/^#[0-9a-f]{6}$/i);
    }

    expect(DEFAULT_WORLD.characters).toHaveLength(5);
    expect(DEFAULT_WORLD.lore).toHaveLength(8);
    expect(DEFAULT_WORLD.stats).toEqual({
      biomes: DEFAULT_WORLD.biomes.length,
      characters: DEFAULT_WORLD.characters.length,
      lore: DEFAULT_WORLD.lore.length,
      shards: DEFAULT_WORLD.biomes.length,
    });
  });
});
