import { describe, expect, it } from 'vitest';
import { DEFAULT_WORLD } from '../../../src/data/lore';

describe('src/data/lore', () => {
  it('exports complete canonical Russian world snapshot with 5 biomes, 5 characters, and 8 lore entries', () => {
    expect(DEFAULT_WORLD.meta.active_title).toBe('Кристалл Жизни');
    expect(DEFAULT_WORLD.meta.alt_titles).toContain('Сердце Мира');
    expect(DEFAULT_WORLD.biomes).toHaveLength(5);
    expect(DEFAULT_WORLD.characters).toHaveLength(5);
    expect(DEFAULT_WORLD.lore).toHaveLength(8);
    expect(DEFAULT_WORLD.stats).toEqual({
      biomes: 5,
      characters: 5,
      lore: 8,
      shards: 5,
    });
  });
});
