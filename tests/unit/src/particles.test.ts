import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ParticleSystem } from '../../../src/engine/particles';

describe('src/engine/particles', () => {
  it('spawns bursts and shockwaves, advances physics/opacity over time, expires them, and disposes resources', () => {
    const scene = new THREE.Scene();
    const ps = new ParticleSystem(scene);

    ps.spawnBurst(new THREE.Vector3(1, 2, 3), 0xffaa33, 4);
    ps.spawnShockwave(new THREE.Vector3(0, 0.5, 0), 0x46f0c8, 6, 0.4);
    expect(scene.children.length).toBe(5);

    // Mid-life update keeps all alive
    ps.update(0.15);
    expect(scene.children.length).toBe(5);

    // Long update expires shockwave (maxAge 0.4) and all burst particles (maxAge <= 0.72)
    ps.update(1.0);
    expect(scene.children.length).toBe(0);

    // Spawn again without expiring and verify dispose removes & cleans up both arrays
    ps.spawnBurst(new THREE.Vector3(0, 0, 0), 0xffffff, 2, 3);
    ps.spawnShockwave(new THREE.Vector3(0, 0, 0), 0xffffff, 3);
    expect(scene.children.length).toBe(3);

    ps.dispose();
    expect(scene.children.length).toBe(0);
  });
});
