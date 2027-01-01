import * as THREE from 'three';
import type { ColliderBox, ColliderCylinder } from './types';

export const FIXED_DT = 1 / 60;
export const GRAVITY = -26;
export const PLAYER_RADIUS = 0.55;
export const PLAYER_HEIGHT = 1.8;

export interface IslandColliders {
  biomeId: string;
  center: THREE.Vector3;
  radius: number;
  cylinders: ColliderCylinder[];
  boxes: ColliderBox[];
  spawnPoint: THREE.Vector3;
}

export function sampleIslandHeight(biomeId: string, localX: number, localZ: number): number {
  const r = Math.hypot(localX, localZ);
  switch (biomeId) {
    case 'temple': {
      // Stepped stone sanctuary altar in center, gentle courtyard mound outside
      if (r < 3.6) return 0.95;
      if (r < 6.0) return 0.48;
      return Math.sin(localX * 0.25) * Math.cos(localZ * 0.25) * 0.14;
    }
    case 'emerald-wilds': {
      const hill = Math.sin(localX * 0.24) * Math.cos(localZ * 0.22) * 0.55;
      const centerRise = r < 4.5 ? (4.5 - r) * 0.14 : 0;
      return hill + centerRise;
    }
    case 'wind-archipelago': {
      return Math.sin(localX * 0.18 + 0.5) * Math.cos(localZ * 0.18) * 0.32;
    }
    case 'sunken-echo': {
      if (r < 5.2) return 0.38;
      return Math.cos(localX * 0.3) * Math.sin(localZ * 0.3) * 0.18;
    }
    case 'ash-citadel': {
      if (r < 5.0) return 1.1;
      if (r < 8.5) return 0.55;
      return Math.sin(localX * 0.2) * 0.22;
    }
    default:
      return 0;
  }
}

export interface PhysicsCharacterState {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  dashTimer: number;
  dashDir: THREE.Vector3;
}

export function stepCharacterPhysics(
  state: PhysicsCharacterState,
  moveDirWorld: THREE.Vector3,
  sprinting: boolean,
  wantsJump: boolean,
  colliders: IslandColliders,
  dt: number,
  onFallPenalty: () => void,
): { jumped: boolean } {
  let jumped = false;

  if (wantsJump) {
    state.jumpBufferTimer = 0.14;
  } else {
    state.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - dt);
  }

  if (state.grounded) {
    state.coyoteTimer = 0.13;
  } else {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
  }

  // Horizontal movement
  if (state.dashTimer > 0) {
    state.dashTimer = Math.max(0, state.dashTimer - dt);
    state.velocity.x = state.dashDir.x * 16.5;
    state.velocity.z = state.dashDir.z * 16.5;
  } else {
    const targetSpeed = sprinting ? 10.6 : 7.4;
    const targetVx = moveDirWorld.x * targetSpeed;
    const targetVz = moveDirWorld.z * targetSpeed;
    const accel = state.grounded ? 16 : 7.5;
    const factor = Math.min(1, accel * dt);
    state.velocity.x = THREE.MathUtils.lerp(state.velocity.x, targetVx, factor);
    state.velocity.z = THREE.MathUtils.lerp(state.velocity.z, targetVz, factor);
  }

  // Jump with coyote time & buffer
  if (state.jumpBufferTimer > 0 && state.coyoteTimer > 0) {
    state.velocity.y = 10.8;
    state.grounded = false;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    jumped = true;
  }

  // Gravity
  state.velocity.y += GRAVITY * dt;
  if (state.velocity.y < -28) state.velocity.y = -28;

  const prevY = state.position.y;
  state.position.addScaledVector(state.velocity, dt);

  // Cylinder colliders (trees, pillars, lampposts, NPC pedestals, altars)
  for (const cyl of colliders.cylinders) {
    if (state.position.y > cyl.maxY || state.position.y + PLAYER_HEIGHT < cyl.minY) continue;
    const dx = state.position.x - cyl.x;
    const dz = state.position.z - cyl.z;
    const distSq = dx * dx + dz * dz;
    const minDist = cyl.radius + PLAYER_RADIUS;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq) || 0.0001;
      const nx = dx / dist;
      const nz = dz / dist;
      state.position.x = cyl.x + nx * minDist;
      state.position.z = cyl.z + nz * minDist;
      const vn = state.velocity.x * nx + state.velocity.z * nz;
      if (vn < 0) {
        state.velocity.x -= vn * nx;
        state.velocity.z -= vn * nz;
      }
    }
  }

  // Box colliders (floating stone platforms & walls)
  let supportY = -Infinity;
  const relX = state.position.x - colliders.center.x;
  const relZ = state.position.z - colliders.center.z;
  const distFromCenter = Math.hypot(relX, relZ);

  if (distFromCenter <= colliders.radius) {
    supportY = colliders.center.y + sampleIslandHeight(colliders.biomeId, relX, relZ);
  }

  for (const box of colliders.boxes) {
    const insideXZ =
      state.position.x + PLAYER_RADIUS > box.minX &&
      state.position.x - PLAYER_RADIUS < box.maxX &&
      state.position.z + PLAYER_RADIUS > box.minZ &&
      state.position.z - PLAYER_RADIUS < box.maxZ;

    if (!insideXZ) continue;

    // Stand on top if falling or already above top
    if (
      box.standable &&
      prevY >= box.maxY - 0.35 &&
      state.position.y <= box.maxY + 0.08 &&
      state.velocity.y <= 0.5
    ) {
      if (box.maxY > supportY) {
        supportY = box.maxY;
      }
      continue;
    }

    // Side pushout if intersecting vertically
    if (state.position.y < box.maxY - 0.15 && state.position.y + PLAYER_HEIGHT > box.minY) {
      const penLeft = state.position.x + PLAYER_RADIUS - box.minX;
      const penRight = box.maxX - (state.position.x - PLAYER_RADIUS);
      const penFront = state.position.z + PLAYER_RADIUS - box.minZ;
      const penBack = box.maxZ - (state.position.z - PLAYER_RADIUS);
      const minPen = Math.min(penLeft, penRight, penFront, penBack);
      if (minPen === penLeft) {
        state.position.x -= penLeft;
        state.velocity.x = Math.min(0, state.velocity.x);
      } else if (minPen === penRight) {
        state.position.x += penRight;
        state.velocity.x = Math.max(0, state.velocity.x);
      } else if (minPen === penFront) {
        state.position.z -= penFront;
        state.velocity.z = Math.min(0, state.velocity.z);
      } else {
        state.position.z += penBack;
        state.velocity.z = Math.max(0, state.velocity.z);
      }
    }
  }

  if (state.position.y <= supportY + 0.04 && state.velocity.y <= 0.2) {
    state.position.y = supportY;
    state.velocity.y = 0;
    state.grounded = true;
  } else {
    state.grounded = false;
  }

  // Soft boundary guard: keep inside island perimeter with slight ledge forgiveness, respawn if fallen off void
  if (
    distFromCenter > colliders.radius + 1.2 &&
    !state.grounded &&
    state.position.y < colliders.center.y - 9.5
  ) {
    state.position.copy(colliders.spawnPoint);
    state.velocity.set(0, 0, 0);
    state.grounded = true;
    onFallPenalty();
  } else if (distFromCenter > colliders.radius + 0.4 && state.position.y >= colliders.center.y - 0.6) {
    const scale = (colliders.radius + 0.4) / distFromCenter;
    state.position.x = colliders.center.x + relX * scale;
    state.position.z = colliders.center.z + relZ * scale;
  }

  return { jumped };
}
