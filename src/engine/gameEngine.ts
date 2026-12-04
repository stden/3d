import * as THREE from 'three';
import type { BiomeRecord } from '../data/lore';
import { ParticleSystem } from './particles';
import { FIXED_DT, sampleIslandHeight, stepCharacterPhysics, type PhysicsCharacterState } from './physics';
import { createGlowSpriteTexture, createSkyDomeTexture } from './textures';
import type { EngineHudState, HealthOrbEntity, MinimapMarker, ProjectileEntity } from './types';
import { buildMedievalWorld, type BuiltWorld, type IslandSceneRecord } from './worldBuilder';

export interface EngineCallbacks {
  onHudUpdate: (hud: EngineHudState) => void;
  onToast: (title: string, message: string, durationMs?: number) => void;
  onDamageFlash: () => void;
  onProgressChanged: (shards: string[], objectives: string[], activeBiomeId: string) => void;
  onRestorationComplete: () => void;
  onToggleCodex: () => void;
}

export class CrystalGameEngine {
  private canvas: HTMLCanvasElement;
  private shellEl: HTMLElement;
  private biomes: BiomeRecord[];
  private callbacks: EngineCallbacks;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(56, 1, 0.1, 340);
  private timer = new THREE.Timer();
  private rafId: number | null = null;
  private disposed = false;
  private paused = false;

  private world!: BuiltWorld;
  private particles!: ParticleSystem;
  private glowTexture: THREE.Texture;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private hemiLight = new THREE.HemisphereLight(0xc2dcff, 0x7d6247, 1.65);
  private moonLight = new THREE.DirectionalLight(0xffe0b2, 2.25);
  private rimLight = new THREE.DirectionalLight(0x8bb8ff, 0.82);
  private crystalLight = new THREE.PointLight(0xffca74, 6.0, 48, 1.3);
  private currentFog = new THREE.Color(0x2b3f5c);
  private targetFog = new THREE.Color(0x2b3f5c);

  private activeBiomeId: string;
  private collectedShards: Set<string>;
  private completedObjectives: Set<string>;
  private victoryTriggered = false;

  // Player state
  private physics: PhysicsCharacterState;
  private playerYaw = Math.PI;
  private hp = 100;
  private maxHp = 100;
  private stamina = 100;
  private maxStamina = 100;
  private invulnTimer = 0;

  // Cooldowns
  private sparkCooldown = 0;
  private pulseCooldown = 0;
  private dashCooldown = 0;
  private companionFireTimer = 1.6;
  private staffSwingTimer = 0;

  // Projectiles & health orbs
  private projectiles: ProjectileEntity[] = [];
  private healthOrbs: HealthOrbEntity[] = [];
  private playerBoltGeom = new THREE.OctahedronGeometry(0.24, 0);
  private enemyBoltGeom = new THREE.SphereGeometry(0.28, 8, 8);

  // Camera
  private camYaw = 0.22;
  private camPitch = 0.22;
  private camDist = 8.4;
  private targetCamDist = 8.4;

  // Input
  private keys = new Set<string>();
  private virtualMove = new THREE.Vector2(0, 0);
  private jumpRequested = false;
  private dragging = false;
  private dragMoved = false;
  private lastPointer = new THREE.Vector2();

  // Loop metrics
  private accumulator = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private currentFps = 60;
  private hudEmitTimer = 0;
  private walkAnimTime = 0;

  constructor(
    canvas: HTMLCanvasElement,
    shellEl: HTMLElement,
    biomes: BiomeRecord[],
    initialShards: string[],
    initialObjectives: string[],
    initialBiomeId: string,
    callbacks: EngineCallbacks,
  ) {
    this.canvas = canvas;
    this.shellEl = shellEl;
    this.biomes = biomes;
    this.callbacks = callbacks;
    this.collectedShards = new Set(initialShards);
    this.completedObjectives = new Set(initialObjectives);
    this.activeBiomeId = biomes.some((b) => b.id === initialBiomeId) ? initialBiomeId : 'temple';

    this.glowTexture = createGlowSpriteTexture();
    this.particles = new ParticleSystem(this.scene);
    this.initRenderer();
    this.setupLighting();
    const anisotropy = this.renderer ? Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8) : 4;
    this.world = buildMedievalWorld(
      this.scene,
      biomes,
      this.collectedShards,
      this.completedObjectives,
      this.glowTexture,
      anisotropy,
    );

    const startIsl = this.getActiveIsland();
    this.physics = {
      position: startIsl.colliders.spawnPoint.clone(),
      velocity: new THREE.Vector3(),
      grounded: true,
      coyoteTimer: 0.13,
      jumpBufferTimer: 0,
      dashTimer: 0,
      dashDir: new THREE.Vector3(0, 0, -1),
    };
    this.world.heroRig.root.position.copy(this.physics.position);
    this.targetFog.copy(startIsl.fogColor);
    this.currentFog.copy(startIsl.fogColor);

    this.bindEvents();
    this.emitHud();
    this.animate();
  }

  private initRenderer(): void {
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.42;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer = renderer;

      const pmrem = new THREE.PMREMGenerator(renderer);
      const envSkyTex = createSkyDomeTexture();
      envSkyTex.mapping = THREE.EquirectangularReflectionMapping;
      this.envRenderTarget = pmrem.fromEquirectangular(envSkyTex);
      this.scene.environment = this.envRenderTarget.texture;
      this.scene.environmentIntensity = 0.85;
      envSkyTex.dispose();
      pmrem.dispose();
    } catch {
      this.renderer = null;
      this.shellEl.classList.add('webgl-fallback');
    }
  }

  private setupLighting(): void {
    this.scene.background = this.currentFog;
    this.scene.fog = new THREE.FogExp2(this.currentFog.getHex(), 0.0082);

    this.hemiLight.position.set(0, 40, 0);
    this.scene.add(this.hemiLight);

    this.moonLight.position.set(26, 36, 20);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.bias = -0.0004;
    this.moonLight.shadow.normalBias = 0.03;
    this.moonLight.shadow.camera.near = 2;
    this.moonLight.shadow.camera.far = 95;
    this.moonLight.shadow.camera.left = -28;
    this.moonLight.shadow.camera.right = 28;
    this.moonLight.shadow.camera.top = 28;
    this.moonLight.shadow.camera.bottom = -28;
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    this.rimLight.position.set(-22, 18, -18);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    this.crystalLight.position.set(0, 5.2, 0);
    this.scene.add(this.crystalLight);
  }

  private getActiveIsland(): IslandSceneRecord {
    return this.world.islands.get(this.activeBiomeId) ?? this.world.islands.values().next().value!;
  }

  public syncWorldData(biomes: BiomeRecord[]): void {
    this.biomes = biomes;
    biomes.forEach((b) => {
      const isl = this.world.islands.get(b.id);
      if (isl) {
        isl.accentColor.set(b.accent_hex || '#f4c96b');
        isl.fogColor.set(b.fog_hex || '#0d1524');
      }
    });
    this.targetFog.copy(this.getActiveIsland().fogColor);
    this.emitHud();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.keys.clear();
      this.virtualMove.set(0, 0);
    }
  }

  public teleportToBiome(biomeId: string, showNotice = true): void {
    const isl = this.world.islands.get(biomeId) ?? this.world.islands.get('temple');
    if (!isl) return;
    this.activeBiomeId = isl.biomeId;
    this.targetFog.copy(isl.fogColor);
    this.physics.position.copy(isl.colliders.spawnPoint);
    this.physics.velocity.set(0, 0, 0);
    this.physics.grounded = true;
    this.clearProjectiles();

    // Update shadow & rim light focus to new island center
    this.moonLight.position.set(isl.center.x + 26, isl.center.y + 36, isl.center.z + 20);
    this.moonLight.target.position.copy(isl.center);
    this.rimLight.position.set(isl.center.x - 22, isl.center.y + 18, isl.center.z - 18);
    this.rimLight.target.position.copy(isl.center);
    this.world.skyDome.position.copy(isl.center);

    this.particles.spawnShockwave(this.physics.position, isl.accentColor.getHex(), 4.5, 0.5);
    this.callbacks.onProgressChanged(
      Array.from(this.collectedShards),
      Array.from(this.completedObjectives),
      this.activeBiomeId,
    );

    if (showNotice) {
      const biome = this.biomes.find((b) => b.id === isl.biomeId);
      if (biome) {
        this.callbacks.onToast(biome.name, `${biome.npc_name}: «${biome.npc_dialogue}»`, 5000);
      }
    }
    this.emitHud();
  }

  public resetProgress(): void {
    this.collectedShards.clear();
    this.completedObjectives.clear();
    this.victoryTriggered = false;
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;

    this.world.islands.forEach((isl) => {
      isl.shardGroup.visible = true;
      isl.objectives.forEach((obj) => {
        obj.activated = false;
        const mat = obj.coreMesh.material as THREE.MeshStandardMaterial;
        mat.color.setHex(0x5c2b75);
        mat.emissive.setHex(0x5c2b75);
        obj.beaconLight.color.setHex(0x8b3ea8);
      });
      isl.enemies.forEach((e) => {
        e.hp = e.maxHp;
        e.state = 'patrol';
        e.position.copy(e.homePos);
        e.mesh.position.copy(e.homePos);
        e.mesh.visible = true;
      });
    });

    this.teleportToBiome('temple', false);
    this.callbacks.onProgressChanged([], [], 'temple');
    this.callbacks.onToast('Мир обновлён', 'Все 5 осколков снова разнесены за порталами.', 3600);
  }

  public setVirtualMove(x: number, y: number): void {
    this.virtualMove.set(x, y);
  }

  public requestJump(): void {
    if (!this.paused) this.jumpRequested = true;
  }

  public triggerDash(): void {
    if (this.paused || this.dashCooldown > 0 || this.stamina < 25) return;
    this.stamina = Math.max(0, this.stamina - 25);
    this.dashCooldown = 1.25;
    this.invulnTimer = Math.max(this.invulnTimer, 0.3);

    const dir = this.computeMoveInputWorld();
    if (dir.lengthSq() < 0.01) {
      dir.set(Math.sin(this.playerYaw), 0, Math.cos(this.playerYaw)).normalize();
    }
    this.physics.dashDir.copy(dir);
    this.physics.dashTimer = 0.22;
    this.particles.spawnBurst(
      this.physics.position.clone().add(new THREE.Vector3(0, 0.8, 0)),
      0xf4c96b,
      10,
      4.5,
    );
    this.emitHud();
  }

  public triggerSpark(): void {
    if (this.paused || this.sparkCooldown > 0) return;
    this.sparkCooldown = 0.34;
    this.staffSwingTimer = 0.22;

    const isl = this.getActiveIsland();
    const origin = this.physics.position.clone().add(new THREE.Vector3(0, 1.3, 0));

    // Soft aim-assist toward nearest live enemy in front/close range, else camera forward
    const camForward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
    let bestDir = camForward;
    let bestScore = Infinity;

    for (const e of isl.enemies) {
      if (e.state === 'dead') continue;
      const toEnemy = e.position
        .clone()
        .add(new THREE.Vector3(0, 1.1, 0))
        .sub(origin);
      const dist = toEnemy.length();
      if (dist > 18) continue;
      const horiz = new THREE.Vector3(toEnemy.x, 0, toEnemy.z).normalize();
      const align = horiz.dot(camForward);
      if (align > 0.35 && dist < bestScore) {
        bestScore = dist;
        bestDir = toEnemy.normalize();
      }
    }

    if (bestScore < Infinity) {
      this.playerYaw = Math.atan2(bestDir.x, bestDir.z);
    } else {
      this.playerYaw = Math.atan2(camForward.x, camForward.z);
    }

    this.spawnProjectile(true, origin, bestDir.multiplyScalar(22), 26, 0xffd275);
    this.emitHud();
  }

  public triggerLightPulse(): void {
    if (this.paused || this.pulseCooldown > 0 || this.stamina < 20) return;
    this.stamina = Math.max(0, this.stamina - 20);
    this.pulseCooldown = 3.2;
    this.staffSwingTimer = 0.3;

    const isl = this.getActiveIsland();
    this.particles.spawnShockwave(this.physics.position, 0xffcf6b, 6.8, 0.45);
    this.particles.spawnBurst(
      this.physics.position.clone().add(new THREE.Vector3(0, 1.0, 0)),
      0x46f0c8,
      16,
      6.5,
    );

    // Damage & stagger nearby enemies
    for (const e of isl.enemies) {
      if (e.state === 'dead') continue;
      const dist = e.position.distanceTo(this.physics.position);
      if (dist <= 6.8) {
        this.damageEnemy(e, 45, true);
      }
    }

    // Also cleanse/activate nearby shrines or anchors!
    for (const obj of isl.objectives) {
      if (!obj.activated && obj.position.distanceTo(this.physics.position) <= 6.2) {
        this.activateObjective(isl, obj);
      }
    }
    this.emitHud();
  }

  public triggerInteract(): void {
    if (this.paused) return;
    const isl = this.getActiveIsland();

    // 1. Portals
    for (const p of isl.portals) {
      if (p.position.distanceTo(this.physics.position) <= 3.6) {
        this.teleportToBiome(p.targetBiomeId, true);
        return;
      }
    }

    // 2. Quest Objectives (shrines/spires/beacons/anchors)
    for (const obj of isl.objectives) {
      if (!obj.activated && obj.position.distanceTo(this.physics.position) <= 3.8) {
        this.activateObjective(isl, obj);
        return;
      }
    }

    // 3. Temple Crystal Altar
    if (isl.biomeId === 'temple' && isl.center.distanceTo(this.physics.position) <= 5.2) {
      if (this.collectedShards.size >= this.biomes.length) {
        this.triggerRestorationVictory();
      } else {
        this.callbacks.onToast(
          'Алтарь Кристалла Жизни',
          `Собрано осколков: ${this.collectedShards.size} из ${this.biomes.length}. Войдите в каменные порталы по краям Храма!`,
          4200,
        );
      }
      return;
    }

    // 4. NPC Dialogue
    if (isl.npcPos.distanceTo(this.physics.position) <= 4.0) {
      const biome = this.biomes.find((b) => b.id === isl.biomeId);
      if (biome) {
        this.callbacks.onToast(biome.npc_name, `«${biome.npc_dialogue}» — ${biome.lore_fragment}`, 6000);
      }
    }
  }

  private activateObjective(isl: IslandSceneRecord, obj: IslandSceneRecord['objectives'][number]): void {
    obj.activated = true;
    this.completedObjectives.add(obj.id);
    const activeHex = isl.accentColor.getHex();
    const mat = obj.coreMesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(activeHex);
    mat.emissive.setHex(activeHex);
    mat.emissiveIntensity = 1.35;
    obj.beaconLight.color.setHex(activeHex);
    obj.beaconLight.intensity = 4.2;

    this.particles.spawnBurst(obj.position.clone().add(new THREE.Vector3(0, 1.5, 0)), activeHex, 18, 6);
    this.callbacks.onProgressChanged(
      Array.from(this.collectedShards),
      Array.from(this.completedObjectives),
      this.activeBiomeId,
    );

    const doneCount = isl.objectives.filter((o) => o.activated).length;
    const totalCount = isl.objectives.length;
    if (doneCount >= totalCount) {
      this.callbacks.onToast(
        'Испытание пройдено!',
        'Печать снята — заберите сияющий осколок Кристалла!',
        4400,
      );
    } else {
      this.callbacks.onToast(obj.label, `Выполнено: ${doneCount} из ${totalCount}`, 3000);
    }
  }

  private isShardUnlocked(isl: IslandSceneRecord): boolean {
    if (isl.biomeId === 'temple') {
      return isl.enemies.every((e) => e.state === 'dead');
    }
    const objectivesDone = isl.objectives.every((o) => o.activated);
    const bossDead = isl.enemies.filter((e) => e.isBoss).every((e) => e.state === 'dead');
    return objectivesDone && bossDead;
  }

  private spawnProjectile(
    fromPlayer: boolean,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    damage: number,
    colorHex: number,
  ): void {
    const geom = fromPlayer ? this.playerBoltGeom : this.enemyBoltGeom;
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.projectiles.push({
      fromPlayer,
      position: pos,
      velocity: vel,
      radius: fromPlayer ? 0.45 : 0.5,
      damage,
      life: 1.5,
      mesh,
    });
  }

  private clearProjectiles(): void {
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.projectiles = [];
    for (const o of this.healthOrbs) {
      this.scene.remove(o.mesh);
      (o.mesh.material as THREE.Material).dispose();
    }
    this.healthOrbs = [];
  }

  private damageEnemy(enemy: IslandSceneRecord['enemies'][number], amount: number, stagger = false): void {
    if (enemy.state === 'dead') return;
    enemy.hp = Math.max(0, enemy.hp - amount);
    enemy.hitFlashTimer = 0.14;
    if (stagger) {
      enemy.state = 'stagger';
      enemy.stateTimer = 0.65;
    }
    this.particles.spawnBurst(enemy.position.clone().add(new THREE.Vector3(0, 1.1, 0)), 0xffa64d, 8, 4);

    if (enemy.hp <= 0) {
      enemy.state = 'dead';
      enemy.mesh.visible = false;
      this.particles.spawnBurst(enemy.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 0x9c4dff, 20, 6.5);

      // Drop healing orb
      const orbMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.28, 0),
        new THREE.MeshBasicMaterial({ color: 0x46f0c8 }),
      );
      const orbPos = enemy.position.clone().add(new THREE.Vector3(0, 0.9, 0));
      orbMesh.position.copy(orbPos);
      this.scene.add(orbMesh);
      this.healthOrbs.push({ position: orbPos, value: 25, life: 18, mesh: orbMesh });

      const isl = this.getActiveIsland();
      if (this.isShardUnlocked(isl) && !this.collectedShards.has(isl.biomeId)) {
        this.callbacks.onToast(
          `${enemy.name} повержен!`,
          'Осколок Кристалла теперь открыт — подойдите и заберите его.',
          3800,
        );
      }
    }
  }

  private hurtPlayer(amount: number): void {
    if (this.invulnTimer > 0) return;
    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = 0.65;
    this.callbacks.onDamageFlash();
    if (this.hp <= 0) {
      this.hp = this.maxHp;
      this.stamina = this.maxStamina;
      this.teleportToBiome('temple', false);
      this.callbacks.onToast(
        'Силы иссякли',
        'Искры друзей вернули вас к Алтарю Древнего Храма. Собранные осколки сохранены!',
        4800,
      );
    }
  }

  private triggerRestorationVictory(): void {
    if (this.victoryTriggered) return;
    this.victoryTriggered = true;
    this.particles.spawnShockwave(new THREE.Vector3(0, 1.2, 0), 0xf4c96b, 16, 1.0);
    this.callbacks.onRestorationComplete();
  }

  private computeMoveInputWorld(): THREE.Vector3 {
    let forward = 0;
    let strafe = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    forward -= this.virtualMove.y;
    strafe += this.virtualMove.x;

    const dir = new THREE.Vector3();
    if (Math.abs(forward) > 0.05 || Math.abs(strafe) > 0.05) {
      const f = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
      const r = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
      dir.addScaledVector(f, forward).addScaledVector(r, strafe).normalize();
    }
    return dir;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: true });
  }

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Tab' || e.code === 'KeyM') {
      e.preventDefault();
      this.callbacks.onToggleCodex();
      return;
    }

    if (this.paused) return;
    this.keys.add(e.code);

    if (e.code === 'Space') {
      e.preventDefault();
      this.requestJump();
    } else if (e.code === 'KeyQ') {
      e.preventDefault();
      this.triggerLightPulse();
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      this.triggerInteract();
    } else if (e.code === 'KeyF' || e.code === 'KeyJ') {
      e.preventDefault();
      this.triggerSpark();
    } else if (e.code === 'KeyC' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.triggerDash();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.dragging = true;
    this.dragMoved = false;
    this.lastPointer.set(e.clientX, e.clientY);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) this.dragMoved = true;
    this.camYaw -= dx * 0.0055;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.004, 0.16, 1.15);
    this.lastPointer.set(e.clientX, e.clientY);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    if (!this.dragMoved && !this.paused && e.target === this.canvas && e.button === 0) {
      this.triggerSpark();
    }
  };

  private onWheel = (e: WheelEvent): void => {
    this.targetCamDist = THREE.MathUtils.clamp(this.targetCamDist + e.deltaY * 0.01, 7.5, 22);
  };

  private animate = (timestamp?: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    this.timer.update(timestamp);
    const frameDt = Math.min(this.timer.getDelta(), 0.05);
    const elapsed = this.timer.getElapsed();

    this.fpsFrames++;
    this.fpsTimer += frameDt;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    if (!this.paused) {
      this.accumulator += frameDt;
      while (this.accumulator >= FIXED_DT) {
        this.stepSimulation(FIXED_DT, elapsed);
        this.accumulator -= FIXED_DT;
      }
    }

    this.updateVisualAtmosphere(frameDt, elapsed);
    this.updateCamera();

    this.hudEmitTimer += frameDt;
    if (this.hudEmitTimer >= 0.08) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }

    this.renderer?.render(this.scene, this.camera);
  };

  private stepSimulation(dt: number, elapsed: number): void {
    const isl = this.getActiveIsland();
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.sparkCooldown = Math.max(0, this.sparkCooldown - dt);
    this.pulseCooldown = Math.max(0, this.pulseCooldown - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.staffSwingTimer = Math.max(0, this.staffSwingTimer - dt);

    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const moveDir = this.computeMoveInputWorld();
    if (sprinting && moveDir.lengthSq() > 0.1 && this.physics.dashTimer <= 0) {
      this.stamina = Math.max(0, this.stamina - 14 * dt);
    } else {
      this.stamina = Math.min(this.maxStamina, this.stamina + 20 * dt);
    }

    const wantSprint = sprinting && this.stamina > 3;
    const { jumped } = stepCharacterPhysics(
      this.physics,
      moveDir,
      wantSprint,
      this.jumpRequested,
      isl.colliders,
      dt,
      () => {
        this.hurtPlayer(10);
        this.callbacks.onToast('Падение со скалы', 'Ветер вернул вас на тропу (-10 Здоровья).', 2600);
      },
    );
    this.jumpRequested = false;

    if (jumped) {
      this.particles.spawnBurst(this.physics.position, 0x8f8270, 6, 2.5);
    }

    if (moveDir.lengthSq() > 0.01 && this.physics.dashTimer <= 0) {
      this.playerYaw = Math.atan2(moveDir.x, moveDir.z);
      this.walkAnimTime += dt * (wantSprint ? 13 : 9);
    } else {
      this.walkAnimTime = 0;
    }

    // Update Hero Rig
    this.world.heroRig.root.position.copy(this.physics.position);
    this.world.heroRig.root.rotation.y = this.playerYaw;
    const legSwing = Math.sin(this.walkAnimTime) * 0.42;
    this.world.heroRig.leftLeg.rotation.x = legSwing;
    this.world.heroRig.rightLeg.rotation.x = -legSwing;
    this.world.heroRig.staffArm.rotation.x = this.staffSwingTimer > 0 ? -0.9 : legSwing * 0.25;

    // Companion Wisps & helpful auto-sparks
    this.companionFireTimer -= dt;
    this.world.companionWisps.forEach((wisp, idx) => {
      const ang = this.playerYaw + Math.PI + (idx === 0 ? -0.75 : 0.75) + Math.sin(elapsed * 2 + idx) * 0.25;
      const target = new THREE.Vector3(
        this.physics.position.x + Math.sin(ang) * 1.65,
        this.physics.position.y + 1.55 + Math.sin(elapsed * 3 + idx * 2) * 0.22,
        this.physics.position.z + Math.cos(ang) * 1.65,
      );
      wisp.position.lerp(target, 0.14);
      wisp.rotation.y = elapsed * 2.5;
    });

    if (this.companionFireTimer <= 0) {
      const targetEnemy = isl.enemies.find(
        (e) => e.state !== 'dead' && e.position.distanceTo(this.physics.position) < 11,
      );
      if (targetEnemy) {
        this.companionFireTimer = 2.6;
        const wispPos = this.world.companionWisps[0].position.clone();
        const dir = targetEnemy.position
          .clone()
          .add(new THREE.Vector3(0, 1.0, 0))
          .sub(wispPos)
          .normalize();
        this.spawnProjectile(true, wispPos, dir.multiplyScalar(17), 12, 0x7ac5ff);
      } else {
        this.companionFireTimer = 0.6;
      }
    }

    // Update Enemies AI
    this.updateEnemies(isl, dt);

    // Update Projectiles
    this.updateProjectiles(isl, dt);

    // Update Health Orbs
    for (let i = this.healthOrbs.length - 1; i >= 0; i--) {
      const orb = this.healthOrbs[i];
      orb.life -= dt;
      orb.mesh.rotation.y += dt * 3;
      orb.mesh.position.y = orb.position.y + Math.sin(elapsed * 4 + i) * 0.14;
      if (orb.position.distanceTo(this.physics.position) < 1.8) {
        this.hp = Math.min(this.maxHp, this.hp + orb.value);
        this.particles.spawnBurst(orb.position, 0x46f0c8, 8, 3);
        this.scene.remove(orb.mesh);
        (orb.mesh.material as THREE.Material).dispose();
        this.healthOrbs.splice(i, 1);
      } else if (orb.life <= 0) {
        this.scene.remove(orb.mesh);
        (orb.mesh.material as THREE.Material).dispose();
        this.healthOrbs.splice(i, 1);
      }
    }

    // Shard Pickup Check
    if (isl.shardGroup.visible && isl.shardPos.distanceTo(this.physics.position) < 2.2) {
      if (!this.isShardUnlocked(isl)) {
        this.callbacks.onToast(
          'Осколок запечатан',
          isl.biomeId === 'temple'
            ? 'Победите стражей Ордена Теней в северном святилище!'
            : 'Выполните задания мира (очистите алтари/маяки и победите босса)!',
          2600,
        );
      } else {
        isl.shardGroup.visible = false;
        this.collectedShards.add(isl.biomeId);
        this.particles.spawnShockwave(isl.shardPos, isl.accentColor.getHex(), 6, 0.55);
        this.particles.spawnBurst(isl.shardPos, isl.accentColor.getHex(), 26, 7);
        this.callbacks.onProgressChanged(
          Array.from(this.collectedShards),
          Array.from(this.completedObjectives),
          this.activeBiomeId,
        );
        const biome = this.biomes.find((b) => b.id === isl.biomeId);
        this.callbacks.onToast(
          `Осколок собран: ${biome?.shard_name ?? isl.biomeId}!`,
          `Собрано ${this.collectedShards.size} из ${this.biomes.length}. Родной мир оживает!`,
          4800,
        );
        if (this.collectedShards.size >= this.biomes.length) {
          this.triggerRestorationVictory();
        }
      }
    }

    this.particles.update(dt);
  }

  private updateEnemies(isl: IslandSceneRecord, dt: number): void {
    for (const e of isl.enemies) {
      if (e.state === 'dead') continue;
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);

      const distToPlayer = e.position.distanceTo(this.physics.position);
      const tMat = e.telegraphRing.material as THREE.MeshBasicMaterial;

      if (e.state === 'stagger') {
        e.stateTimer -= dt;
        tMat.opacity = 0;
        if (e.stateTimer <= 0) e.state = 'chase';
      } else if (e.state === 'patrol') {
        tMat.opacity = 0;
        e.patrolAngle += dt * 0.85;
        const targetX = e.homePos.x + Math.cos(e.patrolAngle) * 2.2;
        const targetZ = e.homePos.z + Math.sin(e.patrolAngle) * 2.2;
        e.position.x = THREE.MathUtils.lerp(e.position.x, targetX, dt * 2.2);
        e.position.z = THREE.MathUtils.lerp(e.position.z, targetZ, dt * 2.2);
        if (distToPlayer <= e.aggroRange) {
          e.state = 'chase';
        }
      } else if (e.state === 'chase') {
        tMat.opacity = 0;
        if (distToPlayer > e.aggroRange * 1.65) {
          e.state = 'patrol';
        } else if (distToPlayer <= e.attackRange && e.attackCooldown <= 0) {
          e.state = 'windup';
          e.stateTimer = e.archetype === 'commander' ? 0.65 : 0.48;
        } else {
          const dir = this.physics.position.clone().sub(e.position);
          dir.y = 0;
          if (dir.lengthSq() > 0.01) {
            dir.normalize();
            e.position.addScaledVector(dir, e.moveSpeed * dt);
            e.mesh.rotation.y = Math.atan2(dir.x, dir.z);
          }
        }
      } else {
        // windup
        e.stateTimer -= dt;
        tMat.opacity = 0.72;
        const dir = this.physics.position.clone().sub(e.position);
        dir.y = 0;
        if (dir.lengthSq() > 0.01) e.mesh.rotation.y = Math.atan2(dir.x, dir.z);

        if (e.stateTimer <= 0) {
          tMat.opacity = 0;
          if (e.archetype === 'caster') {
            const origin = e.position.clone().add(new THREE.Vector3(0, 1.3, 0));
            const aim = this.physics.position
              .clone()
              .add(new THREE.Vector3(0, 1.0, 0))
              .sub(origin)
              .normalize();
            this.spawnProjectile(false, origin, aim.multiplyScalar(13.5), e.damage, 0xb84dff);
          } else if (e.archetype === 'commander') {
            this.particles.spawnShockwave(e.position, 0xff493b, 4.0, 0.38);
            if (e.position.distanceTo(this.physics.position) <= 4.0) {
              this.hurtPlayer(e.damage);
            }
            const origin = e.position.clone().add(new THREE.Vector3(0, 1.4, 0));
            const forward = this.physics.position.clone().sub(e.position).setY(0).normalize();
            [-0.28, 0, 0.28].forEach((offset) => {
              const ang = Math.atan2(forward.x, forward.z) + offset;
              const vel = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang)).multiplyScalar(12.5);
              this.spawnProjectile(false, origin.clone(), vel, 14, 0xff493b);
            });
          } else {
            // Scout melee lunge
            if (e.position.distanceTo(this.physics.position) <= 2.9) {
              this.hurtPlayer(e.damage);
            }
          }
          e.attackCooldown = e.archetype === 'commander' ? 2.1 : 1.7;
          e.state = 'chase';
        }
      }

      // Snap enemy Y smoothly onto island height (preserve elevated platforms if near homePos)
      const relX = e.position.x - isl.center.x;
      const relZ = e.position.z - isl.center.z;
      const surfY = isl.center.y + sampleIslandHeight(isl.biomeId, relX, relZ);
      e.position.y = Math.max(surfY, e.homePos.y > isl.center.y + 2 ? e.homePos.y : surfY);
      e.mesh.position.copy(e.position);
      e.mesh.scale.setScalar(e.hitFlashTimer > 0 ? 1.12 : 1.0);
    }
  }

  private updateProjectiles(isl: IslandSceneRecord, dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.position.addScaledVector(p.velocity, dt);
      p.mesh.position.copy(p.position);
      p.mesh.rotation.x += dt * 8;
      p.mesh.rotation.y += dt * 8;

      let remove = p.life <= 0;

      if (!remove && p.fromPlayer) {
        for (const e of isl.enemies) {
          if (e.state === 'dead') continue;
          const center = e.position.clone().add(new THREE.Vector3(0, 1.0, 0));
          if (center.distanceTo(p.position) <= (e.isBoss ? 1.4 : 1.0)) {
            this.damageEnemy(e, p.damage, false);
            remove = true;
            break;
          }
        }
      } else if (!remove && !p.fromPlayer) {
        const heroCenter = this.physics.position.clone().add(new THREE.Vector3(0, 1.0, 0));
        if (heroCenter.distanceTo(p.position) <= 0.9) {
          this.hurtPlayer(p.damage);
          remove = true;
        }
      }

      if (remove) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateVisualAtmosphere(dt: number, elapsed: number): void {
    const total = Math.max(1, this.biomes.length);
    const restoration = this.collectedShards.size / total;

    const restoredHorizon = new THREE.Color(0x4c7491);
    const desired = this.targetFog.clone().lerp(restoredHorizon, restoration * 0.5);
    this.currentFog.lerp(desired, Math.min(1, dt * 3.5));
    this.scene.background = this.currentFog;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.currentFog);
      this.scene.fog.density = THREE.MathUtils.lerp(0.0082, 0.0045, restoration);
    }

    // Flicker lanterns gently with subtle volumetric halo pulsing
    for (const fl of this.world.flickerLights) {
      const wave = Math.sin(elapsed * 7.2 + fl.phase) * 0.35 + Math.sin(elapsed * 13.7 + fl.phase) * 0.2;
      fl.light.intensity = fl.baseIntensity + wave;
      fl.halo.scale.setScalar(2.6 + wave * 0.45);
    }
    this.world.heroRig.lanternLight.intensity = 5.4 + Math.sin(elapsed * 8.5) * 0.4;

    // Animate cozy chimney smoke wisps drifting skyward
    for (const puff of this.world.chimneySmoke) {
      const cycle = (((elapsed * 0.42 + puff.phase) % 1) + 1) % 1;
      puff.mesh.position.set(
        puff.basePos.x + Math.sin(elapsed * 1.1 + puff.phase * 6) * 0.32 + cycle * 0.55,
        puff.basePos.y + cycle * 3.8,
        puff.basePos.z + Math.cos(elapsed * 0.9 + puff.phase * 4) * 0.24,
      );
      puff.mesh.scale.setScalar(0.65 + cycle * 1.45);
      const mat = puff.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.sin(cycle * Math.PI) * 0.36;
    }

    // Trees bloom from warm autumn-amber into lush living emerald-gold
    const withered = new THREE.Color(0x9c6030);
    const living = new THREE.Color(0x37c979);
    this.world.treeCanopies.forEach(({ mesh, mat }, idx) => {
      const s = THREE.MathUtils.lerp(0.8, 1.24, restoration);
      mesh.scale.setScalar(s + Math.sin(elapsed * 1.4 + idx) * 0.025);
      mat.color.copy(withered).lerp(living, restoration);
      mat.emissiveIntensity = THREE.MathUtils.lerp(0.06, 0.32, restoration);
    });

    // Center Crystal shards coalesce as shards are collected
    this.world.centerCrystalGroup.rotation.y = elapsed * (0.4 + restoration * 0.45);
    this.world.centerShardMeshes.forEach((sMesh, idx) => {
      const restored = idx < this.collectedShards.size;
      const spread = restored ? 0.38 : 2.15;
      const ang = (idx / 5) * Math.PI * 2 + elapsed * (restored ? 0.4 : 0.75);
      const bob = Math.sin(elapsed * 2 + idx) * (restored ? 0.12 : 0.45);
      sMesh.position.lerp(new THREE.Vector3(Math.cos(ang) * spread, bob, Math.sin(ang) * spread), 0.1);
      sMesh.rotation.y = elapsed + idx;
      const mat = sMesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = restored ? 1.35 : 0.48;
    });

    const beamMat = this.world.restorationBeam.material as THREE.MeshBasicMaterial;
    beamMat.opacity = THREE.MathUtils.lerp(0, 0.32, Math.pow(restoration, 1.4));

    // Rotate portals & shards & objectives
    this.world.islands.forEach((isl) => {
      isl.portals.forEach((p, idx) => {
        p.ring.rotation.z = elapsed * (0.75 + idx * 0.1);
      });
      if (isl.shardGroup.visible) {
        isl.shardGroup.rotation.y = elapsed * 1.4;
        isl.shardGroup.position.y = isl.shardPos.y + Math.sin(elapsed * 2.2) * 0.22;
      }
      isl.objectives.forEach((obj, oIdx) => {
        obj.coreMesh.rotation.y = elapsed * 1.3 + oIdx;
      });
    });

    // Meteors
    const meteorSpeed = THREE.MathUtils.lerp(1.0, 0.25, restoration);
    for (const m of this.world.meteors) {
      m.life += dt;
      m.mesh.position.addScaledVector(m.vel, dt * meteorSpeed);
      if (m.life >= m.maxLife || m.mesh.position.y < -15) {
        m.life = 0;
        m.mesh.position.set(
          this.getActiveIsland().center.x + (Math.random() - 0.5) * 120,
          55 + Math.random() * 25,
          this.getActiveIsland().center.z + (Math.random() - 0.5) * 120,
        );
        m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
      }
    }

    this.world.fireflyPoints.position.copy(this.getActiveIsland().center);
    this.world.fireflyPoints.rotation.y = elapsed * 0.06;
  }

  private updateCamera(): void {
    this.camDist = THREE.MathUtils.lerp(this.camDist, this.targetCamDist, 0.12);
    const lookTarget = this.physics.position.clone().add(new THREE.Vector3(0, 1.45, 0));
    const camPos = new THREE.Vector3(
      lookTarget.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * this.camDist,
      lookTarget.y + Math.sin(this.camPitch) * this.camDist,
      lookTarget.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * this.camDist,
    );
    this.camera.position.lerp(camPos, 0.18);
    this.camera.lookAt(lookTarget);
  }

  private emitHud(): void {
    const isl = this.getActiveIsland();
    const biome = this.biomes.find((b) => b.id === isl.biomeId);

    // Quest summary
    let questTitle: string;
    let questProgressText: string;
    if (isl.biomeId === 'temple') {
      const alive = isl.enemies.filter((e) => e.state !== 'dead').length;
      if (this.collectedShards.has('temple')) {
        questTitle = 'Исследуйте порталы';
        questProgressText = `Собрано осколков: ${this.collectedShards.size} / ${this.biomes.length}`;
      } else if (alive > 0) {
        questTitle = 'Северное святилище';
        questProgressText = `Изгоните лазутчиков теней (осталось: ${alive})`;
      } else {
        questTitle = 'Осколок свободен';
        questProgressText = 'Заберите Осколок Первого Света на севере Храма';
      }
    } else {
      const done = isl.objectives.filter((o) => o.activated).length;
      const tot = isl.objectives.length;
      const boss = isl.enemies.find((e) => e.isBoss && e.state !== 'dead');
      questTitle = biome?.name ?? isl.biomeId;
      if (this.collectedShards.has(isl.biomeId)) {
        questProgressText = 'Осколок собран! Вернитесь через портал в Храм.';
      } else if (done < tot) {
        questProgressText = `${isl.objectives[0].label}: ${done} / ${tot}`;
      } else if (boss) {
        questProgressText = `Победите босса: ${boss.name}`;
      } else {
        questProgressText = `Заберите ${biome?.shard_name ?? 'осколок'}!`;
      }
    }

    // Active boss bar
    const boss = isl.enemies.find(
      (e) => e.isBoss && e.state !== 'dead' && e.position.distanceTo(this.physics.position) < 18,
    );

    // Contextual [E] prompt
    let prompt: string | null = null;
    for (const p of isl.portals) {
      if (p.position.distanceTo(this.physics.position) <= 3.6) {
        const target = this.biomes.find((b) => b.id === p.targetBiomeId);
        prompt = `[E] Войти в портал: ${target?.name ?? p.targetBiomeId}`;
        break;
      }
    }
    if (!prompt) {
      for (const obj of isl.objectives) {
        if (!obj.activated && obj.position.distanceTo(this.physics.position) <= 3.8) {
          prompt = `[E] или [Q] — ${obj.label}`;
          break;
        }
      }
    }
    if (!prompt && isl.biomeId === 'temple' && isl.center.distanceTo(this.physics.position) <= 5.2) {
      prompt = '[E] Алтарь Кристалла Жизни';
    }
    if (!prompt && isl.npcPos.distanceTo(this.physics.position) <= 4.0) {
      prompt = `[E] Поговорить: ${biome?.npc_name ?? 'Хранитель'}`;
    }

    // Minimap markers
    const markers: MinimapMarker[] = [];
    isl.portals.forEach((p) => {
      markers.push({ x: p.position.x - isl.center.x, z: p.position.z - isl.center.z, kind: 'portal' });
    });
    markers.push({ x: isl.npcPos.x - isl.center.x, z: isl.npcPos.z - isl.center.z, kind: 'npc' });
    isl.objectives.forEach((o) => {
      markers.push({
        x: o.position.x - isl.center.x,
        z: o.position.z - isl.center.z,
        kind: 'objective',
        active: !o.activated,
      });
    });
    isl.enemies.forEach((e) => {
      if (e.state !== 'dead') {
        markers.push({ x: e.position.x - isl.center.x, z: e.position.z - isl.center.z, kind: 'enemy' });
      }
    });
    if (isl.shardGroup.visible) {
      markers.push({ x: isl.shardPos.x - isl.center.x, z: isl.shardPos.z - isl.center.z, kind: 'shard' });
    }

    this.callbacks.onHudUpdate({
      biomeId: isl.biomeId,
      biomeName: biome?.name ?? isl.biomeId,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      stamina: Math.round(this.stamina),
      maxStamina: this.maxStamina,
      shardsCollected: this.collectedShards.size,
      totalShards: this.biomes.length,
      questTitle,
      questProgressText,
      pulseCooldownRatio: Math.min(1, this.pulseCooldown / 3.2),
      dashCooldownRatio: Math.min(1, this.dashCooldown / 1.25),
      sparkCooldownRatio: Math.min(1, this.sparkCooldown / 0.34),
      bossName: boss ? boss.name : null,
      bossHp: boss ? Math.round(boss.hp) : 0,
      bossMaxHp: boss ? boss.maxHp : 1,
      interactPrompt: prompt,
      fps: this.currentFps,
      playerRelX: this.physics.position.x - isl.center.x,
      playerRelZ: this.physics.position.z - isl.center.z,
      playerYaw: this.playerYaw,
      islandRadius: isl.radius,
      minimapMarkers: markers,
    });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.clearProjectiles();
    this.particles.dispose();
    this.timer.dispose();
    this.envRenderTarget?.dispose();
    this.renderer?.dispose();
  }
}

export function renderMinimap(canvas: HTMLCanvasElement, hud: EngineHudState): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const scale = (w * 0.43) / Math.max(10, hud.islandRadius);

  ctx.clearRect(0, 0, w, h);

  // Dark parchment/compass radar disc
  ctx.fillStyle = '#0d111a';
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.47, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(218, 174, 96, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.43, 0, Math.PI * 2);
  ctx.stroke();

  for (const m of hud.minimapMarkers) {
    const mx = cx + m.x * scale;
    const my = cy + m.z * scale;
    if (m.kind === 'portal') {
      ctx.strokeStyle = '#5cb8ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, 4.2, 0, Math.PI * 2);
      ctx.stroke();
    } else if (m.kind === 'npc') {
      ctx.fillStyle = '#f4c96b';
      ctx.fillRect(mx - 2.5, my - 2.5, 5, 5);
    } else if (m.kind === 'objective') {
      ctx.fillStyle = m.active ? '#46f0c8' : '#3d594b';
      ctx.fillRect(mx - 3, my - 3, 6, 6);
    } else if (m.kind === 'enemy') {
      ctx.fillStyle = '#ff574d';
      ctx.beginPath();
      ctx.arc(mx, my, 3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#ffe588';
      ctx.beginPath();
      ctx.arc(mx, my, 4.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Player heading arrow
  const px = cx + hud.playerRelX * scale;
  const py = cy + hud.playerRelZ * scale;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-hud.playerYaw + Math.PI);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -5.5);
  ctx.lineTo(4, 4.5);
  ctx.lineTo(-4, 4.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
