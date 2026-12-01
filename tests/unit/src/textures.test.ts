// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  createGlowSpriteTexture,
  createGroundTexture,
  createSignpostLabelTexture,
  createSkyDomeTexture,
  createStoneTexture,
  createWoodTexture,
} from '../../../src/engine/textures';
import { installCanvas2dMock } from '../helpers/canvasWebglMocks';

describe('src/engine/textures', () => {
  it('generates procedural CanvasTexture pairs with 2D context for all biomes and helpers', () => {
    installCanvas2dMock(true);

    for (const biomeId of [
      'temple',
      'emerald-wilds',
      'wind-archipelago',
      'sunken-echo',
      'ash-citadel',
      'fallback-unknown',
    ]) {
      const pair = createGroundTexture(biomeId);
      expect(pair.map).toBeTruthy();
      expect(pair.roughnessMap).toBeTruthy();
    }

    expect(createWoodTexture()).toBeTruthy();
    expect(createStoneTexture()).toBeTruthy();
    expect(createSkyDomeTexture()).toBeTruthy();
    expect(createGlowSpriteTexture().version).toBeGreaterThan(0);
    expect(createSignpostLabelTexture('Изумрудные Дебри')).toBeTruthy();
  });

  it('handles null 2D canvas context gracefully in all texture builders', () => {
    installCanvas2dMock(false);
    expect(createGroundTexture('temple').map).toBeTruthy();
    expect(createStoneTexture()).toBeTruthy();
    expect(createWoodTexture()).toBeTruthy();
    expect(createSkyDomeTexture()).toBeTruthy();
    expect(createGlowSpriteTexture()).toBeTruthy();
    expect(createSignpostLabelTexture('Тест')).toBeTruthy();
  });
});
