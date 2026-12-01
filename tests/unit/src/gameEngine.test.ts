// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD, type BiomeRecord } from '../../../src/data/lore';
import type { EngineHudState } from '../../../src/engine/types';
import { installCanvas2dMock } from '../helpers/canvasWebglMocks';

const webglState = vi.hoisted(() => ({
  throwOnConstruct: false,
  instances: [] as unknown[],
}));

import type * as ThreeNamespace from 'three';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof ThreeNamespace>();
  class WebGLRendererMock {
    public shadowMap = { enabled: false, type: 0 };
    public toneMapping = 0;
    public toneMappingExposure = 1;
    public outputColorSpace = '';
    public setPixelRatioCalls: number[] = [];
    public setSizeCalls: Array<[number, number]> = [];
    public renderCalls = 0;
    public disposed = false;

    constructor(_opts?: unknown) {
      if (webglState.throwOnConstruct) {
        throw new Error('WebGL unavailable');
      }
      webglState.instances.push(this);
    }
    public setPixelRatio(ratio: number): void {
      this.setPixelRatioCalls.push(ratio);
    }
    public setSize(w: number, h: number): void {
      this.setSizeCalls.push([w, h]);
    }
    public render(_scene: unknown, _camera: unknown): void {
      this.renderCalls++;
    }
    public dispose(): void {
      this.disposed = true;
    }
  }
  return {
    ...actual,
    WebGLRenderer: WebGLRendererMock,
  };
});

import { CrystalGameEngine, renderMinimap, type EngineCallbacks } from '../../../src/engine/gameEngine';

function createCallbacks() {
  const huds: EngineHudState[] = [];
  const callbacks: EngineCallbacks = {
    onHudUpdate: vi.fn((hud) => {
      huds.push(hud);
    }),
    onToast: vi.fn(),
    onDamageFlash: vi.fn(),
    onProgressChanged: vi.fn(),
    onRestorationComplete: vi.fn(),
    onToggleCodex: vi.fn(),
  };
  return { callbacks, huds };
}

function makeCanvasAndShell() {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const shellEl = document.createElement('div');
  return { canvas, shellEl };
}

interface InternalEngineView {
  physics: {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    grounded: boolean;
    dashTimer: number;
  };
  camYaw: number;
  camPitch: number;
  targetCamDist: number;
  playerYaw: number;
  hp: number;
  stamina: number;
  invulnTimer: number;
  sparkCooldown: number;
  pulseCooldown: number;
  dashCooldown: number;
  companionFireTimer: number;
  collectedShards: Set<string>;
  completedObjectives: Set<string>;
  world: {
    islands: Map<
      string,
      {
        biomeId: string;
        center: THREE.Vector3;
        colliders: { spawnPoint: THREE.Vector3 };
        portals: Array<{ targetBiomeId: string; position: THREE.Vector3 }>;
        npcPos: THREE.Vector3;
        shardPos: THREE.Vector3;
        shardGroup: { visible: boolean };
        objectives: Array<{ id: string; label: string; activated: boolean; position: THREE.Vector3 }>;
        enemies: Array<{
          id: string;
          archetype: 'scout' | 'caster' | 'commander';
          name: string;
          isBoss: boolean;
          position: THREE.Vector3;
          hp: number;
          maxHp: number;
          state: string;
          stateTimer: number;
          attackCooldown: number;
          hitFlashTimer: number;
          aggroRange: number;
          attackRange: number;
          damage: number;
        }>;
      }
    >;
  };
  healthOrbs: Array<{ position: THREE.Vector3; value: number; life: number }>;
  projectiles: Array<{ fromPlayer: boolean; position: THREE.Vector3; life: number; damage: number }>;
  rafId: number | null;
  activeBiomeId: string;
  emitHud: () => void;
}

describe('src/engine/gameEngine', () => {
  let rafQueue: FrameRequestCallback[] = [];
  let nextRafId = 1;

  beforeEach(() => {
    installCanvas2dMock(true);
    webglState.throwOnConstruct = false;
    webglState.instances = [];
    rafQueue = [];
    nextRafId = 1;

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(0.05);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stepFrames(count: number) {
    for (let i = 0; i < count; i++) {
      const cb = rafQueue.shift();
      if (cb) cb(performance.now());
    }
  }

  it('initializes with WebGL fallback, custom single biome edge cases, resize, and dispose', () => {
    webglState.throwOnConstruct = true;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0 });
    const { canvas, shellEl } = makeCanvasAndShell();
    const { callbacks } = createCallbacks();

    const customOnly: BiomeRecord[] = [{ ...DEFAULT_WORLD.biomes[4], id: 'custom-realm' }];
    const engine = new CrystalGameEngine(canvas, shellEl, customOnly, [], [], 'temple', callbacks);
    expect(shellEl.classList.contains('webgl-fallback')).toBe(true);

    // Resize without renderer & teleport to nonexistent biome (no temple fallback -> early return)
    window.dispatchEvent(new Event('resize'));
    engine.teleportToBiome('nonexistent-biome', true);

    // Sync world data with missing biome & empty hex fallbacks
    engine.syncWorldData([
      { ...customOnly[0], accent_hex: '', fog_hex: '' },
      { ...DEFAULT_WORLD.biomes[0], id: 'extra-unknown' },
    ]);

    // Dispose when rafId already null vs populated
    const view = engine as unknown as InternalEngineView;
    view.rafId = null;
    engine.dispose();
    // Subsequent RAF tick exits cleanly because disposed === true
    stepFrames(2);
  });

  it('handles keyboard, pointer, wheel, pause, virtual movement, dash, spark, pulse, and interactions', () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    const { canvas, shellEl } = makeCanvasAndShell();
    const { callbacks, huds } = createCallbacks();

    const engine = new CrystalGameEngine(
      canvas,
      shellEl,
      DEFAULT_WORLD.biomes,
      [],
      [],
      'unknown-fallback',
      callbacks,
    );
    const view = engine as unknown as InternalEngineView;

    // Input ignored inside INPUT/TEXTAREA
    const inputEl = document.createElement('input');
    const textareaEl = document.createElement('textarea');
    for (const target of [inputEl, textareaEl]) {
      const ev = new KeyboardEvent('keydown', { code: 'Space' });
      Object.defineProperty(ev, 'target', { value: target });
      window.dispatchEvent(ev);
    }

    // Codex toggle keys
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
    expect(callbacks.onToggleCodex).toHaveBeenCalledTimes(2);

    // Paused guards
    engine.setPaused(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    engine.requestJump();
    engine.triggerDash();
    engine.triggerSpark();
    engine.triggerLightPulse();
    engine.triggerInteract();
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 }));

    engine.setPaused(false);

    // Movement keys & virtual move
    for (const code of [
      'KeyW',
      'ArrowUp',
      'KeyS',
      'ArrowDown',
      'KeyA',
      'ArrowLeft',
      'KeyD',
      'ArrowRight',
      'KeyZ',
    ]) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    }
    engine.setVirtualMove(0.8, -0.4);
    engine.triggerDash(); // moving dash
    view.dashCooldown = 0;
    engine.setVirtualMove(0, 0);
    engine.triggerDash(); // stationary dash (uses playerYaw)
    engine.triggerDash(); // cooldown guard
    view.dashCooldown = 0;
    view.stamina = 10;
    engine.triggerDash(); // low stamina guard

    // Action keybindings
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' })); // low stamina guard (stamina=10)
    view.stamina = 100;
    view.pulseCooldown = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' })); // pulseCooldown guard
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' })); // sparkCooldown guard
    view.sparkCooldown = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftRight' }));

    // Pointer camera drag & click spark & wheel zoom (including pointerup without pointerdown)
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 })); // !this.dragging early return
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 50, clientY: 50 })); // not dragging
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 102, clientY: 101 })); // <5px (not dragMoved)
    window.dispatchEvent(new MouseEvent('pointerup', { button: 2 })); // non-left click -> no spark
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 160, clientY: 140 })); // >5px dragMoved
    window.dispatchEvent(new MouseEvent('pointerup', { button: 0 })); // dragMoved -> no spark
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    const upSpark = new MouseEvent('pointerup', { button: 0 });
    Object.defineProperty(upSpark, 'target', { value: canvas });
    window.dispatchEvent(upSpark);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }));
    window.dispatchEvent(new Event('resize'));

    // Aim-assist in triggerSpark (enemy ahead within 18 vs behind/far/dead fallback to camForward)
    view.sparkCooldown = 0;
    view.camYaw = 0; // camForward = (0, 0, -1)
    const temple = view.world.islands.get('temple')!;
    view.physics.position.set(0, 0, 0);
    temple.enemies[0].position.set(0, 0, -5);
    temple.enemies[1].state = 'dead';
    engine.triggerSpark();

    // No enemy in front -> fallback to camForward
    view.sparkCooldown = 0;
    temple.enemies[0].position.set(0, 0, 10); // behind camera -> align < 0.35
    engine.triggerSpark();
    // Pulse with one dead enemy and one far enemy + already-activated objective
    view.pulseCooldown = 0;
    view.stamina = 100;
    temple.enemies[0].position.set(0, 0, 12);
    engine.triggerLightPulse();

    // All temple enemies dead + shard NOT collected -> HUD 'Осколок свободен'
    temple.enemies[0].state = 'dead';
    view.emitHud();

    // Temple Altar interaction (partial vs full victory + duplicate victory guard)
    view.physics.position.copy(temple.center);
    engine.triggerInteract(); // partial shards toast
    for (const b of DEFAULT_WORLD.biomes) view.collectedShards.add(b.id);
    engine.triggerInteract(); // triggers victory
    engine.triggerInteract(); // victoryTriggered already true -> idempotent guard
    expect(callbacks.onRestorationComplete).toHaveBeenCalledTimes(1);

    // Temple NPC interaction & Portal interaction
    view.physics.position.copy(temple.npcPos);
    view.emitHud();
    engine.triggerInteract();
    view.physics.position.copy(temple.portals[0].position);
    view.emitHud();
    engine.triggerInteract(); // teleports to emerald-wilds!
    expect(view.activeBiomeId).toBe('emerald-wilds');

    // Outer biome interactions: objectives via [E] & [Q] + boss HUD + teleport with missing biome fallback
    const ew = view.world.islands.get('emerald-wilds')!;
    view.collectedShards.clear();
    // Pulse activates nearby objective and damages nearby enemy
    view.pulseCooldown = 0;
    view.stamina = 100;
    view.physics.position.copy(ew.objectives[0].position);
    ew.enemies[0].position.copy(ew.objectives[0].position);
    engine.triggerLightPulse();
    expect(ew.objectives[0].activated).toBe(true);

    // Direct interact on 2nd objective -> partial toast, 3rd objective -> completed toast
    view.physics.position.copy(ew.objectives[1].position);
    view.emitHud();
    engine.triggerInteract();
    view.physics.position.copy(ew.objectives[2].position);
    engine.triggerInteract();

    // Interact when near NPC whose biome metadata isn't in this.biomes
    const savedBiomes = [...DEFAULT_WORLD.biomes];
    engine.syncWorldData([savedBiomes[0]]);
    engine.teleportToBiome('emerald-wilds', true);
    view.physics.position.copy(ew.npcPos);
    engine.triggerInteract();
    view.emitHud();

    // Reset progress restores everything
    engine.syncWorldData(savedBiomes);
    engine.resetProgress();
    expect(huds.length).toBeGreaterThan(2);

    engine.dispose();
  });

  it('runs simulation loop covering physics jump/fall, combat AI archetypes, projectiles, orbs, shards, and victory', () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0 });
    const { canvas, shellEl } = makeCanvasAndShell();
    const { callbacks } = createCallbacks();

    const engine = new CrystalGameEngine(
      canvas,
      shellEl,
      DEFAULT_WORLD.biomes,
      [],
      [],
      'temple',
      callbacks,
    );
    const view = engine as unknown as InternalEngineView;
    const temple = view.world.islands.get('temple')!;

    // Walk + sprint (`KeyW` alone so axes don't cancel!) + sprint during dash (`dashTimer > 0`) + jump + staffSwing
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    engine.requestJump();
    view.sparkCooldown = 0;
    engine.triggerSpark(); // sets staffSwingTimer > 0
    stepFrames(2); // wantSprint = false, staffSwingTimer > 0
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    stepFrames(8); // wait out auto-dash (0.22s) so sprinting & moveDir > 0.1 & dashTimer <= 0 drains stamina (`wantSprint` true)
    view.dashCooldown = 0;
    view.stamina = 100;
    engine.triggerDash();
    stepFrames(1); // sprinting & dashTimer > 0
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));

    // Individual directional keys so each axis is exercised without cancelling
    for (const code of ['KeyS', 'KeyA', 'KeyD']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      stepFrames(1);
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    }

    // Check FPS emit (>= 0.5s total)
    stepFrames(8);

    // Run paused frames + fall-off-edge callback + invulnTimer guard
    engine.setPaused(true);
    stepFrames(3);
    engine.setPaused(false);
    view.physics.grounded = false;
    view.physics.position.set(35, -15, 0);
    stepFrames(2);
    expect(callbacks.onDamageFlash).toHaveBeenCalled();

    // hurtPlayer when invulnTimer > 0 returns early
    view.invulnTimer = 1.0;
    view.physics.grounded = false;
    view.physics.position.set(35, -15, 0);
    stepFrames(1);
    view.invulnTimer = 0;

    // Companion wisp auto-fire: 1) no enemy within 11 (0.6s), 2) enemy within 11 (spawns wisp bolt)
    temple.enemies.forEach((e) => {
      e.state = 'dead';
    });
    view.companionFireTimer = 0;
    stepFrames(1);
    temple.enemies[0].state = 'patrol';
    temple.enemies[0].hp = 50;
    temple.enemies[0].position.copy(temple.colliders.spawnPoint).add(new THREE.Vector3(2, 0, 0));
    view.physics.position.copy(temple.colliders.spawnPoint);
    view.companionFireTimer = 0;
    stepFrames(1); // fires companion bolt!

    // Direct player spark kill covering all damageEnemy branches:
    // 1) partial kill (other enemy alive -> shard still locked)
    // 2) final kill unlocking shard (shard not collected -> toast!)
    // 3) kill when shard ALREADY collected (no unlock toast)
    temple.enemies[0].state = 'patrol';
    temple.enemies[0].hp = 10;
    temple.enemies[1].state = 'patrol';
    temple.enemies[1].hp = 10;
    view.physics.position.set(0, 0.2, 0);
    view.camYaw = 0;
    temple.enemies[0].position.set(0, 0.2, -1.2);
    temple.enemies[1].position.set(0, 0.2, -10);
    view.sparkCooldown = 0;
    engine.triggerSpark();
    stepFrames(3); // kills enemies[0] while enemies[1] alive -> isShardUnlocked false
    temple.enemies[1].position.set(0, 0.2, -1.2);
    view.sparkCooldown = 0;
    engine.triggerSpark();
    stepFrames(3); // kills enemies[1] -> isShardUnlocked true -> toast!
    view.collectedShards.add('temple');
    temple.enemies[0].state = 'patrol';
    temple.enemies[0].hp = 10;
    temple.enemies[0].position.set(0, 0.2, -1.2);
    view.sparkCooldown = 0;
    engine.triggerSpark();
    stepFrames(3); // kills with shard already collected -> !collectedShards false branch

    // Locked shard pickup in temple vs unlocked shard pickup in temple
    view.collectedShards.delete('temple');
    view.physics.position.copy(temple.shardPos);
    temple.enemies[0].state = 'patrol';
    temple.enemies[0].hp = 50;
    stepFrames(2); // "Осколок запечатан" in temple
    temple.enemies[0].state = 'dead';
    view.physics.position.copy(temple.shardPos);
    // Pick up 1st shard (size < biomes.length -> no victory yet), then reset & collect all for victory
    stepFrames(1);
    expect(view.collectedShards.has('temple')).toBe(true);

    // Pick up shard with missing biome metadata fallback (`biome?.shard_name ?? isl.biomeId`) & victory
    engine.teleportToBiome('emerald-wilds', false);
    const ew = view.world.islands.get('emerald-wilds')!;
    ew.shardGroup.visible = true;
    view.physics.position.copy(ew.shardPos);
    stepFrames(1); // outer biome locked shard toast
    ew.objectives.forEach((o) => {
      o.activated = true;
    });
    engine.syncWorldData([DEFAULT_WORLD.biomes[1], DEFAULT_WORLD.biomes[2]]); // 'temple' missing in this.biomes
    view.collectedShards.clear();
    view.collectedShards.add('temple');
    view.physics.position.copy(ew.portals[0].position);
    view.emitHud(); // portal target 'temple' missing -> uses p.targetBiomeId fallback

    engine.syncWorldData([DEFAULT_WORLD.biomes[0], DEFAULT_WORLD.biomes[2]]); // emerald-wilds missing in this.biomes
    view.physics.position.copy(ew.shardPos);
    stepFrames(1); // triggers victory with biome.shard_name fallback (`?? isl.biomeId`)
    engine.syncWorldData(DEFAULT_WORLD.biomes);

    // Sunken Echo: objectives done while boss alive (`isShardUnlocked` bossDead false + HUD boss prompt) + boss kill
    engine.teleportToBiome('sunken-echo', false);
    const echo = view.world.islands.get('sunken-echo')!;
    const echoSpawn = echo.colliders.spawnPoint;
    const scout = echo.enemies.find((e) => e.archetype === 'scout')!;
    const boss = echo.enemies.find((e) => e.archetype === 'commander')!;
    echo.objectives.forEach((o) => {
      o.activated = true;
    });
    echo.shardGroup.visible = true;
    view.physics.position.copy(echo.shardPos);
    stepFrames(1); // objectivesDone true, bossDead false!
    view.emitHud(); // boss prompt (`Победите босса`)

    // Chase out-of-range -> patrol, same-pos chase (`dir.lengthSq() <= 0.01`), AND chase in-range -> windup (commander & scout)
    scout.state = 'chase';
    scout.position.set(10, 0, 10);
    view.physics.position.copy(echoSpawn);
    stepFrames(2);

    scout.state = 'chase';
    scout.attackCooldown = 5;
    view.physics.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    scout.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // dir.lengthSq() <= 0.01 branch in chase!

    boss.state = 'chase';
    boss.attackCooldown = 0;
    boss.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.physics.position.set(echoSpawn.x + 1, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // commander enters windup (0.65)
    scout.state = 'chase';
    scout.attackCooldown = 0;
    scout.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // scout enters windup (0.48)

    // Windup still active (`stateTimer > 0`) at exact same XZ (`dir.lengthSq() <= 0.01` in windup)
    scout.state = 'windup';
    scout.stateTimer = 0.5;
    scout.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.physics.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    stepFrames(1);

    // Scout windup complete within melee range <= 2.9 AND outside > 2.9 (stay on island surface!)
    scout.state = 'windup';
    scout.stateTimer = 0.01;
    view.invulnTimer = 0;
    scout.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.physics.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // scout hits player (<= 2.9)!
    scout.state = 'windup';
    scout.stateTimer = 0.01;
    view.physics.position.set(echoSpawn.x + 8, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // misses lunge (> 2.9)!

    // Stagger state > 0 then <= 0 recovery
    scout.state = 'stagger';
    scout.stateTimer = 0.2;
    stepFrames(1); // stays stagger
    scout.stateTimer = 0.01;
    stepFrames(1); // recovers to chase

    // Commander windup miss (> 4.0) vs hit (<= 4.0 lethal respawn) + player bolt hitting boss (`isBoss ? 1.4 : 1.0`)
    boss.state = 'windup';
    boss.stateTimer = 0.01;
    boss.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.physics.position.set(echoSpawn.x + 7, echoSpawn.y, echoSpawn.z);
    stepFrames(1); // commander shockwave misses (> 4.0)

    scout.state = 'dead';
    view.physics.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.camYaw = 0;
    boss.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z - 1.0);
    boss.hp = 10;
    view.sparkCooldown = 0;
    engine.triggerSpark(); // kills boss! (`isBoss ? 1.4 : 1.0` + shard unlocked in outer biome)
    stepFrames(4);
    view.emitHud(); // boss dead, objectives done, shard not collected -> `Заберите ...`

    // Respawn on lethal boss damage
    boss.state = 'windup';
    boss.stateTimer = 0.01;
    view.invulnTimer = 0;
    view.hp = 5;
    boss.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    view.physics.position.set(echoSpawn.x, echoSpawn.y, echoSpawn.z);
    stepFrames(1);

    // Caster windup -> attack & enemy projectile hitting player
    engine.teleportToBiome('wind-archipelago', false);
    const wind = view.world.islands.get('wind-archipelago')!;
    const caster = wind.enemies[0];
    caster.state = 'windup';
    caster.stateTimer = 0.01;
    view.physics.position.copy(caster.position).add(new THREE.Vector3(0, 0, 1));
    stepFrames(4);

    // Health orb pickup (< 1.8), live out-of-range orb (life > 0), and expired orb (life <= 0)
    view.hp = 50;
    const orbMesh1 = new THREE.Mesh();
    const orbMesh2 = new THREE.Mesh();
    const orbMesh3 = new THREE.Mesh();
    (engine as unknown as { scene: THREE.Scene }).scene.add(orbMesh1, orbMesh2, orbMesh3);
    view.healthOrbs.push(
      { position: view.physics.position.clone(), value: 25, life: 5, mesh: orbMesh1 } as never,
      { position: new THREE.Vector3(10, 0, 10), value: 25, life: 0.01, mesh: orbMesh2 } as never,
      { position: new THREE.Vector3(10, 0, 10), value: 25, life: 5, mesh: orbMesh3 } as never,
    );
    const expiredBolt = new THREE.Mesh();
    (engine as unknown as { scene: THREE.Scene }).scene.add(expiredBolt);
    view.projectiles.push({
      fromPlayer: true,
      position: new THREE.Vector3(99, 99, 99),
      velocity: new THREE.Vector3(0, 0, 0),
      radius: 0.4,
      damage: 10,
      life: 0.01,
      mesh: expiredBolt,
    } as never);

    // Fast-forward meteor reset & test clearProjectiles with remaining orb
    stepFrames(70);
    const orbMesh4 = new THREE.Mesh();
    (engine as unknown as { scene: THREE.Scene }).scene.add(orbMesh4);
    view.healthOrbs.push({ position: new THREE.Vector3(12, 0, 12), value: 25, life: 5, mesh: orbMesh4 } as never);

    engine.dispose();
  });

  it('renders minimap across all marker types and exits gracefully when 2D context is unavailable', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    const hud: EngineHudState = {
      biomeId: 'temple',
      biomeName: 'Храм',
      hp: 100,
      maxHp: 100,
      stamina: 100,
      maxStamina: 100,
      shardsCollected: 1,
      totalShards: 5,
      questTitle: 'Q',
      questProgressText: 'P',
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
      islandRadius: 20,
      minimapMarkers: [
        { x: 0, z: -15, kind: 'portal' },
        { x: 5, z: 5, kind: 'npc' },
        { x: -4, z: 0, kind: 'objective', active: true },
        { x: 4, z: 0, kind: 'objective', active: false },
        { x: 2, z: -6, kind: 'enemy' },
        { x: 0, z: -10, kind: 'shard' },
      ],
    };

    installCanvas2dMock(true);
    renderMinimap(canvas, hud);

    installCanvas2dMock(false);
    renderMinimap(canvas, hud);
  });
});
