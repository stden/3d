import * as THREE from 'three';
import { Bench } from 'tinybench';
import {
  FIXED_DT,
  sampleIslandHeight,
  stepCharacterPhysics,
  type IslandColliders,
  type PhysicsCharacterState,
} from '../src/engine/physics';

export interface BenchResultRow {
  suite: string;
  name: string;
  opsPerSec: number;
  meanUs: number;
  p99Us: number;
  samples: number;
  budgetUs: number;
  passed: boolean;
}

const BIOME_IDS = ['temple', 'emerald-wilds', 'wind-archipelago', 'sunken-echo', 'ash-citadel'];

function createFixtureColliders(): IslandColliders {
  const cylinders = Array.from({ length: 18 }, (_, i) => {
    const angle = (i / 18) * Math.PI * 2;
    const radius = 8 + (i % 3) * 3.5;
    return {
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      minY: 0,
      maxY: 5,
      radius: 0.55,
    };
  });

  const boxes = [
    { minX: -7.4, maxX: -3.6, minY: 0.6, maxY: 1.35, minZ: 1.6, maxZ: 5.4, standable: true },
    { minX: -8.1, maxX: -4.3, minY: 1.7, maxY: 2.45, minZ: -5.4, maxZ: -1.6, standable: true },
    { minX: -2.2, maxX: 2.2, minY: 2.65, maxY: 3.4, minZ: -9.3, maxZ: -5.1, standable: true },
    { minX: 4.3, maxX: 8.5, minY: 3.45, maxY: 4.2, minZ: -5.7, maxZ: -1.5, standable: true },
  ];

  return {
    biomeId: 'wind-archipelago',
    center: new THREE.Vector3(0, 0, 0),
    radius: 20,
    cylinders,
    boxes,
    spawnPoint: new THREE.Vector3(0, 0, 8.8),
  };
}

export async function runPhysicsBenchmarks(): Promise<BenchResultRow[]> {
  const colliders = createFixtureColliders();
  const moveDir = new THREE.Vector3(0.7, 0, -0.7).normalize();
  const state: PhysicsCharacterState = {
    position: new THREE.Vector3(0, 0, 8),
    velocity: new THREE.Vector3(0, 0, 0),
    grounded: true,
    coyoteTimer: 0.13,
    jumpBufferTimer: 0,
    dashTimer: 0,
    dashDir: new THREE.Vector3(0, 0, -1),
  };

  let sink = 0;
  const noop = () => {};

  const budgetsUs: Record<string, number> = {
    'sampleIslandHeight (5 biomes)': 25,
    'stepCharacterPhysics (1 tick, 22 colliders)': 120,
    'stepCharacterPhysics (60 ticks = 1s run+jump)': 4_000,
  };

  const bench = new Bench({ time: 300, warmupTime: 80 });

  bench.add('sampleIslandHeight (5 biomes)', () => {
    for (let i = 0; i < BIOME_IDS.length; i++) {
      sink += sampleIslandHeight(BIOME_IDS[i], (i - 2) * 2.1, i * 1.4 - 3);
    }
  });

  bench.add('stepCharacterPhysics (1 tick, 22 colliders)', () => {
    state.position.set(0, 0, 8);
    state.velocity.set(0, 0, 0);
    state.grounded = true;
    stepCharacterPhysics(state, moveDir, true, false, colliders, FIXED_DT, noop);
    sink += state.position.x;
  });

  bench.add('stepCharacterPhysics (60 ticks = 1s run+jump)', () => {
    state.position.set(0, 0, 8);
    state.velocity.set(0, 0, 0);
    state.grounded = true;
    for (let tick = 0; tick < 60; tick++) {
      stepCharacterPhysics(state, moveDir, tick > 20, tick === 5, colliders, FIXED_DT, noop);
    }
    sink += state.position.z;
  });

  await bench.run();

  if (!Number.isFinite(sink)) {
    throw new Error('Benchmark produced non-finite value');
  }

  return bench.tasks.map((task) => {
    const res = task.result;
    if (res.state !== 'completed') {
      throw new Error(`Physics benchmark "${task.name}" did not complete: ${res.state}`);
    }
    const meanUs = res.latency.mean * 1000;
    const p99Us = res.latency.p99 * 1000;
    const budgetUs = budgetsUs[task.name] ?? 5_000;
    return {
      suite: 'physics',
      name: task.name,
      opsPerSec: res.throughput.mean,
      meanUs,
      p99Us,
      samples: res.latency.samplesCount,
      budgetUs,
      passed: meanUs <= budgetUs,
    };
  });
}
