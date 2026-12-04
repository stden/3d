import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  FIXED_DT,
  GRAVITY,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  sampleIslandHeight,
  stepCharacterPhysics,
  type IslandColliders,
  type PhysicsCharacterState,
} from '../../src/engine/physics';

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
    position: new THREE.Vector3(0, 2, 0),
    velocity: new THREE.Vector3(0, 0, 0),
    grounded: true,
    coyoteTimer: 0.13,
    jumpBufferTimer: 0,
    dashTimer: 0,
    dashDir: new THREE.Vector3(0, 0, -1),
    ...overrides,
  };
}

describe('src/engine/physics.ts', () => {
  it('sampleIslandHeight evaluates all biome heightmaps across radii and unknown fallback', () => {
    expect(FIXED_DT).toBeCloseTo(1 / 60);
    expect(GRAVITY).toBe(-26);
    expect(PLAYER_RADIUS).toBe(0.55);
    expect(PLAYER_HEIGHT).toBe(1.8);

    // temple
    expect(sampleIslandHeight('temple', 1, 1)).toBe(0.95);
    expect(sampleIslandHeight('temple', 4.5, 0)).toBe(0.48);
    expect(sampleIslandHeight('temple', 8, 8)).toBeCloseTo(Math.sin(2) * Math.cos(2) * 0.14);

    // emerald-wilds (inside and outside 4.5 radius)
    expect(sampleIslandHeight('emerald-wilds', 2, 0)).toBeGreaterThan(0);
    expect(sampleIslandHeight('emerald-wilds', 8, 4)).toBeCloseTo(
      Math.sin(8 * 0.24) * Math.cos(4 * 0.22) * 0.55,
    );

    // wind-archipelago
    expect(sampleIslandHeight('wind-archipelago', 3, 2)).toBeCloseTo(
      Math.sin(3 * 0.18 + 0.5) * Math.cos(2 * 0.18) * 0.32,
    );

    // sunken-echo (inside and outside 5.2 radius)
    expect(sampleIslandHeight('sunken-echo', 1, 1)).toBe(0.38);
    expect(sampleIslandHeight('sunken-echo', 7, 3)).toBeCloseTo(Math.cos(2.1) * Math.sin(0.9) * 0.18);

    // ash-citadel (core, mid ring, outer ring)
    expect(sampleIslandHeight('ash-citadel', 2, 1)).toBe(1.1);
    expect(sampleIslandHeight('ash-citadel', 6, 0)).toBe(0.55);
    expect(sampleIslandHeight('ash-citadel', 10, 0)).toBeCloseTo(Math.sin(2) * 0.22);

    // default fallback
    expect(sampleIslandHeight('unknown-biome', 4, 4)).toBe(0);
  });

  it('handles walking, sprinting, dashing, jumping with coyote time, and gravity clamping', () => {
    const onFall = vi.fn();
    const colliders = makeColliders({ biomeId: 'unknown-flat' });

    // Grounded walk & jump
    const s1 = makeState({ position: new THREE.Vector3(0, 0, 0), grounded: true });
    const res1 = stepCharacterPhysics(
      s1,
      new THREE.Vector3(1, 0, 0),
      true,
      true,
      colliders,
      FIXED_DT,
      onFall,
    );
    expect(res1.jumped).toBe(true);
    expect(s1.velocity.y).toBeGreaterThan(10);
    expect(s1.grounded).toBe(false);

    // Dash velocity & airborne walk deceleration + terminal velocity clamp (-28)
    const s2 = makeState({
      position: new THREE.Vector3(0, 20, 0),
      grounded: false,
      coyoteTimer: 0,
      dashTimer: 0.1,
      dashDir: new THREE.Vector3(0, 0, 1),
      velocity: new THREE.Vector3(0, -29, 0),
    });
    const res2 = stepCharacterPhysics(
      s2,
      new THREE.Vector3(0, 0, 0),
      false,
      false,
      colliders,
      FIXED_DT,
      onFall,
    );
    expect(res2.jumped).toBe(false);
    expect(s2.velocity.z).toBeCloseTo(16.5);
    expect(s2.velocity.y).toBe(-28);

    // Airborne without dash & without jump
    const s3 = makeState({
      position: new THREE.Vector3(0, 5, 0),
      grounded: false,
      coyoteTimer: 0,
    });
    stepCharacterPhysics(s3, new THREE.Vector3(1, 0, 0), false, false, colliders, FIXED_DT, onFall);
    expect(s3.velocity.x).toBeGreaterThan(0);
    expect(onFall).not.toHaveBeenCalled();
  });

  it('resolves cylinder collisions (skip Y bounds, zero center dist, inward & outward velocity)', () => {
    const onFall = vi.fn();
    const colliders = makeColliders({
      biomeId: 'unknown-flat',
      cylinders: [
        { x: 0, z: 0, minY: 10, maxY: 12, radius: 1 }, // above player
        { x: 0, z: 0, minY: -10, maxY: -5, radius: 1 }, // below player
        { x: 10, z: 10, minY: 0, maxY: 4, radius: 1 }, // far XZ
        { x: 0, z: 0, minY: 0, maxY: 4, radius: 1 }, // exact overlap at (0,0) -> dist===0 fallback
        { x: 4, z: 0, minY: 0, maxY: 4, radius: 1 }, // off-center moving inward (vn < 0)
        { x: -4, z: 0, minY: 0, maxY: 4, radius: 1 }, // off-center moving outward (vn >= 0)
      ],
    });

    // Exact center (0,0) -> dist===0 fallback keeps finite position at cylinder center
    const sExact = makeState({ position: new THREE.Vector3(0, 1, 0) });
    stepCharacterPhysics(sExact, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sExact.position.x).toBe(0);
    expect(sExact.position.z).toBe(0);

    // Moving inward vs cylinder at (4,0) -> zeroes inward normal component
    const sIn = makeState({
      position: new THREE.Vector3(4.5, 1, 0),
      velocity: new THREE.Vector3(-5, 0, 0),
    });
    stepCharacterPhysics(sIn, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sIn.position.x).toBeCloseTo(4 + 1 + PLAYER_RADIUS);
    expect(sIn.velocity.x).toBeCloseTo(0);

    // Moving outward vs cylinder at (-4,0) -> preserves velocity (only ground drag lerp applies)
    const sOut = makeState({
      position: new THREE.Vector3(-4.5, 1, 0),
      velocity: new THREE.Vector3(-5, 0, 0),
    });
    stepCharacterPhysics(sOut, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sOut.position.x).toBeCloseTo(-4 - 1 - PLAYER_RADIUS);
    expect(sOut.velocity.x).toBeCloseTo(-5 * (1 - 16 * FIXED_DT));
  });

  it('resolves box colliders (standable top, higher & lower supportY, and 4 side pushouts)', () => {
    const onFall = vi.fn();
    const standBox = { minX: -2, maxX: 2, minY: 0, maxY: 2.5, minZ: -2, maxZ: 2, standable: true };
    const lowStandBox = { minX: -2, maxX: 2, minY: 0, maxY: 0.9, minZ: -2, maxZ: 2, standable: true };
    const wallBox = { minX: 4, maxX: 8, minY: 0, maxY: 5, minZ: -2, maxZ: 2, standable: false };
    const highBox = { minX: -1, maxX: 1, minY: 10, maxY: 12, minZ: -1, maxZ: 1, standable: false };

    const colliders = makeColliders({
      biomeId: 'temple',
      boxes: [standBox, lowStandBox, wallBox, highBox],
    });

    // Standing on top of standBox (box.maxY > supportY)
    const sTop = makeState({
      position: new THREE.Vector3(0, 2.52, 0),
      velocity: new THREE.Vector3(0, -0.1, 0),
    });
    stepCharacterPhysics(sTop, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sTop.position.y).toBe(2.5);
    expect(sTop.grounded).toBe(true);

    // Standing on temple center terrain (supportY=0.95) above lowStandBox (maxY=0.9 <= supportY)
    const sFloor = makeState({
      position: new THREE.Vector3(0, 0.95, 0),
      velocity: new THREE.Vector3(0, -0.1, 0),
    });
    stepCharacterPhysics(sFloor, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sFloor.position.y).toBe(0.95);

    // Side pushout from all 4 faces of wallBox: [4..8] x [0..5] x [-2..2]
    const sLeft = makeState({ position: new THREE.Vector3(3.6, 1, 0), velocity: new THREE.Vector3(2, 0, 0) });
    stepCharacterPhysics(sLeft, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sLeft.position.x).toBeCloseTo(4 - PLAYER_RADIUS);
    expect(sLeft.velocity.x).toBe(0);

    const sRight = makeState({
      position: new THREE.Vector3(8.4, 1, 0),
      velocity: new THREE.Vector3(-2, 0, 0),
    });
    stepCharacterPhysics(sRight, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sRight.position.x).toBeCloseTo(8 + PLAYER_RADIUS);
    expect(sRight.velocity.x).toBe(0);

    const sFront = makeState({
      position: new THREE.Vector3(6, 1, -2.4),
      velocity: new THREE.Vector3(0, 0, 2),
    });
    stepCharacterPhysics(sFront, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sFront.position.z).toBeCloseTo(-2 - PLAYER_RADIUS);
    expect(sFront.velocity.z).toBe(0);

    const sBack = makeState({
      position: new THREE.Vector3(6, 1, 2.4),
      velocity: new THREE.Vector3(0, 0, -2),
    });
    stepCharacterPhysics(sBack, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sBack.position.z).toBeCloseTo(2 + PLAYER_RADIUS);
    expect(sBack.velocity.z).toBe(0);
  });

  it('enforces perimeter soft clamp and void fall respawn penalty', () => {
    const onFall = vi.fn();
    const colliders = makeColliders({ radius: 20, spawnPoint: new THREE.Vector3(1, 2, 3) });

    // Outside radius near ground -> pushed back to radius + 0.4
    const sEdge = makeState({ position: new THREE.Vector3(22, 0.5, 0), grounded: false });
    stepCharacterPhysics(sEdge, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(Math.hypot(sEdge.position.x, sEdge.position.z)).toBeCloseTo(20.4);
    expect(onFall).not.toHaveBeenCalled();

    // Fallen into void far below -> respawn at spawnPoint and fire penalty
    const sVoid = makeState({
      position: new THREE.Vector3(25, -10, 0),
      velocity: new THREE.Vector3(0, -10, 0),
      grounded: false,
    });
    stepCharacterPhysics(sVoid, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(sVoid.position.toArray()).toEqual([1, 2, 3]);
    expect(sVoid.grounded).toBe(true);
    expect(onFall).toHaveBeenCalledTimes(1);

    // Outside radius at intermediate height (-5): neither void respawn nor soft clamp
    const sMid = makeState({
      position: new THREE.Vector3(22, -5, 0),
      velocity: new THREE.Vector3(0, -1, 0),
      grounded: false,
    });
    stepCharacterPhysics(sMid, new THREE.Vector3(), false, false, colliders, FIXED_DT, onFall);
    expect(onFall).toHaveBeenCalledTimes(1);
    expect(sMid.position.x).toBe(22);
  });
});
