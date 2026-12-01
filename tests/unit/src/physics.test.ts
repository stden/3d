import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  GRAVITY,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  sampleIslandHeight,
  stepCharacterPhysics,
  type IslandColliders,
  type PhysicsCharacterState,
} from '../../../src/engine/physics';

function makeColliders(overrides: Partial<IslandColliders> = {}): IslandColliders {
  return {
    biomeId: 'temple',
    center: new THREE.Vector3(0, 0, 0),
    radius: 20,
    cylinders: [],
    boxes: [],
    spawnPoint: new THREE.Vector3(0, 1, 8),
    ...overrides,
  };
}

function makeState(overrides: Partial<PhysicsCharacterState> = {}): PhysicsCharacterState {
  return {
    position: new THREE.Vector3(0, 0, 0),
    velocity: new THREE.Vector3(0, 0, 0),
    grounded: true,
    coyoteTimer: 0.13,
    jumpBufferTimer: 0,
    dashTimer: 0,
    dashDir: new THREE.Vector3(0, 0, -1),
    ...overrides,
  };
}

describe('src/engine/physics', () => {
  it('samples island height across all biomes, radial rings, and fallback', () => {
    // temple
    expect(sampleIslandHeight('temple', 1, 1)).toBeCloseTo(0.95);
    expect(sampleIslandHeight('temple', 4.5, 0)).toBeCloseTo(0.48);
    expect(sampleIslandHeight('temple', 8, 2)).toBeCloseTo(Math.sin(2) * Math.cos(0.5) * 0.14);

    // emerald-wilds (inside & outside r < 4.5)
    expect(sampleIslandHeight('emerald-wilds', 1, 0)).toBeGreaterThan(0.5);
    expect(sampleIslandHeight('emerald-wilds', 8, 0)).toBeCloseTo(Math.sin(8 * 0.24) * 0.55);

    // wind-archipelago
    expect(sampleIslandHeight('wind-archipelago', 3, 2)).toBeCloseTo(
      Math.sin(3 * 0.18 + 0.5) * Math.cos(2 * 0.18) * 0.32,
    );

    // sunken-echo (inside & outside r < 5.2)
    expect(sampleIslandHeight('sunken-echo', 1, 1)).toBeCloseTo(0.38);
    expect(sampleIslandHeight('sunken-echo', 8, 2)).toBeCloseTo(Math.cos(2.4) * Math.sin(0.6) * 0.18);

    // ash-citadel (r < 5.0, r < 8.5, outer)
    expect(sampleIslandHeight('ash-citadel', 1, 1)).toBeCloseTo(1.1);
    expect(sampleIslandHeight('ash-citadel', 6.5, 0)).toBeCloseTo(0.55);
    expect(sampleIslandHeight('ash-citadel', 10, 0)).toBeCloseTo(Math.sin(2) * 0.22);

    // default fallback
    expect(sampleIslandHeight('unknown-biome', 3, 4)).toBe(0);
  });

  it('handles dash, sprint, walk, coyote jump, jump buffer, terminal velocity, and fall respawn', () => {
    const onFall = vi.fn();
    const colliders = makeColliders({ biomeId: 'unknown' });

    // Dash override
    const dashState = makeState({ dashTimer: 0.2, dashDir: new THREE.Vector3(1, 0, 0) });
    stepCharacterPhysics(dashState, new THREE.Vector3(0, 0, 1), false, false, colliders, 1 / 60, onFall);
    expect(dashState.velocity.x).toBeCloseTo(16.5);

    // Normal sprint & walk & jump trigger
    const jumpState = makeState({ grounded: true, coyoteTimer: 0.1 });
    const res = stepCharacterPhysics(jumpState, new THREE.Vector3(1, 0, 0), true, true, colliders, 1 / 60, onFall);
    expect(res.jumped).toBe(true);
    expect(jumpState.grounded).toBe(false);
    expect(jumpState.velocity.y).toBeCloseTo(10.8 + GRAVITY / 60);

    // Terminal velocity clamp while airborne
    const fallState = makeState({
      grounded: false,
      coyoteTimer: 0,
      position: new THREE.Vector3(0, 50, 0),
      velocity: new THREE.Vector3(0, -30, 0),
    });
    stepCharacterPhysics(fallState, new THREE.Vector3(0, 0, 0), false, false, colliders, 0.1, onFall);
    expect(fallState.velocity.y).toBe(-28);

    // Soft perimeter clamp when walking past island radius + 0.4 while still near surface
    const rimState = makeState({
      grounded: false,
      position: new THREE.Vector3(colliders.radius + 0.8, 0, 0),
      velocity: new THREE.Vector3(0, 0, 0),
    });
    stepCharacterPhysics(rimState, new THREE.Vector3(), false, false, colliders, 0.016, onFall);
    expect(Math.hypot(rimState.position.x, rimState.position.z)).toBeCloseTo(colliders.radius + 0.4);

    // Falling below center.y - 9.5 past radius + 1.2 triggers penalty & spawn reset
    const voidState = makeState({
      grounded: false,
      coyoteTimer: 0,
      position: new THREE.Vector3(30, -13, 0),
      velocity: new THREE.Vector3(0, -5, 0),
    });
    stepCharacterPhysics(voidState, new THREE.Vector3(), false, false, colliders, 0.05, onFall);
    expect(onFall).toHaveBeenCalledOnce();
    expect(voidState.position.equals(colliders.spawnPoint)).toBe(true);
    expect(voidState.grounded).toBe(true);
  });

  it('resolves cylinder collisions (vertical bounds skip, exact center zero-dist fallback, inward velocity cancellation)', () => {
    const onFall = vi.fn();
    const colliders = makeColliders({
      biomeId: 'unknown',
      cylinders: [
        // Out of vertical range -> skipped
        { x: 0, z: 0, radius: 1, minY: 10, maxY: 20 },
        // Within vertical range but far away horizontally (distSq >= minDist * minDist -> skipped)
        { x: 10, z: 10, radius: 1, minY: -2, maxY: 5 },
        // Normal pushout + inward velocity zeroing
        { x: 0, z: 0, radius: 1, minY: -2, maxY: 5 },
      ],
    });

    // Exact cylinder center (dx=0, dz=0) triggers `|| 0.0001` fallback
    const sZero = makeState({
      position: new THREE.Vector3(0, 0, 0),
      velocity: new THREE.Vector3(0, 0, 0),
    });
    stepCharacterPhysics(sZero, new THREE.Vector3(), false, false, colliders, 0.016, onFall);
    expect(sZero.position.x).toBe(0);
    expect(sZero.position.z).toBe(0);

    // Inward velocity (vn < 0) gets cancelled along collision normal
    const s1 = makeState({
      position: new THREE.Vector3(1.0, 0, 0),
      velocity: new THREE.Vector3(-4, 0, 0),
    });
    stepCharacterPhysics(s1, new THREE.Vector3(-1, 0, 0), false, false, colliders, 0.016, onFall);
    expect(s1.velocity.x).toBeGreaterThanOrEqual(-0.001);
    expect(Math.hypot(s1.position.x, s1.position.z)).toBeGreaterThanOrEqual(1 + PLAYER_RADIUS - 0.05);

    // Moving away from cylinder (vn >= 0 branch)
    const s2 = makeState({
      position: new THREE.Vector3(1.1, 0, 0),
      velocity: new THREE.Vector3(5, 0, 0),
    });
    stepCharacterPhysics(s2, new THREE.Vector3(1, 0, 0), false, false, colliders, 0.016, onFall);
    expect(s2.position.x).toBeGreaterThanOrEqual(1 + PLAYER_RADIUS);
  });

  it('resolves box collisions: standable top landing vs non-supporting & all 4 horizontal pushout faces', () => {
    const onFall = vi.fn();

    // Standable box landing when player was just above maxY + non-intersecting distant box + lower overlapping box (`maxY > supportY` false)
    const distantBox = { minX: 40, maxX: 42, minY: 0, maxY: 2, minZ: 40, maxZ: 42, standable: true };
    const boxTop = { minX: -2, maxX: 2, minY: 0, maxY: 2.04, minZ: -2, maxZ: 2, standable: true };
    const boxLower = { minX: -2, maxX: 2, minY: 0, maxY: 2.0, minZ: -2, maxZ: 2, standable: true };
    const standState = makeState({
      position: new THREE.Vector3(0, 2.05, 0),
      velocity: new THREE.Vector3(0, -1, 0),
      grounded: false,
    });
    stepCharacterPhysics(
      standState,
      new THREE.Vector3(),
      false,
      false,
      makeColliders({ biomeId: 'unknown', boxes: [distantBox, boxTop, boxLower] }),
      0.016,
      onFall,
    );
    expect(standState.position.y).toBe(2.04);
    expect(standState.grounded).toBe(true);

    // Side pushouts: left, right, front, back, plus vertical non-intersection skip
    const tallBox = { minX: -1, maxX: 1, minY: 0, maxY: 4, minZ: -1, maxZ: 1, standable: false };
    const cases: Array<[number, number, string]> = [
      [-1 - PLAYER_RADIUS + 0.1, 0, 'penLeft'],
      [1 + PLAYER_RADIUS - 0.1, 0, 'penRight'],
      [0, -1 - PLAYER_RADIUS + 0.1, 'penFront'],
      [0, 1 + PLAYER_RADIUS - 0.1, 'penBack'],
    ];
    for (const [px, pz, label] of cases) {
      const st = makeState({
        position: new THREE.Vector3(px, 1, pz),
        velocity: new THREE.Vector3(-px, 0, -pz),
        grounded: false,
      });
      stepCharacterPhysics(
        st,
        new THREE.Vector3(),
        false,
        false,
        makeColliders({ biomeId: 'unknown', boxes: [tallBox] }),
        0.016,
        onFall,
      );
      if (label === 'penLeft') expect(st.position.x).toBeCloseTo(-1 - PLAYER_RADIUS, 0);
      if (label === 'penRight') expect(st.position.x).toBeCloseTo(1 + PLAYER_RADIUS, 0);
      if (label === 'penFront') expect(st.position.z).toBeCloseTo(-1 - PLAYER_RADIUS, 0);
      if (label === 'penBack') expect(st.position.z).toBeCloseTo(1 + PLAYER_RADIUS, 0);
    }

    // Above box (no vertical intersection -> side pushout skipped)
    const highBox = { minX: -1, maxX: 1, minY: 0, maxY: 1, minZ: -1, maxZ: 1, standable: false };
    const aboveState = makeState({
      position: new THREE.Vector3(0, PLAYER_HEIGHT + 5, 0),
      velocity: new THREE.Vector3(0, 0, 0),
      grounded: false,
    });
    stepCharacterPhysics(
      aboveState,
      new THREE.Vector3(),
      false,
      false,
      makeColliders({ biomeId: 'unknown', boxes: [highBox] }),
      0.016,
      onFall,
    );
    expect(aboveState.position.x).toBe(0);
  });
});
