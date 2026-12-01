import * as THREE from 'three';
import type { BiomeRecord } from '../data/lore';
import { sampleIslandHeight, type IslandColliders } from './physics';
import {
  createGroundTexture,
  createSignpostLabelTexture,
  createSkyDomeTexture,
  createStoneTexture,
  createWoodTexture,
} from './textures';
import type { BiomeQuestObjective, EnemyArchetype, EnemyEntity } from './types';

export interface PortalLink {
  targetBiomeId: string;
  position: THREE.Vector3;
  ring: THREE.Mesh;
  innerGlow: THREE.Mesh;
}

export interface IslandSceneRecord {
  biomeId: string;
  center: THREE.Vector3;
  radius: number;
  fogColor: THREE.Color;
  accentColor: THREE.Color;
  colliders: IslandColliders;
  portals: PortalLink[];
  npcPos: THREE.Vector3;
  npcGroup: THREE.Group;
  shardPos: THREE.Vector3;
  shardGroup: THREE.Group;
  objectives: BiomeQuestObjective[];
  enemies: EnemyEntity[];
}

export interface FlickerLight {
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
}

export interface HeroRig {
  root: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  staffArm: THREE.Group;
  lanternLight: THREE.PointLight;
}

export interface BuiltWorld {
  islands: Map<string, IslandSceneRecord>;
  centerCrystalGroup: THREE.Group;
  centerShardMeshes: THREE.Mesh[];
  restorationBeam: THREE.Mesh;
  treeCanopies: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }>;
  flickerLights: FlickerLight[];
  fireflyPoints: THREE.Points;
  skyDome: THREE.Mesh;
  heroRig: HeroRig;
  companionWisps: THREE.Mesh[];
  meteors: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; life: number; maxLife: number }>;
}

const ISLAND_COORDS: THREE.Vector3[] = [
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 2, -68),
  new THREE.Vector3(68, 5, 0),
  new THREE.Vector3(0, -2, 68),
  new THREE.Vector3(-68, 6, 0),
];

function createGroundMesh(biomeId: string, radius: number): THREE.Mesh {
  const geom = new THREE.CylinderGeometry(radius, radius * 0.84, 3.6, 36, 1);
  // Displace top cap vertices gently using sampleIslandHeight
  const posAttr = geom.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (y > 1.5) {
      const h = sampleIslandHeight(biomeId, x, z);
      posAttr.setY(i, h);
    } else if (y < -1.5) {
      posAttr.setY(i, -3.6);
    }
  }
  geom.computeVertexNormals();

  const { map, roughnessMap } = createGroundTexture(biomeId);
  const mat = new THREE.MeshStandardMaterial({
    map,
    roughnessMap,
    roughness: 0.78,
    metalness: 0.14,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function addLanternPost(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  flickers: FlickerLight[],
  colliders?: IslandColliders,
  colorHex = 0xffa64d,
  addPointLight = true,
): void {
  const group = new THREE.Group();
  group.position.copy(pos);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 2.8, 7), woodMat);
  post.position.y = 1.4;
  post.castShadow = true;
  group.add(post);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.11, 0.11), woodMat);
  arm.position.set(0.35, 2.68, 0);
  arm.castShadow = true;
  group.add(arm);

  const lanternCage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.14, 0.42, 6),
    ironMat,
  );
  lanternCage.position.set(0.68, 2.34, 0);
  group.add(lanternCage);

  const flame = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshBasicMaterial({ color: colorHex }),
  );
  flame.position.set(0.68, 2.32, 0);
  group.add(flame);

  if (addPointLight) {
    const pt = new THREE.PointLight(colorHex, 4.2, 16, 1.5);
    pt.position.set(0.68, 2.3, 0);
    group.add(pt);
    flickers.push({ light: pt, baseIntensity: 4.2, phase: Math.random() * Math.PI * 2 });
  }

  scene.add(group);
  if (colliders) {
    colliders.cylinders.push({
      x: pos.x,
      z: pos.z,
      minY: pos.y,
      maxY: pos.y + 3.0,
      radius: 0.25,
    });
  }
}

function addMedievalSignpost(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  stoneMat: THREE.Material,
  flickers: FlickerLight[],
  colliders: IslandColliders,
): void {
  const group = new THREE.Group();
  group.position.copy(pos);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 3.6, 8), woodMat);
  post.position.y = 1.8;
  post.castShadow = true;
  group.add(post);

  const labels = ['Изумрудные дебри', 'Архипелаг ветров', 'Город Эха', 'Пепельная цитадель'];
  labels.forEach((lbl, idx) => {
    const tex = createSignpostLabelTexture(lbl);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.34, 0.08), boardMat);
    board.position.set(-0.45, 3.1 - idx * 0.42, 0.05);
    board.rotation.y = (idx - 1.5) * 0.16;
    board.castShadow = true;
    group.add(board);
  });

  // Hanging brass/iron lantern on right arm (direct bard.mafigrad.com crossroads motif)
  const crossArm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.14), woodMat);
  crossArm.position.set(0.45, 3.35, 0);
  group.add(crossArm);

  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 5), ironMat);
  chain.position.set(0.86, 3.08, 0);
  group.add(chain);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.2, 6), ironMat);
  cap.position.set(0.86, 2.84, 0);
  group.add(cap);

  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb85c }),
  );
  bulb.position.set(0.86, 2.65, 0);
  group.add(bulb);

  const pt = new THREE.PointLight(0xffa442, 6.2, 18, 1.4);
  pt.position.set(0.86, 2.65, 0);
  group.add(pt);
  flickers.push({ light: pt, baseIntensity: 6.2, phase: 0.7 });

  // Carved milestone rune rock at the base of the signpost
  const mileStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), stoneMat);
  mileStone.scale.set(0.85, 1.45, 0.65);
  mileStone.position.set(0.52, 0.52, 0.25);
  mileStone.castShadow = true;
  group.add(mileStone);

  const runeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.03, 6, 16),
    new THREE.MeshBasicMaterial({ color: 0xf4c96b }),
  );
  runeRing.position.set(0.52, 0.65, 0.56);
  group.add(runeRing);

  scene.add(group);
  colliders.cylinders.push({
    x: pos.x,
    z: pos.z,
    minY: pos.y,
    maxY: pos.y + 3.6,
    radius: 0.55,
  });
}

function addPineTree(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  woodMat: THREE.Material,
  foliageMat: THREE.Material,
  scale: number,
  colliders: IslandColliders,
): void {
  const tree = new THREE.Group();
  tree.position.copy(pos);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18 * scale, 0.34 * scale, 2.4 * scale, 7),
    woodMat,
  );
  trunk.position.y = 1.2 * scale;
  trunk.castShadow = true;
  tree.add(trunk);

  for (let tier = 0; tier < 3; tier++) {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry((1.7 - tier * 0.38) * scale, (2.2 - tier * 0.25) * scale, 7),
      foliageMat,
    );
    cone.position.y = (2.4 + tier * 1.15) * scale;
    cone.castShadow = true;
    tree.add(cone);
  }

  scene.add(tree);
  colliders.cylinders.push({
    x: pos.x,
    z: pos.z,
    minY: pos.y,
    maxY: pos.y + 4.5 * scale,
    radius: 0.48 * scale,
  });
}

function buildPortalArch(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  lookAtTarget: THREE.Vector3,
  accentColor: THREE.Color,
  stoneMat: THREE.Material,
): { ring: THREE.Mesh; innerGlow: THREE.Mesh } {
  const archGroup = new THREE.Group();
  archGroup.position.copy(pos);
  archGroup.lookAt(lookAtTarget.x, pos.y, lookAtTarget.z);

  const leftCol = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.4, 0.55), stoneMat);
  leftCol.position.set(-1.55, 0.2, 0);
  leftCol.castShadow = true;
  archGroup.add(leftCol);

  const rightCol = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.4, 0.55), stoneMat);
  rightCol.position.set(1.55, 0.2, 0);
  rightCol.castShadow = true;
  archGroup.add(rightCol);

  const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.52, 0.68), stoneMat);
  lintel.position.set(0, 1.95, 0);
  lintel.castShadow = true;
  archGroup.add(lintel);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.22, 0.12, 10, 28),
    new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.15,
      roughness: 0.25,
    }),
  );
  ring.position.set(0, 0.25, 0);
  archGroup.add(ring);

  const innerGlow = new THREE.Mesh(
    new THREE.CircleGeometry(1.12, 24),
    new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
    }),
  );
  innerGlow.position.set(0, 0.25, 0);
  archGroup.add(innerGlow);

  scene.add(archGroup);
  return { ring, innerGlow };
}

function buildEnemyMesh(archetype: EnemyArchetype): {
  mesh: THREE.Group;
  telegraphRing: THREE.Mesh;
} {
  const group = new THREE.Group();
  const robeColor = archetype === 'commander' ? 0x1b0b12 : archetype === 'caster' ? 0x191229 : 0x141722;
  const trimColor = archetype === 'commander' ? 0xff493b : archetype === 'caster' ? 0xb455ff : 0xff5e57;
  const scale = archetype === 'commander' ? 1.55 : archetype === 'caster' ? 1.12 : 1.0;

  const robe = new THREE.Mesh(
    new THREE.ConeGeometry(0.52 * scale, 1.55 * scale, 7),
    new THREE.MeshStandardMaterial({
      color: robeColor,
      emissive: trimColor,
      emissiveIntensity: 0.16,
      roughness: 0.72,
      flatShading: true,
    }),
  );
  robe.position.y = 0.8 * scale;
  robe.castShadow = true;
  group.add(robe);

  const hood = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32 * scale, 0),
    new THREE.MeshStandardMaterial({
      color: 0x0d0d14,
      roughness: 0.6,
      flatShading: true,
    }),
  );
  hood.position.y = 1.68 * scale;
  group.add(hood);

  const eyeCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.12 * scale, 8, 8),
    new THREE.MeshBasicMaterial({ color: trimColor }),
  );
  eyeCore.position.set(0, 1.65 * scale, 0.24 * scale);
  group.add(eyeCore);

  if (archetype === 'commander') {
    [-0.25, 0.25].forEach((sx) => {
      const horn = new THREE.Mesh(
        new THREE.ConeGeometry(0.12, 0.65, 5),
        new THREE.MeshStandardMaterial({ color: 0x2b1218, emissive: 0x801515, emissiveIntensity: 0.5 }),
      );
      horn.position.set(sx, 2.8, 0);
      horn.rotation.z = sx > 0 ? -0.35 : 0.35;
      group.add(horn);
    });
  }

  const telegraphRing = new THREE.Mesh(
    new THREE.RingGeometry(1.1 * scale, 1.45 * scale, 28),
    new THREE.MeshBasicMaterial({
      color: 0xff4238,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    }),
  );
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.y = 0.08;
  group.add(telegraphRing);

  return { mesh: group, telegraphRing };
}

function buildNpcGroup(woodMat: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const cloak = new THREE.Mesh(
    new THREE.ConeGeometry(0.45, 1.4, 8),
    new THREE.MeshStandardMaterial({ color: 0x2c4236, roughness: 0.7, flatShading: true }),
  );
  cloak.position.y = 0.7;
  cloak.castShadow = true;
  group.add(cloak);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xe8cfb0, roughness: 0.6 }),
  );
  head.position.y = 1.54;
  group.add(head);

  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.9, 6), woodMat);
  staff.position.set(0.42, 0.95, 0.14);
  group.add(staff);

  const flame = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.16, 0),
    new THREE.MeshBasicMaterial({ color: 0xffd06b }),
  );
  flame.position.set(0.42, 1.96, 0.14);
  group.add(flame);

  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.7, 0.85, 24),
    new THREE.MeshBasicMaterial({ color: 0xf4c96b, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.06;
  group.add(halo);
  return group;
}

function buildHeroRig(woodMat: THREE.Material): HeroRig {
  const root = new THREE.Group();

  const legMat = new THREE.MeshStandardMaterial({ color: 0x241d1a, roughness: 0.8 });
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.2), legMat);
  leftLeg.position.set(-0.15, 0.28, 0);
  leftLeg.castShadow = true;
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.2), legMat);
  rightLeg.position.set(0.15, 0.28, 0);
  rightLeg.castShadow = true;
  root.add(rightLeg);

  const cloak = new THREE.Mesh(
    new THREE.ConeGeometry(0.44, 1.15, 8),
    new THREE.MeshStandardMaterial({ color: 0x273b4a, roughness: 0.68, flatShading: true }),
  );
  cloak.position.y = 0.95;
  cloak.castShadow = true;
  root.add(cloak);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xf0d5b8, roughness: 0.6 }),
  );
  head.position.y = 1.62;
  root.add(head);

  const hood = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.42, 7),
    new THREE.MeshStandardMaterial({ color: 0x1b2936, roughness: 0.72, flatShading: true }),
  );
  hood.position.set(0, 1.76, -0.04);
  hood.rotation.x = -0.2;
  root.add(hood);

  const staffArm = new THREE.Group();
  staffArm.position.set(0.44, 1.12, 0.08);
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.85, 6), woodMat);
  staff.position.y = 0.22;
  staffArm.add(staff);

  const lantern = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.18, 0),
    new THREE.MeshBasicMaterial({ color: 0xffd275 }),
  );
  lantern.position.set(0, 1.2, 0.08);
  staffArm.add(lantern);

  const lanternLight = new THREE.PointLight(0xffb85c, 4.6, 15, 1.5);
  lanternLight.position.set(0, 1.2, 0.08);
  staffArm.add(lanternLight);

  root.add(staffArm);

  return { root, leftLeg, rightLeg, staffArm, lanternLight };
}

export function buildMedievalWorld(
  scene: THREE.Scene,
  biomes: BiomeRecord[],
  collectedShards: Set<string>,
  completedObjectives: Set<string>,
  glowTexture: THREE.Texture,
): BuiltWorld {
  const stoneTex = createStoneTexture();
  const woodTex = createWoodTexture();

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex,
    roughness: 0.85,
    metalness: 0.1,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.88,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e24,
    roughness: 0.5,
    metalness: 0.75,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0x15251e,
    roughness: 0.86,
    flatShading: true,
  });
  const autumnMat = new THREE.MeshStandardMaterial({
    color: 0x623b21,
    roughness: 0.82,
    flatShading: true,
  });

  // Painterly Twilight Sky Dome
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(210, 32, 20),
    new THREE.MeshBasicMaterial({
      map: createSkyDomeTexture(),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  scene.add(skyDome);

  // Distant shooting meteors (story cataclysm reminder)
  const meteorGeom = new THREE.ConeGeometry(0.15, 3.6, 5);
  meteorGeom.rotateX(Math.PI * 0.5);
  const meteors: BuiltWorld['meteors'] = [];
  for (let i = 0; i < 8; i++) {
    const mesh = new THREE.Mesh(
      meteorGeom,
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xff9d4d : 0xffcf7a, transparent: true, opacity: 0.82 }),
    );
    mesh.position.set((Math.random() - 0.5) * 140, 52 + Math.random() * 25, (Math.random() - 0.5) * 140);
    scene.add(mesh);
    meteors.push({
      mesh,
      vel: new THREE.Vector3(-12, -19, -8),
      life: Math.random() * 3,
      maxLife: 3 + Math.random() * 2,
    });
  }

  const flickerLights: FlickerLight[] = [];
  const treeCanopies: BuiltWorld['treeCanopies'] = [];
  const centerCrystalGroup = new THREE.Group();
  const centerShardMeshes: THREE.Mesh[] = [];
  const islands = new Map<string, IslandSceneRecord>();

  // Ambient fireflies / embers
  const ffCount = 130;
  const ffPos = new Float32Array(ffCount * 3);
  for (let i = 0; i < ffCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = 2.5 + Math.random() * 17;
    ffPos[i * 3] = Math.cos(ang) * rad;
    ffPos[i * 3 + 1] = 0.7 + Math.random() * 4.8;
    ffPos[i * 3 + 2] = Math.sin(ang) * rad;
  }
  const ffGeom = new THREE.BufferGeometry();
  ffGeom.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  const fireflyPoints = new THREE.Points(
    ffGeom,
    new THREE.PointsMaterial({
      size: 0.65,
      color: 0xffcc70,
      transparent: true,
      opacity: 0.55,
      map: glowTexture,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  scene.add(fireflyPoints);

  const restorationBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 2.2, 46, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xf7d87c,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  restorationBeam.position.set(0, 23, 0);
  scene.add(restorationBeam);

  // Build 5 islands
  biomes.slice(0, 5).forEach((biome, idx) => {
    const center = ISLAND_COORDS[idx] ?? new THREE.Vector3(idx * 65, 0, -65);
    const radius = idx === 0 ? 20 : idx === 2 ? 20 : 19;
    const accentColor = new THREE.Color(biome.accent_hex || '#f4c96b');
    const fogColor = new THREE.Color(biome.fog_hex || '#0c1322');

    const ground = createGroundMesh(biome.id, radius);
    ground.position.copy(center);
    scene.add(ground);

    const colliders: IslandColliders = {
      biomeId: biome.id,
      center: center.clone(),
      radius,
      cylinders: [],
      boxes: [],
      spawnPoint: center.clone().add(
        idx === 0
          ? new THREE.Vector3(-1.4, sampleIslandHeight(biome.id, -1.4, 8.2), 8.2)
          : new THREE.Vector3(0, sampleIslandHeight(biome.id, 0, 8.8), 8.8),
      ),
    };

    const portals: PortalLink[] = [];
    const objectives: BiomeQuestObjective[] = [];
    const enemies: EnemyEntity[] = [];

    if (idx === 0) {
      // TEMPLE HUB: Altar + Crystal + 6 Ruined Pillars + Blooming Trees + Crossroads Signpost + 4 Portals
      const altarTier1 = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.1, 0.55, 8), stoneMat);
      altarTier1.position.set(0, 0.72, 0);
      altarTier1.receiveShadow = true;
      altarTier1.castShadow = true;
      scene.add(altarTier1);

      const altarPedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.85, 1.15, 8), stoneMat);
      altarPedestal.position.set(0, 1.45, 0);
      altarPedestal.castShadow = true;
      scene.add(altarPedestal);
      colliders.cylinders.push({ x: 0, z: 0, minY: 0, maxY: 2.6, radius: 1.5 });

      centerCrystalGroup.position.set(0, 3.85, 0);
      scene.add(centerCrystalGroup);
      const shardPalette = [0xf4c96b, 0x46f0c8, 0x5cb8ff, 0x739bff, 0xff825c];
      for (let s = 0; s < 5; s++) {
        const sMesh = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.68, 0),
          new THREE.MeshStandardMaterial({
            color: shardPalette[s],
            emissive: shardPalette[s],
            emissiveIntensity: 0.7,
            roughness: 0.2,
            metalness: 0.35,
            flatShading: true,
          }),
        );
        sMesh.scale.set(0.52, 1.12, 0.52);
        centerCrystalGroup.add(sMesh);
        centerShardMeshes.push(sMesh);
      }

      // 6 Ruined Runic Pillars around Altar
      for (let p = 0; p < 6; p++) {
        const ang = (p / 6) * Math.PI * 2 + Math.PI / 6;
        const px = Math.cos(ang) * 8.4;
        const pz = Math.sin(ang) * 8.4;
        const ph = p % 2 === 0 ? 5.2 : 3.9;
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.54, ph, 7), stoneMat);
        pillar.position.set(px, ph * 0.5, pz);
        pillar.castShadow = true;
        scene.add(pillar);
        colliders.cylinders.push({ x: px, z: pz, minY: 0, maxY: ph, radius: 0.6 });

        if (p % 2 === 0) {
          const brazier = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.22, 0),
            new THREE.MeshBasicMaterial({ color: 0xffaa44 }),
          );
          brazier.position.set(px, ph + 0.22, pz);
          scene.add(brazier);
        }
      }

      // 8 Dark Pines & 6 Dynamic Blooming Trees around Temple Perimeter
      for (let t = 0; t < 8; t++) {
        const ang = (t / 8) * Math.PI * 2 + 0.22;
        const dist = 15.8 + (t % 2) * 1.4;
        addPineTree(
          scene,
          new THREE.Vector3(Math.cos(ang) * dist, 0, Math.sin(ang) * dist),
          woodMat,
          pineMat,
          0.95 + (t % 3) * 0.16,
          colliders,
        );
      }
      for (let t = 0; t < 6; t++) {
        const ang = (t / 6) * Math.PI * 2 + 0.52;
        const tx = Math.cos(ang) * 12.6;
        const tz = Math.sin(ang) * 12.6;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 2.8, 6), woodMat);
        trunk.position.set(tx, 1.4, tz);
        trunk.castShadow = true;
        scene.add(trunk);
        const canopyMat = new THREE.MeshStandardMaterial({
          color: 0x5c3e2c,
          emissive: 0x16291c,
          emissiveIntensity: 0.1,
          roughness: 0.8,
          flatShading: true,
        });
        const canopy = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4, 0), canopyMat);
        canopy.position.set(tx, 3.2, tz);
        canopy.castShadow = true;
        scene.add(canopy);
        treeCanopies.push({ mesh: canopy, mat: canopyMat });
        colliders.cylinders.push({ x: tx, z: tz, minY: 0, maxY: 3.5, radius: 0.42 });
      }

      // Crossroads wooden signpost with hanging lantern right by spawn (bard.mafigrad.com signature!)
      addMedievalSignpost(
        scene,
        new THREE.Vector3(-4.6, 0, 5.8),
        woodMat,
        ironMat,
        stoneMat,
        flickerLights,
        colliders,
      );
      addLanternPost(scene, new THREE.Vector3(4.6, 0, 7.2), woodMat, ironMat, flickerLights, colliders, 0xffa64d, true);

      // 4 Portal Archways to biomes 1..4
      const portalOffsets = [
        new THREE.Vector3(0, 1.75, -15.4),
        new THREE.Vector3(15.4, 1.75, 0),
        new THREE.Vector3(0, 1.75, 16.4),
        new THREE.Vector3(-15.4, 1.75, 0),
      ];
      biomes.slice(1, 5).forEach((targetBiome, pIdx) => {
        const pPos = portalOffsets[pIdx] ?? new THREE.Vector3(12, 1.75, 12);
        const pColor = new THREE.Color(targetBiome.accent_hex || '#f4c96b');
        const arch = buildPortalArch(scene, pPos, center, pColor, stoneMat);
        portals.push({
          targetBiomeId: targetBiome.id,
          position: pPos,
          ring: arch.ring,
          innerGlow: arch.innerGlow,
        });
        addLanternPost(
          scene,
          pPos.clone().add(new THREE.Vector3(pIdx % 2 === 0 ? 2.4 : 0, -1.75, pIdx % 2 === 0 ? 0 : 2.4)),
          woodMat,
          ironMat,
          flickerLights,
          colliders,
          0xffb357,
          pIdx < 2,
        );
      });

      // Temple Shadow Scouts guarding outer sanctum shard
      enemies.push(
        createEnemy('temple-scout-1', 'temple', 'scout', 'Теневой лазутчик', false, center.clone().add(new THREE.Vector3(-3.2, 0.2, -9.8))),
        createEnemy('temple-scout-2', 'temple', 'scout', 'Разведчик Затмения', false, center.clone().add(new THREE.Vector3(3.4, 0.2, -9.8))),
      );
    } else {
      // OUTER BIOME ISLANDS
      const returnPos = center.clone().add(new THREE.Vector3(0, 1.75, 13.5));
      const arch = buildPortalArch(scene, returnPos, center, new THREE.Color(0xf4c96b), stoneMat);
      portals.push({
        targetBiomeId: 'temple',
        position: returnPos,
        ring: arch.ring,
        innerGlow: arch.innerGlow,
      });
      addLanternPost(scene, center.clone().add(new THREE.Vector3(3.0, 0, 11.5)), woodMat, ironMat, flickerLights, colliders, 0xffaa4d, true);

      if (biome.id === 'emerald-wilds') {
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const dist = 13.5 + (i % 2) * 2.1;
          const tx = center.x + Math.cos(a) * dist;
          const tz = center.z + Math.sin(a) * dist;
          const ty = center.y + sampleIslandHeight(biome.id, tx - center.x, tz - center.z);
          addPineTree(scene, new THREE.Vector3(tx, ty, tz), woodMat, i % 3 === 0 ? autumnMat : pineMat, 1.15, colliders);
        }
        // 3 Root Shrines to cleanse
        const shrineOffsets = [
          new THREE.Vector3(-8, 0, -2),
          new THREE.Vector3(8, 0, -2),
          new THREE.Vector3(0, 0, -10.5),
        ];
        shrineOffsets.forEach((off, oIdx) => {
          const id = `emerald-shrine-${oIdx + 1}`;
          const pos = center.clone().add(off);
          pos.y = center.y + sampleIslandHeight(biome.id, off.x, off.z);
          objectives.push(
            createObjective(scene, id, biome.id, 'Очистить Алтарь Корней', 'shrine', pos, 0x3be88d, stoneMat, completedObjectives.has(id)),
          );
        });
        enemies.push(
          createEnemy('ew-scout-1', biome.id, 'scout', 'Лесной Плетун Мрака', false, center.clone().add(new THREE.Vector3(-5, 0.2, -5))),
          createEnemy('ew-scout-2', biome.id, 'scout', 'Шипастый гончий', false, center.clone().add(new THREE.Vector3(5, 0.2, -5))),
          createEnemy('ew-caster-1', biome.id, 'caster', 'Часовой Зарослей', false, center.clone().add(new THREE.Vector3(0, 0.2, -7.5))),
        );
      } else if (biome.id === 'wind-archipelago') {
        // 4 jumpable floating weathered stone platforms spiraling upward to the Wind Shard!
        const steps: Array<[number, number, number, number, number]> = [
          [-5.5, 1.35, 3.5, 3.8, 3.8],
          [-6.2, 2.45, -3.5, 3.8, 3.8],
          [0.0, 3.4, -7.2, 4.4, 4.2],
          [6.4, 4.2, -3.6, 4.2, 4.2],
        ];
        steps.forEach(([sx, sy, sz, w, d], sIdx) => {
          const plat = new THREE.Mesh(new THREE.BoxGeometry(w, 0.75, d), stoneMat);
          plat.position.set(center.x + sx, center.y + sy - 0.375, center.z + sz);
          plat.castShadow = true;
          plat.receiveShadow = true;
          scene.add(plat);
          colliders.boxes.push({
            minX: center.x + sx - w / 2,
            maxX: center.x + sx + w / 2,
            minY: center.y + sy - 0.75,
            maxY: center.y + sy,
            minZ: center.z + sz - d / 2,
            maxZ: center.z + sz + d / 2,
            standable: true,
          });
          if (sIdx < 3) {
            const id = `wind-spire-${sIdx + 1}`;
            const oPos = new THREE.Vector3(center.x + sx, center.y + sy, center.z + sz);
            objectives.push(
              createObjective(scene, id, biome.id, 'Настроить Шпиль Ветра', 'spire', oPos, 0x4ad2ff, stoneMat, completedObjectives.has(id)),
            );
          }
        });
        enemies.push(
          createEnemy('wa-caster-1', biome.id, 'caster', 'Буревой Фантом', false, center.clone().add(new THREE.Vector3(-2, 0.3, -2))),
          createEnemy('wa-caster-2', biome.id, 'caster', 'Страж Вихря', false, center.clone().add(new THREE.Vector3(6.4, 4.2, -3.6))),
        );
      } else if (biome.id === 'sunken-echo') {
        // Dark reflective water moat + stone arches + 3 Pearl Beacons
        const water = new THREE.Mesh(
          new THREE.RingGeometry(15, 29, 40),
          new THREE.MeshStandardMaterial({ color: 0x0b1a2a, roughness: 0.12, metalness: 0.6 }),
        );
        water.rotation.x = -Math.PI / 2;
        water.position.set(center.x, center.y - 0.4, center.z);
        scene.add(water);

        for (let a = 0; a < 6; a++) {
          const ang = (a / 6) * Math.PI * 2;
          const rx = center.x + Math.cos(ang) * 14.5;
          const rz = center.z + Math.sin(ang) * 14.5;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 4.4, 7), stoneMat);
          col.position.set(rx, center.y + 2.2, rz);
          col.castShadow = true;
          scene.add(col);
          colliders.cylinders.push({ x: rx, z: rz, minY: center.y, maxY: center.y + 4.4, radius: 0.6 });
        }

        [new THREE.Vector3(-8, 0, 0), new THREE.Vector3(8, 0, 0), new THREE.Vector3(0, 0, -9.5)].forEach((off, oIdx) => {
          const id = `echo-beacon-${oIdx + 1}`;
          const pos = center.clone().add(off);
          pos.y = center.y + sampleIslandHeight(biome.id, off.x, off.z);
          objectives.push(
            createObjective(scene, id, biome.id, 'Зажечь Жемчужный Маяк', 'beacon', pos, 0x6d9bff, stoneMat, completedObjectives.has(id)),
          );
        });
        enemies.push(
          createEnemy('se-scout-1', biome.id, 'scout', 'Глубинный мимик', false, center.clone().add(new THREE.Vector3(-4, 0.2, -3))),
          createEnemy('se-boss', biome.id, 'commander', 'Страж Глубин', true, center.clone().add(new THREE.Vector3(0, 0.4, -5.5))),
        );
      } else {
        // Ash Citadel (or any dynamic MCP biome): Basalt spires + 2 Eclipse Anchors + Boss
        for (let s = 0; s < 8; s++) {
          const ang = (s / 8) * Math.PI * 2;
          const rx = center.x + Math.cos(ang) * 15.2;
          const rz = center.z + Math.sin(ang) * 15.2;
          const spire = new THREE.Mesh(
            new THREE.ConeGeometry(1.1, 6.2 + (s % 3), 5),
            new THREE.MeshStandardMaterial({ color: 0x1a1115, emissive: 0x631919, emissiveIntensity: 0.35, flatShading: true }),
          );
          spire.position.set(rx, center.y + 3.0, rz);
          spire.castShadow = true;
          scene.add(spire);
          colliders.cylinders.push({ x: rx, z: rz, minY: center.y, maxY: center.y + 6, radius: 1.0 });
        }

        [new THREE.Vector3(-7.5, 0, -3), new THREE.Vector3(7.5, 0, -3)].forEach((off, oIdx) => {
          const id = `${biome.id}-anchor-${oIdx + 1}`;
          const pos = center.clone().add(off);
          pos.y = center.y + sampleIslandHeight(biome.id, off.x, off.z);
          objectives.push(
            createObjective(scene, id, biome.id, 'Разрушить Якорь Затмения', 'anchor', pos, 0xff704d, stoneMat, completedObjectives.has(id)),
          );
        });
        enemies.push(
          createEnemy(`${biome.id}-caster`, biome.id, 'caster', 'Инквизитор Затмения', false, center.clone().add(new THREE.Vector3(4.5, 0.4, -4.5))),
          createEnemy(`${biome.id}-commander`, biome.id, 'commander', 'Командор Ордена Теней', true, center.clone().add(new THREE.Vector3(0, 1.1, -5.5))),
        );
      }
    }

    enemies.forEach((e) => scene.add(e.mesh));

    // NPC Shrine Spirit
    const npcLocal = idx === 0 ? new THREE.Vector3(5.2, 0, 5.2) : new THREE.Vector3(-5.0, 0, 7.2);
    const npcPos = center.clone().add(npcLocal);
    npcPos.y = center.y + sampleIslandHeight(biome.id, npcLocal.x, npcLocal.z);
    const npcGroup = buildNpcGroup(woodMat);
    npcGroup.position.copy(npcPos);
    scene.add(npcGroup);
    colliders.cylinders.push({ x: npcPos.x, z: npcPos.z, minY: npcPos.y, maxY: npcPos.y + 2, radius: 0.55 });

    // Collectible Crystal Shard (sits atop high platform in wind-archipelago, otherwise sanctum spot)
    const shardPos =
      biome.id === 'wind-archipelago'
        ? center.clone().add(new THREE.Vector3(6.4, 5.4, -3.6))
        : idx === 0
          ? center.clone().add(new THREE.Vector3(0, 1.4, -10.8))
          : center.clone().add(new THREE.Vector3(0, 1.6, -7.2));

    const shardGroup = new THREE.Group();
    shardGroup.position.copy(shardPos);
    const shardMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.68, 0),
      new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 1.05,
        roughness: 0.16,
        metalness: 0.35,
        flatShading: true,
      }),
    );
    shardMesh.scale.set(0.68, 1.45, 0.68);
    shardGroup.add(shardMesh);
    const shardRing = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.15, 24),
      new THREE.MeshBasicMaterial({ color: accentColor, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    );
    shardRing.rotation.x = -Math.PI / 2;
    shardRing.position.y = -0.9;
    shardGroup.add(shardRing);
    shardGroup.visible = !collectedShards.has(biome.id);
    scene.add(shardGroup);

    islands.set(biome.id, {
      biomeId: biome.id,
      center,
      radius,
      fogColor,
      accentColor,
      colliders,
      portals,
      npcPos,
      npcGroup,
      shardPos,
      shardGroup,
      objectives,
      enemies,
    });
  });

  const heroRig = buildHeroRig(woodMat);
  scene.add(heroRig.root);

  const companionWisps: THREE.Mesh[] = [0xffcf6b, 0x7ac5ff].map((hex) => {
    const m = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.2, 0),
      new THREE.MeshBasicMaterial({ color: hex }),
    );
    scene.add(m);
    return m;
  });

  return {
    islands,
    centerCrystalGroup,
    centerShardMeshes,
    restorationBeam,
    treeCanopies,
    flickerLights,
    fireflyPoints,
    skyDome,
    heroRig,
    companionWisps,
    meteors,
  };
}

function createObjective(
  scene: THREE.Scene,
  id: string,
  biomeId: string,
  label: string,
  kind: BiomeQuestObjective['kind'],
  position: THREE.Vector3,
  activeColor: number,
  stoneMat: THREE.Material,
  activated: boolean,
): BiomeQuestObjective {
  const group = new THREE.Group();
  group.position.copy(position);

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.72, 1.1, 6), stoneMat);
  pedestal.position.y = 0.55;
  pedestal.castShadow = true;
  group.add(pedestal);

  const coreMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.38, 0),
    new THREE.MeshStandardMaterial({
      color: activated ? activeColor : 0x5c2b75,
      emissive: activated ? activeColor : 0x5c2b75,
      emissiveIntensity: activated ? 1.2 : 0.75,
      flatShading: true,
    }),
  );
  coreMesh.position.y = 1.55;
  group.add(coreMesh);

  const beaconLight = new THREE.PointLight(activated ? activeColor : 0x8b3ea8, activated ? 3.5 : 2.0, 9);
  beaconLight.position.y = 1.7;
  group.add(beaconLight);

  scene.add(group);
  return { id, biomeId, label, kind, position, activated, mesh: group, coreMesh, beaconLight };
}

function createEnemy(
  id: string,
  biomeId: string,
  archetype: EnemyArchetype,
  name: string,
  isBoss: boolean,
  homePos: THREE.Vector3,
): EnemyEntity {
  const { mesh, telegraphRing } = buildEnemyMesh(archetype);
  mesh.position.copy(homePos);
  const maxHp = archetype === 'commander' ? 240 : archetype === 'caster' ? 85 : 65;
  return {
    id,
    biomeId,
    archetype,
    name,
    isBoss,
    position: homePos.clone(),
    velocity: new THREE.Vector3(),
    hp: maxHp,
    maxHp,
    state: 'patrol',
    stateTimer: 0,
    homePos: homePos.clone(),
    patrolAngle: Math.random() * Math.PI * 2,
    attackCooldown: 0.6 + Math.random() * 0.8,
    hitFlashTimer: 0,
    aggroRange: isBoss ? 14 : 11,
    attackRange: archetype === 'caster' ? 9.5 : 2.3,
    moveSpeed: archetype === 'scout' ? 4.4 : archetype === 'commander' ? 3.6 : 2.8,
    damage: archetype === 'commander' ? 22 : archetype === 'caster' ? 14 : 11,
    mesh,
    telegraphRing,
  };
}
