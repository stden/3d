import type * as THREE from 'three';

export interface ColliderCylinder {
  x: number;
  z: number;
  minY: number;
  maxY: number;
  radius: number;
}

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  standable: boolean;
}

export type ObjectiveKind = 'shrine' | 'spire' | 'beacon' | 'anchor';

export interface BiomeQuestObjective {
  id: string;
  biomeId: string;
  label: string;
  kind: ObjectiveKind;
  position: THREE.Vector3;
  activated: boolean;
  mesh: THREE.Group;
  coreMesh: THREE.Mesh;
  beaconLight: THREE.PointLight;
}

export type EnemyArchetype = 'scout' | 'caster' | 'commander';
export type EnemyState = 'patrol' | 'chase' | 'windup' | 'attack' | 'stagger' | 'dead';

export interface EnemyEntity {
  id: string;
  biomeId: string;
  archetype: EnemyArchetype;
  name: string;
  isBoss: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  hp: number;
  maxHp: number;
  state: EnemyState;
  stateTimer: number;
  homePos: THREE.Vector3;
  patrolAngle: number;
  attackCooldown: number;
  hitFlashTimer: number;
  aggroRange: number;
  attackRange: number;
  moveSpeed: number;
  damage: number;
  mesh: THREE.Group;
  telegraphRing: THREE.Mesh;
}

export interface ProjectileEntity {
  fromPlayer: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
  damage: number;
  life: number;
  mesh: THREE.Mesh;
}

export interface HealthOrbEntity {
  position: THREE.Vector3;
  value: number;
  life: number;
  mesh: THREE.Mesh;
}

export interface MinimapMarker {
  x: number;
  z: number;
  kind: 'portal' | 'npc' | 'objective' | 'enemy' | 'shard';
  active?: boolean;
}

export interface EngineHudState {
  biomeId: string;
  biomeName: string;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  shardsCollected: number;
  totalShards: number;
  questTitle: string;
  questProgressText: string;
  pulseCooldownRatio: number;
  dashCooldownRatio: number;
  sparkCooldownRatio: number;
  bossName: string | null;
  bossHp: number;
  bossMaxHp: number;
  interactPrompt: string | null;
  fps: number;
  playerRelX: number;
  playerRelZ: number;
  playerYaw: number;
  islandRadius: number;
  minimapMarkers: MinimapMarker[];
}

export interface SavedProgress {
  collectedShards: string[];
  completedObjectives: string[];
  activeBiomeId: string;
  activeTitle: string;
}
