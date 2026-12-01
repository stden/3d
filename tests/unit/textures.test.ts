// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGlowSpriteTexture,
  createGroundTexture,
  createSignpostLabelTexture,
  createSkyDomeTexture,
  createStoneTexture,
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
      expect(pair.map.wrapS).toBe(THREE.RepeatWrapping);
      expect(pair.map.colorSpace).toBe(THREE.SRGBColorSpace);
    }

    const stone = createStoneTexture();
    const wood = createWoodTexture();
    const sky = createSkyDomeTexture();
    const glow = createGlowSpriteTexture();
    const sign = createSignpostLabelTexture('Изумрудные дебри');

    expect(stone.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(wood.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(sky.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(glow).toBeInstanceOf(THREE.CanvasTexture);
    expect(sign.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(spy).toHaveBeenCalled();
  });

  it('handles missing CanvasRenderingContext2D gracefully across every texture factory', () => {
    stubCanvas2D('null');
    expect(createGroundTexture('temple').map).toBeInstanceOf(THREE.CanvasTexture);
    expect(createStoneTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createWoodTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createSkyDomeTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createGlowSpriteTexture()).toBeInstanceOf(THREE.CanvasTexture);
    expect(createSignpostLabelTexture('Test')).toBeInstanceOf(THREE.CanvasTexture);

    // Partial null: colorCanvas has ctx, roughCanvas returns null
    vi.restoreAllMocks();
    stubCanvas2D((idx) => idx === 0);
    expect(createGroundTexture('temple').roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
  });
});
