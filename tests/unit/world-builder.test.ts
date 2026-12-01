// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD } from '../../src/data/lore';
import { createGlowSpriteTexture } from '../../src/engine/textures';
import { buildMedievalWorld } from '../../src/engine/worldBuilder';
import { stubCanvas2D } from './helpers/canvasMock';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('src/engine/worldBuilder.ts', () => {
  it('builds all 5 islands, shrines, beacons, platforms, pillars, signpost, portals, and hero rig', () => {
    stubCanvas2D('mock');
    const scene = new THREE.Scene();
    const glow = createGlowSpriteTexture();

    const built = buildMedievalWorld(
      scene,
      DEFAULT_WORLD.biomes,
      new Set<string>(),
      new Set<string>(),
      glow,
    );

    expect(built.islands.size).toBe(5);
    expect(built.centerShardMeshes).toHaveLength(5);
    expect(built.companionWisps).toHaveLength(2);
    expect(built.meteors).toHaveLength(8);
    expect(built.chimneySmoke).toHaveLength(6);
    expect(built.flickerLights.every((f) => Boolean(f.halo))).toBe(true);

    const temple = built.islands.get('temple')!;
    expect(temple.portals).toHaveLength(4);
    expect(temple.enemies).toHaveLength(2);
    expect(temple.shardGroup.visible).toBe(true);

    const wilds = built.islands.get('emerald-wilds')!;
    expect(wilds.objectives).toHaveLength(3);
    expect(wilds.objectives.every((o) => !o.activated)).toBe(true);

    const wind = built.islands.get('wind-archipelago')!;
    expect(wind.objectives).toHaveLength(3);
    expect(wind.colliders.boxes).toHaveLength(4);

    const echo = built.islands.get('sunken-echo')!;
    expect(echo.objectives).toHaveLength(3);
    expect(echo.enemies.some((e) => e.isBoss)).toBe(true);

    const ash = built.islands.get('ash-citadel')!;
    expect(ash.objectives).toHaveLength(2);
    expect(ash.enemies.some((e) => e.isBoss)).toBe(true);
  });

  it('respects pre-collected shards, activated objectives, and empty hex color fallbacks', () => {
    stubCanvas2D('mock');
    const scene = new THREE.Scene();
    const glow = createGlowSpriteTexture();

    const emptyHexBiomes = DEFAULT_WORLD.biomes.map((b) => ({
      ...b,
      accent_hex: '',
      fog_hex: '',
    }));

    const collected = new Set(emptyHexBiomes.map((b) => b.id));
    const completed = new Set([
      'emerald-shrine-1',
      'wind-spire-1',
      'echo-beacon-1',
      'ash-citadel-anchor-1',
    ]);

    const built = buildMedievalWorld(scene, emptyHexBiomes, collected, completed, glow, 8);

    expect(built.islands.get('temple')!.shardGroup.visible).toBe(false);
    expect(built.islands.get('temple')!.fogColor.getHex()).toBe(0x2b3f5c);
    expect(built.islands.get('emerald-wilds')!.objectives[0].activated).toBe(true);
    expect(built.islands.get('wind-archipelago')!.objectives[0].activated).toBe(true);
    expect(built.islands.get('sunken-echo')!.objectives[0].activated).toBe(true);
    expect(built.islands.get('ash-citadel')!.objectives[0].activated).toBe(true);
  });
});
