// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGlowSpriteTexture,
  createGroundTexture,
  createHalfTimberTexture,
  createRoofShingleTexture,
  createSignpostLabelTexture,
  createSkyDomeTexture,
  createStoneTexture,
  createTavernSignTexture,
  createWindowTexture,
  createWoodTexture,
} from '../../src/engine/textures';
import { stubCanvas2D } from './helpers/canvasMock';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('src/engine/textures.ts', () => {
  it('generates procedural CanvasTextures for all biomes, fallback biome, and environment surfaces', () => {
    const spy = stubCanvas2D('mock');

    for (const biomeId of [
      'temple',
      'emerald-wilds',
      'wind-archipelago',
      'sunken-echo',
      'ash-citadel',
      'custom-fallback',
    ]) {
      const pair = createGroundTexture(biomeId);
      expect(pair.map).toBeInstanceOf(THREE.CanvasTexture);
      expect(pair.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
      expect(pair.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
      expect(pair.map.wrapS).toBe(THREE.RepeatWrapping);
      expect(pair.map.colorSpace).toBe(THREE.SRGBColorSpace);
    }

    const stone = createStoneTexture();
    const wood = createWoodTexture();
    const halfTimber = createHalfTimberTexture();
    const roof = createRoofShingleTexture();
    const win = createWindowTexture();
    const tavernSign = createTavernSignTexture();
    const sky = createSkyDomeTexture();
    const glow = createGlowSpriteTexture();
    const sign = createSignpostLabelTexture('Изумрудные дебри');

    expect(stone.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(stone.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(wood.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(wood.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(halfTimber.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(halfTimber.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(roof.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(roof.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(win.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(win.emissiveMap.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tavernSign.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(sky.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(glow).toBeInstanceOf(THREE.CanvasTexture);
    expect(sign.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(spy).toHaveBeenCalled();
  });

  it('handles missing or partial CanvasRenderingContext2D gracefully across every texture factory', () => {
    stubCanvas2D('null');
    expect(createGroundTexture('temple').map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createStoneTexture().map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createWoodTexture().map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createHalfTimberTexture().map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createRoofShingleTexture().map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createWindowTexture().map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createTavernSignTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createSkyDomeTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createGlowSpriteTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createSignpostLabelTexture('Test')).toBeInstanceOf(THREE.CanvasTexture);

    // Partial null: only first canvas gets 2D context
    const factories = [
      () => createGroundTexture('temple').roughnessMap,
      () => createStoneTexture().bumpMap,
      () => createWoodTexture().bumpMap,
      () => createHalfTimberTexture().bumpMap,
      () => createRoofShingleTexture().bumpMap,
      () => createWindowTexture().emissiveMap,
    ];
    for (const factory of factories) {
      vi.restoreAllMocks();
      stubCanvas2D((idx) => idx === 0);
      expect(factory()).toBeInstanceOf(THREE.CanvasTexture);
    }

    // Partial null for 3-canvas createGroundTexture: ctx & rctx present, bctx null
    vi.restoreAllMocks();
    stubCanvas2D((idx) => idx < 2);
    expect(createGroundTexture('temple').bumpMap).toBeInstanceOf(THREE.CanvasTexture);
  });
});
