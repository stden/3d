// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WORLD, type BiomeRecord } from '../../../src/data/lore';
import { createGlowSpriteTexture } from '../../../src/engine/textures';
import { buildMedievalWorld } from '../../../src/engine/worldBuilder';
import { installCanvas2dMock } from '../helpers/canvasWebglMocks';

describe('src/engine/worldBuilder', () => {
  it('builds all 5 seeded biome islands with uncollected shards and inactive objectives', () => {
    installCanvas2dMock(true);
    const scene = new THREE.Scene();
    const glowTex = createGlowSpriteTexture();

    const world = buildMedievalWorld(
      scene,
      DEFAULT_WORLD.biomes,
      new Set<string>(),
      new Set<string>(),
      glowTex,
    );

    expect(world.islands.size).toBe(5);
    expect(world.centerShardMeshes).toHaveLength(5);
    expect(world.meteors).toHaveLength(8);
    expect(world.treeCanopies).toHaveLength(6);
    expect(world.companionWisps).toHaveLength(2);
    expect(world.heroRig.root).toBeTruthy();

    const temple = world.islands.get('temple');
    expect(temple?.portals).toHaveLength(4);
    expect(temple?.shardGroup.visible).toBe(true);
    expect(temple?.enemies).toHaveLength(2);

    const wind = world.islands.get('wind-archipelago');
    expect(wind?.colliders.boxes).toHaveLength(4);
    expect(wind?.objectives.every((o) => !o.activated)).toBe(true);

    const echo = world.islands.get('sunken-echo');
    expect(echo?.objectives).toHaveLength(3);
    expect(echo?.enemies.some((e) => e.isBoss)).toBe(true);

    const ash = world.islands.get('ash-citadel');
    expect(ash?.objectives).toHaveLength(2);
    expect(ash?.enemies.some((e) => e.archetype === 'commander')).toBe(true);
  });

  it('handles completed objectives, collected shards, empty color fallbacks, and dynamic MCP biomes', () => {
    installCanvas2dMock(true);
    const scene = new THREE.Scene();
    const glowTex = createGlowSpriteTexture();

    const customBiomes: BiomeRecord[] = DEFAULT_WORLD.biomes.map((b, idx) =>
      idx === 1
        ? { ...b, accent_hex: '', fog_hex: '' }
        : idx === 4
          ? { ...b, id: 'custom-sanctum', accent_hex: '', fog_hex: '' }
          : b,
    );

    const collectedShards = new Set(['temple', 'wind-archipelago']);
    const completedObjectives = new Set([
      'emerald-shrine-1',
      'wind-spire-1',
      'echo-beacon-1',
      'custom-sanctum-anchor-1',
    ]);

    const world = buildMedievalWorld(scene, customBiomes, collectedShards, completedObjectives, glowTex);
    expect(world.islands.get('temple')?.shardGroup.visible).toBe(false);
    expect(world.islands.get('wind-archipelago')?.shardGroup.visible).toBe(false);
    expect(world.islands.get('emerald-wilds')?.objectives[0].activated).toBe(true);
    expect(world.islands.get('wind-archipelago')?.objectives[0].activated).toBe(true);
    expect(world.islands.get('sunken-echo')?.objectives[0].activated).toBe(true);
    expect(world.islands.get('custom-sanctum')?.objectives[0].activated).toBe(true);
  });
});
