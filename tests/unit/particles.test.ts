import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ParticleSystem } from '../../src/engine/particles';

describe('src/engine/particles.ts', () => {
  it('spawns, updates, expires, and disposes bursts and shockwave rings', () => {
    const scene = new THREE.Scene();
    const sys = new ParticleSystem(scene);

    // Default speed/maxAge and explicit arguments
    sys.spawnBurst(new THREE.Vector3(0, 1, 0), 0x46f0c8, 3);
    sys.spawnShockwave(new THREE.Vector3(0, 0, 0), 0xffcf6b, 4.0);
    expect(scene.children).toHaveLength(4);

    // Partial update (particles & rings still alive)
    sys.update(0.1);
    expect(scene.children).toHaveLength(4);

    // Expire both particles (maxAge <= 0.8) and shockwave (maxAge = 0.45)
    sys.update(1.0);
    expect(scene.children).toHaveLength(0);

    // Spawn again with explicit optional params and call dispose() while active
    sys.spawnBurst(new THREE.Vector3(1, 2, 3), 0xffffff, 2, 8.0);
    sys.spawnShockwave(new THREE.Vector3(1, 0, 3), 0xff0000, 6.0, 0.9);
    expect(scene.children).toHaveLength(3);

    sys.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
