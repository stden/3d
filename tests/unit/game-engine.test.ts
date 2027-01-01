// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD } from '../../src/data/lore';
import { stubCanvas2D } from './helpers/canvasMock';

let throwWebGL = false;

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof THREE>();
  class MockWebGLRenderer {
    public shadowMap = { enabled: false, type: 0 };
    public toneMapping = 0;
    public toneMappingExposure = 1;
    public outputColorSpace = '';
    public capabilities = { getMaxAnisotropy: vi.fn(() => 8) };
    constructor() {
      if (throwWebGL) {
        throw new Error('WebGL disabled');
      }
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
  }
  class MockPMREMGenerator {
    fromEquirectangular = vi.fn(() => ({
      texture: new actual.Texture(),
      dispose: vi.fn(),
    }));
    dispose = vi.fn();
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
    PMREMGenerator: MockPMREMGenerator,
  };
});

import { CrystalGameEngine, renderMinimap, type EngineCallbacks } from '../../src/engine/gameEngine';
import type { EngineHudState } from '../../src/engine/types';
import type { BuiltWorld, IslandSceneRecord } from '../../src/engine/worldBuilder';

type EngineInternals = {
  world: BuiltWorld;
  physics: {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    grounded: boolean;
    dashTimer: number;
  };
  hp: number;
  stamina: number;
  invulnTimer: number;
  sparkCooldown: number;
  pulseCooldown: number;
  dashCooldown: number;
  companionFireTimer: number;
  hudEmitTimer: number;
  scene: THREE.Scene;
  activeBiomeId: string;
  timer: THREE.Timer;
  rafId: number | null;
  hurtPlayer: (amount: number) => void;
  damageEnemy: (e: IslandSceneRecord['enemies'][number], amount: number, stagger?: boolean) => void;
  stepSimulation: (dt: number, elapsed: number) => void;
  updateVisualAtmosphere: (dt: number, elapsed: number) => void;
  emitHud: () => void;
  spawnProjectile: (
    fromPlayer: boolean,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    damage: number,
    colorHex: number,
  ) => void;
};

let rafQueue: FrameRequestCallback[] = [];
let nextRafId = 1;

function makeDom() {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const shell = document.createElement('div');
  return { canvas, shell };
}

function makeCallbacks() {
  const hudHistory: EngineHudState[] = [];
  const callbacks: EngineCallbacks = {
    onHudUpdate: vi.fn((hud: EngineHudState) => {
      hudHistory.push(hud);
    }),
    onToast: vi.fn(),
    onDamageFlash: vi.fn(),
    onProgressChanged: vi.fn(),
    onRestorationComplete: vi.fn(),
    onToggleCodex: vi.fn(),
  };
  return { callbacks, hudHistory };
}

function createEngine(
  overrides: {
    biomes?: typeof DEFAULT_WORLD.biomes;
    shards?: string[];
    objectives?: string[];
    initialBiomeId?: string;
  } = {},
) {
  const { canvas, shell } = makeDom();
  const { callbacks, hudHistory } = makeCallbacks();
  const engine = new CrystalGameEngine(
    canvas,
    shell,
    overrides.biomes ?? structuredClone(DEFAULT_WORLD.biomes),
    overrides.shards ?? [],
    overrides.objectives ?? [],
    overrides.initialBiomeId ?? 'temple',
    callbacks,
  );
  const internals = engine as unknown as EngineInternals;
  return { engine, internals, canvas, shell, callbacks, hudHistory };
}

beforeEach(() => {
  throwWebGL = false;
  rafQueue = [];
  nextRafId = 1;
  stubCanvas2D('mock');
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    rafQueue.push(cb);
    return nextRafId++;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('src/engine/gameEngine.ts', () => {
  it('handles WebGL fallback, resize, animation loop ticks, syncWorldData, and dispose without renderer', () => {
    throwWebGL = true;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0 });

    const { engine, internals, shell } = createEngine({ initialBiomeId: 'unknown-biome' });
    expect(shell.classList.contains('webgl-fallback')).toBe(true);
    expect(internals.activeBiomeId).toBe('temple');

    // Run queued animation frames across FPS timer and HUD emit timer thresholds
    vi.spyOn(internals.timer, 'getDelta').mockReturnValue(0.05);
    for (let i = 0; i < 12; i++) {
      const cb = rafQueue.shift()!;
      cb(i * 50);
    }

    // Resize with 0 innerHeight (exercises Math.max(1, h) and null renderer optional chaining)
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 0 });
    window.dispatchEvent(new Event('resize'));

    // Pause stops simulation stepping inside animate
    engine.setPaused(true);
    const pausedCb = rafQueue.shift()!;
    pausedCb(1000);

    // Clear rafId manually too after normal dispose test
    engine.dispose();
    // Second dispose when already disposed & rafId=null
    internals.rafId = null;
    engine.dispose();

    // Also run animate when disposed === true early exit
    const pendingCb = rafQueue.shift();
    pendingCb?.(2000);
  });

  it('covers teleportToBiome, syncWorldData, resetProgress, and minimal/empty biome fallbacks', () => {
    const customBiome = {
      ...DEFAULT_WORLD.biomes[1],
      id: 'custom-realm',
      accent_hex: '',
      fog_hex: '',
    };
    const { engine: miniEngine, callbacks: miniCb } = createEngine({
      biomes: [customBiome],
      initialBiomeId: 'custom-realm',
    });
    // Neither 'missing' nor 'temple' exists -> early return
    miniEngine.teleportToBiome('missing', true);
    expect(miniCb.onToast).not.toHaveBeenCalled();
    miniEngine.dispose();

    const { engine, internals, callbacks } = createEngine();
    // Fallback to temple when unknown target requested
    engine.teleportToBiome('nonexistent', false);
    expect(internals.activeBiomeId).toBe('temple');

    // syncWorldData updating existing biome + empty hex fallback + non-matching biome
    engine.syncWorldData([
      { ...DEFAULT_WORLD.biomes[0], accent_hex: '', fog_hex: '' },
      { ...DEFAULT_WORLD.biomes[1], id: 'not-in-world' },
    ]);
    expect(callbacks.onHudUpdate).toHaveBeenCalled();

    // Clear biomes list via syncWorldData([]) to exercise biome? undefined fallbacks
    engine.syncWorldData([]);
    engine.teleportToBiome('temple', true);

    engine.dispose();
  });

  it('covers keyboard, pointer, wheel input handlers and combat abilities (dash, spark, light pulse)', () => {
    const { engine, internals, canvas, callbacks } = createEngine();

    // KeyDown ignored inside INPUT/TEXTAREA
    const inputEl = document.createElement('input');
    document.body.appendChild(inputEl);
    inputEl.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
    inputEl.remove();

    // Tab / KeyM toggle codex
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
    expect(callbacks.onToggleCodex).toHaveBeenCalledTimes(2);

    // When paused: keyboard ignored and ability triggers no-op
    engine.setPaused(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    engine.requestJump();
    engine.triggerDash();
    engine.triggerSpark();
    engine.triggerLightPulse();
    engine.triggerInteract();

    // Unpause and drive keys + virtual move
    engine.setPaused(false);
    engine.setVirtualMove(0.5, -0.5);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    internals.stepSimulation(1 / 60, 0.2);

    // Unbind keys
    for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft']) {
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    }
    engine.setVirtualMove(0, 0);

    // Space, Q, E, F, C shortcuts
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    internals.sparkCooldown = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
    internals.pulseCooldown = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC' }));

    // Trigger dash WITH movement dir & stamina sufficient vs low stamina
    internals.dashCooldown = 0;
    internals.stamina = 50;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    engine.triggerDash();
    expect(internals.physics.dashTimer).toBeGreaterThan(0);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));

    internals.dashCooldown = 0;
    internals.stamina = 10; // < 25
    engine.triggerDash();

    // Spark aim-assist: dead enemy, too far enemy, behind enemy, aligned enemy
    internals.sparkCooldown = 0;
    const isl = internals.world.islands.get('emerald-wilds')!;
    engine.teleportToBiome('emerald-wilds', false);
    // Move hero and test spark against enemies at varied positions
    internals.physics.position.set(isl.center.x, isl.center.y, isl.center.z);
    isl.enemies[0].state = 'dead';
    isl.enemies[1].position.set(isl.center.x, isl.center.y, isl.center.z - 25); // > 18m
    isl.enemies[2].position.set(isl.center.x, isl.center.y, isl.center.z + 5); // behind (-Z camForward when camYaw ~ 0.42 -> slightly angled, test aligned)
    internals.sparkCooldown = 0;
    engine.triggerSpark();

    // Put aligned enemy right in front of camForward
    const camYaw = 0.22;
    isl.enemies[2].position.set(
      isl.center.x - Math.sin(camYaw) * 5,
      isl.center.y,
      isl.center.z - Math.cos(camYaw) * 5,
    );
    internals.sparkCooldown = 0;
    engine.triggerSpark();

    // Light pulse hits enemy & activates objective within 6.2m, skips already activated
    internals.pulseCooldown = 0;
    internals.stamina = 100;
    internals.physics.position.copy(isl.objectives[0].position);
    isl.enemies[1].position.copy(isl.objectives[0].position).add(new THREE.Vector3(2, 0, 0));
    engine.triggerLightPulse();
    expect(isl.objectives[0].activated).toBe(true);
    // Low stamina pulse ignored
    internals.pulseCooldown = 0;
    internals.stamina = 5;
    engine.triggerLightPulse();

    // Pointer events (move before down -> ignored, down, tiny move, big move, up without/with drag, wheel)
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 50, clientY: 50 }));
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }));

    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 101, clientY: 101 })); // <= 5px
    internals.sparkCooldown = 0;
    Object.defineProperty(new MouseEvent('pointerup'), 'target', { value: canvas });
    const clickUp = new MouseEvent('pointerup', { button: 0 });
    Object.defineProperty(clickUp, 'target', { value: canvas });
    window.dispatchEvent(clickUp);

    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 150, clientY: 140 })); // > 5px
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }));

    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }));

    engine.dispose();
  });

  it('covers interact prompts, quest states, AI states, projectiles, orbs, shards, victory, and minimap', () => {
    const { engine, internals, callbacks } = createEngine();
    const temple = internals.world.islands.get('temple')!;

    // Test void fall inside stepSimulation
    internals.physics.position.set(100, -30, 100);
    internals.physics.grounded = false;
    internals.stepSimulation(1 / 60, 0.5);
    expect(callbacks.onDamageFlash).toHaveBeenCalled();

    // Trigger interact near nothing
    internals.physics.position.set(temple.center.x + 12, 0, temple.center.z + 12);
    engine.triggerInteract();

    // Near Temple Altar (incomplete shards -> toast)
    internals.physics.position.copy(temple.center);
    engine.triggerInteract();
    internals.emitHud();

    // Near NPC (with biome + with empty biomes)
    internals.physics.position.copy(temple.npcPos);
    engine.triggerInteract();
    internals.emitHud();

    // Near Temple Portal -> teleports to emerald-wilds
    internals.physics.position.copy(temple.portals[0].position);
    internals.emitHud();
    engine.triggerInteract();
    expect(internals.activeBiomeId).toBe('emerald-wilds');

    const wilds = internals.world.islands.get('emerald-wilds')!;

    // Locked shard pickup attempt in outer biome
    internals.physics.position.copy(wilds.shardPos);
    engine.triggerInteract(); // near nothing
    internals.stepSimulation(1 / 60, 1.0);

    // Activate all 3 objectives via interact (partial + final completion)
    for (const obj of wilds.objectives) {
      internals.physics.position.copy(obj.position);
      internals.emitHud();
      engine.triggerInteract();
      expect(obj.activated).toBe(true);
    }

    // Collect unlocked shard in wilds
    internals.physics.position.copy(wilds.shardPos);
    internals.stepSimulation(1 / 60, 1.2);
    internals.emitHud(); // outer biome shard collected message

    // Now test Temple locked shard + dead enemies + hurtPlayer lethal respawn
    engine.teleportToBiome('temple', false);
    internals.physics.position.copy(temple.shardPos);
    internals.stepSimulation(1 / 60, 1.4); // shard locked toast
    expect(temple.shardGroup.visible).toBe(true);

    // Kill both temple scouts cleanly -> test damageEnemy on already dead enemy + orb pickup + orb expire
    for (const e of temple.enemies) {
      internals.damageEnemy(e, 999, true);
      internals.damageEnemy(e, 10); // already dead early return
    }
    internals.emitHud(); // temple unlocked prompt text

    // Collect temple shard
    internals.physics.position.copy(temple.shardPos);
    internals.stepSimulation(1 / 60, 1.6);
    expect(temple.shardGroup.visible).toBe(false);
    internals.emitHud(); // temple shard collected state

    // Step simulation so one orb heals (near hero) & spawn an expired orb + projectiles
    internals.hp = 50;
    internals.stepSimulation(1 / 60, 1.7);
    internals.stepSimulation(19.0, 20.7); // expires remaining health orbs

    // Exercise Enemy AI: patrol -> chase -> lose aggro -> chase -> windup -> attack for scout, caster, commander
    engine.teleportToBiome('sunken-echo', false);
    const echo = internals.world.islands.get('sunken-echo')!;
    const scout = echo.enemies.find((e) => e.archetype === 'scout')!;
    const boss = echo.enemies.find((e) => e.archetype === 'commander')!;

    // Scout patrol -> chase -> lose aggro -> chase -> windup -> melee hit
    scout.state = 'patrol';
    internals.physics.position.set(scout.position.x + 30, echo.center.y, scout.position.z);
    internals.stepSimulation(0.05, 1.0); // stays patrol
    internals.physics.position.set(scout.position.x + 2, echo.center.y, scout.position.z);
    internals.stepSimulation(0.05, 1.05); // enters chase
    internals.physics.position.set(scout.position.x + 35, echo.center.y, scout.position.z);
    internals.stepSimulation(0.05, 1.1); // > 1.65*aggro -> back to patrol

    // Force scout windup -> hit hero & stagger -> chase
    internals.physics.position.set(scout.position.x + 1, echo.center.y, scout.position.z);
    scout.state = 'chase';
    scout.attackCooldown = 0;
    internals.stepSimulation(0.05, 1.2); // chase -> windup
    expect(scout.state).toBe('windup');
    internals.invulnTimer = 0;
    internals.stepSimulation(0.6, 1.8); // finishes windup -> melee hit

    // Scout stagger -> chase
    scout.state = 'stagger';
    scout.stateTimer = 0.2;
    internals.stepSimulation(0.3, 2.1);
    expect(scout.state).toBe('chase');

    // Commander windup -> shockwave (in range + miss) + 3 spread projectiles
    internals.physics.position.set(boss.position.x + 1.5, echo.center.y, boss.position.z);
    internals.emitHud(); // boss bar active!
    boss.state = 'chase';
    boss.attackCooldown = 0;
    internals.stepSimulation(0.05, 2.2);
    expect(boss.state).toBe('windup');
    internals.invulnTimer = 0;
    internals.stepSimulation(0.8, 3.0); // shockwave hits & launches projectiles

    // Caster windup + elevated platform enemy height clamp (wind-archipelago)
    engine.teleportToBiome('wind-archipelago', false);
    const wind = internals.world.islands.get('wind-archipelago')!;
    const caster = wind.enemies[0];
    caster.state = 'windup';
    caster.stateTimer = 0.05;
    internals.physics.position.set(caster.position.x + 2, wind.center.y, caster.position.z);
    internals.stepSimulation(0.1, 3.1); // fires purple caster bolt

    // Companion auto-fire (no enemy vs nearby enemy) & projectile hits (player->boss, enemy->hero, expire)
    internals.companionFireTimer = 0;
    internals.physics.position.copy(caster.position);
    internals.stepSimulation(0.05, 3.2);
    internals.companionFireTimer = 0;
    internals.physics.position.set(wind.center.x + 50, wind.center.y, wind.center.z + 50);
    internals.stepSimulation(0.05, 3.25);

    // Spawn direct projectiles for player->normal, player->boss, enemy->hero, expiry
    internals.physics.position.set(0, 0, 0);
    engine.teleportToBiome('sunken-echo', false);
    internals.spawnProjectile(
      true,
      boss.position.clone().add(new THREE.Vector3(0, 1, 0)),
      new THREE.Vector3(0, 0, 0),
      10,
      0xffffff,
    );
    internals.spawnProjectile(
      true,
      scout.position.clone().add(new THREE.Vector3(0, 1, 0)),
      new THREE.Vector3(0, 0, 0),
      10,
      0xffffff,
    );
    internals.invulnTimer = 0;
    internals.physics.position.set(echo.center.x, echo.center.y, echo.center.z);
    internals.spawnProjectile(
      false,
      internals.physics.position.clone().add(new THREE.Vector3(0, 1, 0)),
      new THREE.Vector3(0, 0, 0),
      5,
      0xff0000,
    );
    // Invulnerable hurt ignored + lethal hurt respawns at temple
    internals.stepSimulation(0.05, 3.3);
    internals.invulnTimer = 0;
    internals.hurtPlayer(999);
    expect(internals.activeBiomeId).toBe('temple');

    // Kill boss and unlock outer shard HUD branch
    engine.teleportToBiome('sunken-echo', false);
    echo.objectives.forEach((o) => {
      o.activated = true;
    });
    internals.emitHud(); // questProgressText: Победите босса
    internals.damageEnemy(boss, 999);
    internals.emitHud(); // questProgressText: Заберите Осколок!

    // Collect remaining shards to trigger Victory via shard pickup & duplicate Altar interact guard
    for (const bId of ['wind-archipelago', 'sunken-echo', 'ash-citadel']) {
      engine.teleportToBiome(bId, false);
      const bIsl = internals.world.islands.get(bId)!;
      bIsl.objectives.forEach((o) => {
        o.activated = true;
      });
      bIsl.enemies.forEach((e) => {
        e.state = 'dead';
      });
      internals.physics.position.copy(bIsl.shardPos);
      internals.stepSimulation(0.05, 4.0);
    }
    expect(callbacks.onRestorationComplete).toHaveBeenCalledTimes(1);

    // Temple altar interact with all 5 shards triggers duplicate guard (already won)
    engine.teleportToBiome('temple', false);
    internals.physics.position.copy(temple.center);
    engine.triggerInteract();
    expect(callbacks.onRestorationComplete).toHaveBeenCalledTimes(1);

    // Reset progress and verify fresh state, then re-test Altar victory when not yet triggered
    engine.resetProgress();
    // Collect all 5 shards manually into set and interact at Altar before victoryTriggered
    const internalsSet = engine as unknown as { collectedShards: Set<string> };
    DEFAULT_WORLD.biomes.forEach((b) => internalsSet.collectedShards.add(b.id));
    internals.physics.position.copy(temple.center);
    engine.triggerInteract();
    expect(callbacks.onRestorationComplete).toHaveBeenCalledTimes(2);

    // updateVisualAtmosphere with FogExp2 AND scene.fog = null, meteor life/y reset, and hidden shardGroup branch
    echo.shardGroup.visible = false;
    internals.world.meteors[0].life = 100;
    internals.world.meteors[1].mesh.position.y = -20;
    internals.updateVisualAtmosphere(0.1, 5.0);
    internals.scene.fog = null;
    internals.updateVisualAtmosphere(0.1, 5.1);

    // Enemy windup edge branches: scout miss (>2.9m), commander shockwave miss (>4.0m), and exact zero-distance dir.lengthSq()<=0.01
    engine.teleportToBiome('sunken-echo', false);
    scout.state = 'windup';
    scout.stateTimer = 0.01;
    internals.physics.position.set(scout.position.x + 6, echo.center.y, scout.position.z);
    internals.stepSimulation(0.05, 5.2);

    boss.state = 'windup';
    boss.stateTimer = 0.01;
    internals.physics.position.set(boss.position.x + 7, echo.center.y, boss.position.z);
    internals.stepSimulation(0.05, 5.3);

    boss.state = 'windup';
    boss.stateTimer = 0.5;
    internals.physics.position.copy(boss.position);
    internals.stepSimulation(0.05, 5.4);

    // Stagger timer remaining > 0 branch (L826)
    boss.state = 'stagger';
    boss.stateTimer = 0.5;
    internals.stepSimulation(0.05, 5.45);

    // Clear biomes while on temple so npc interact & prompt fallbacks run (L409 & L1089)
    engine.teleportToBiome('temple', false);
    engine.syncWorldData([]);
    internals.physics.position.copy(temple.npcPos);
    engine.triggerInteract();
    internals.emitHud();

    // renderMinimap: null context + all marker types
    const mapCanvas = document.createElement('canvas');
    mapCanvas.width = 160;
    mapCanvas.height = 160;
    const sampleHud: EngineHudState = {
      biomeId: 'temple',
      biomeName: 'Храм',
      hp: 100,
      maxHp: 100,
      stamina: 100,
      maxStamina: 100,
      shardsCollected: 1,
      totalShards: 5,
      questTitle: 'Тест',
      questProgressText: '1/5',
      pulseCooldownRatio: 0,
      dashCooldownRatio: 0,
      sparkCooldownRatio: 0,
      bossName: null,
      bossHp: 0,
      bossMaxHp: 1,
      interactPrompt: null,
      fps: 60,
      playerRelX: 0,
      playerRelZ: 0,
      playerYaw: 0,
      islandRadius: 5, // tests Math.max(10, radius)
      minimapMarkers: [
        { x: 1, z: 1, kind: 'portal' },
        { x: 2, z: 2, kind: 'npc' },
        { x: 3, z: 3, kind: 'objective', active: true },
        { x: -3, z: -3, kind: 'objective', active: false },
        { x: 4, z: -4, kind: 'enemy' },
        { x: 0, z: -5, kind: 'shard' },
      ],
    };
    renderMinimap(mapCanvas, sampleHud);
    stubCanvas2D('null');
    renderMinimap(mapCanvas, sampleHud);

    engine.dispose();
  });

  it('covers remaining simulation, orb pickup, resize-with-renderer, and empty-biomes HUD fallback branches', () => {
    const { engine, internals } = createEngine();
    const temple = internals.world.islands.get('temple')!;

    // 1. Resize with active renderer
    window.dispatchEvent(new Event('resize'));

    // 2. Dash WITHOUT movement keys (uses playerYaw)
    internals.dashCooldown = 0;
    internals.stamina = 100;
    engine.triggerDash();
    expect(internals.physics.dashTimer).toBeGreaterThan(0);

    // 3. stepSimulation walking + sprinting (dashTimer === 0) + jump burst + staffSwingTimer > 0 + enemy hitFlashTimer > 0
    internals.physics.dashTimer = 0;
    internals.stamina = 100;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    internals.stepSimulation(0.02, 0.18);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
    internals.physics.position.copy(temple.colliders.spawnPoint);
    internals.physics.grounded = true;
    engine.requestJump();
    internals.sparkCooldown = 0;
    engine.triggerSpark(); // sets staffSwingTimer = 0.22
    internals.damageEnemy(temple.enemies[0], 10); // sets hitFlashTimer = 0.14
    internals.stepSimulation(0.02, 0.2);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));

    // 4. Health orb immediate pickup (hero standing right where enemy dies)
    internals.hp = 60;
    internals.physics.position.copy(temple.enemies[1].position);
    internals.damageEnemy(temple.enemies[1], 999);
    internals.stepSimulation(0.02, 0.25);
    expect(internals.hp).toBeGreaterThan(60);

    // 5. Projectile passes dead enemy (skip) and misses alive enemy (distance > 1.0)
    internals.spawnProjectile(
      true,
      temple.enemies[0].position.clone().add(new THREE.Vector3(0, 5, 0)),
      new THREE.Vector3(1, 0, 0),
      10,
      0xffffff,
    );
    internals.stepSimulation(0.02, 0.3);

    // 6. getActiveIsland ?? fallback + outer biome empty-biomes fallbacks on portal, HUD, and shard toast
    internals.activeBiomeId = 'nonexistent-id';
    internals.emitHud();

    engine.teleportToBiome('emerald-wilds', false);
    const wilds = internals.world.islands.get('emerald-wilds')!;
    wilds.objectives.forEach((o) => {
      o.activated = true;
    });
    engine.syncWorldData([]); // causes biomes.find(...) === undefined
    internals.physics.position.copy(wilds.portals[0].position);
    internals.emitHud(); // portal prompt + outer questTitle fallback
    internals.physics.position.copy(wilds.shardPos);
    internals.stepSimulation(0.02, 0.4); // collect shard with empty biomes -> shard_name ?? isl.biomeId
    wilds.shardGroup.visible = true;
    (engine as unknown as { collectedShards: Set<string> }).collectedShards.clear();
    internals.emitHud(); // "Заберите осколок!" with biome undefined

    engine.dispose();
  });
});
