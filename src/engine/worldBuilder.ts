import * as THREE from 'three';
import type { BiomeRecord } from '../data/lore';
import { sampleIslandHeight, type IslandColliders } from './physics';
import {
  createGroundTexture,
  createHalfTimberTexture,
  createRoofShingleTexture,
  createSignpostLabelTexture,
  createSkyDomeTexture,
  createStoneTexture,
  createTavernSignTexture,
  createWindowTexture,
  createWoodTexture,
} from './textures';
import type { BiomeQuestObjective, EnemyArchetype, EnemyEntity } from './types';

interface PortalLink {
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

interface FlickerLight {
  light: THREE.PointLight;
  halo: THREE.Sprite;
  baseIntensity: number;
  phase: number;
}

interface ChimneySmokePuff {
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  phase: number;
}

interface HeroRig {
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
  chimneySmoke: ChimneySmokePuff[];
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

function applyAnisotropy(tex: THREE.Texture, anisotropy: number): void {
  tex.anisotropy = anisotropy;
}

function makeGlowSprite(
  glowTexture: THREE.Texture,
  colorHex: number,
  scale: number,
  opacity: number,
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: glowTexture,
    color: colorHex,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.setScalar(scale);
  return sprite;
}

function createGroundMesh(biomeId: string, radius: number, anisotropy: number): THREE.Mesh {
  const geom = new THREE.CylinderGeometry(radius, radius * 0.84, 3.6, 40, 1);
  // Displace top cap vertices gently using sampleIslandHeight
  const posAttr = geom.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (y > 1.5) {
      const h = sampleIslandHeight(biomeId, x, z);
      posAttr.setY(i, h);
    } else {
      posAttr.setY(i, -3.6);
    }
  }
  geom.computeVertexNormals();

  const { map, roughnessMap, bumpMap } = createGroundTexture(biomeId);
  applyAnisotropy(map, anisotropy);
  applyAnisotropy(roughnessMap, anisotropy);
  applyAnisotropy(bumpMap, anisotropy);
  const mat = new THREE.MeshStandardMaterial({
    map,
    roughnessMap,
    bumpMap,
    bumpScale: 0.28,
    roughness: 0.72,
    metalness: 0.16,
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
  glowTexture: THREE.Texture,
  flickers: FlickerLight[],
  colliders: IslandColliders,
  colorHex: number,
  addPointLight: boolean,
): void {
  const group = new THREE.Group();
  group.position.copy(pos);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 2.8, 8), woodMat);
  post.position.y = 1.4;
  post.castShadow = true;
  group.add(post);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.11, 0.11), woodMat);
  arm.position.set(0.35, 2.68, 0);
  arm.castShadow = true;
  group.add(arm);

  const lanternCage = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.42, 6), ironMat);
  lanternCage.position.set(0.68, 2.34, 0);
  group.add(lanternCage);

  const flame = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshBasicMaterial({ color: colorHex }),
  );
  flame.position.set(0.68, 2.32, 0);
  group.add(flame);

  if (addPointLight) {
    const pt = new THREE.PointLight(colorHex, 5.4, 20, 1.35);
    pt.position.set(0.68, 2.32, 0);
    group.add(pt);

    const halo = makeGlowSprite(glowTexture, colorHex, 2.6, 0.55);
    halo.position.set(0.68, 2.32, 0);
    group.add(halo);

    flickers.push({ light: pt, halo, baseIntensity: 5.4, phase: Math.random() * Math.PI * 2 });
  }

  scene.add(group);
  colliders.cylinders.push({
    x: pos.x,
    z: pos.z,
    minY: pos.y,
    maxY: pos.y + 3.0,
    radius: 0.25,
  });
}

function addMedievalSignpost(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  stoneMat: THREE.Material,
  glowTexture: THREE.Texture,
  anisotropy: number,
  flickers: FlickerLight[],
  colliders: IslandColliders,
): void {
  const group = new THREE.Group();
  group.position.copy(pos);
  group.rotation.y = 0.34;

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.24, 3.8, 8), woodMat);
  post.position.y = 1.9;
  post.castShadow = true;
  group.add(post);

  const labels = ['Изумрудные дебри', 'Архипелаг ветров', 'Город Эха', 'Пепельная цитадель'];
  labels.forEach((lbl, idx) => {
    const tex = createSignpostLabelTexture(lbl);
    applyAnisotropy(tex, anisotropy);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.36, 0.08), boardMat);
    board.position.set(-0.48, 3.25 - idx * 0.44, 0.05);
    board.rotation.y = (idx - 1.5) * 0.14;
    board.castShadow = true;
    group.add(board);
  });

  // Hanging brass/iron lantern arm
  const crossArm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.14), woodMat);
  crossArm.position.set(0.48, 3.48, 0);
  group.add(crossArm);

  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 5), ironMat);
  chain.position.set(0.92, 3.2, 0);
  group.add(chain);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.22, 6), ironMat);
  cap.position.set(0.92, 2.95, 0);
  group.add(cap);

  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xffd078 }),
  );
  bulb.position.set(0.92, 2.74, 0);
  group.add(bulb);

  const pt = new THREE.PointLight(0xffb452, 7.6, 22, 1.3);
  pt.position.set(0.92, 2.74, 0);
  group.add(pt);

  const halo = makeGlowSprite(glowTexture, 0xffbe5c, 2.9, 0.65);
  halo.position.set(0.92, 2.74, 0);
  group.add(halo);
  flickers.push({ light: pt, halo, baseIntensity: 7.6, phase: 0.7 });

  // Carved sun-wheel milestone monolith at base (matches reference foreground landmark)
  const mileStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.62, 1), stoneMat);
  mileStone.scale.set(0.88, 1.52, 0.62);
  mileStone.position.set(0.58, 0.62, 0.34);
  mileStone.castShadow = true;
  group.add(mileStone);

  const sunRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.27, 0.036, 8, 20),
    new THREE.MeshStandardMaterial({
      color: 0xf4c96b,
      emissive: 0x7c5416,
      emissiveIntensity: 0.55,
      roughness: 0.4,
    }),
  );
  sunRing.position.set(0.58, 0.72, 0.66);
  group.add(sunRing);

  const spokeMat = new THREE.MeshStandardMaterial({ color: 0xe2b762, roughness: 0.45 });
  for (let sp = 0; sp < 4; sp++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.035), spokeMat);
    spoke.position.copy(sunRing.position);
    spoke.rotation.z = (sp * Math.PI) / 4;
    group.add(spoke);
  }

  scene.add(group);
  colliders.cylinders.push({
    x: pos.x,
    z: pos.z,
    minY: pos.y,
    maxY: pos.y + 3.8,
    radius: 0.6,
  });
}

function addTimberFence(
  scene: THREE.Scene,
  start: THREE.Vector3,
  end: THREE.Vector3,
  woodMat: THREE.Material,
  colliders: IslandColliders,
): void {
  const delta = end.clone().sub(start);
  const length = Math.hypot(delta.x, delta.z);
  const angle = Math.atan2(delta.x, delta.z);
  const group = new THREE.Group();
  group.position.copy(start);
  group.rotation.y = angle;

  const postCount = Math.max(2, Math.round(length / 1.5) + 1);
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.05, 6), woodMat);
    post.position.set(0, 0.52, t * length);
    post.castShadow = true;
    group.add(post);
  }

  for (const ry of [0.38, 0.78]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, length), woodMat);
    rail.position.set(0, ry, length * 0.5);
    rail.castShadow = true;
    group.add(rail);
  }

  scene.add(group);
  const mid = start.clone().add(end).multiplyScalar(0.5);
  colliders.boxes.push({
    minX: Math.min(start.x, end.x) - 0.25,
    maxX: Math.max(start.x, end.x) + 0.25,
    minY: mid.y,
    maxY: mid.y + 1.1,
    minZ: Math.min(start.z, end.z) - 0.25,
    maxZ: Math.max(start.z, end.z) + 0.25,
    standable: false,
  });
}

function addWishingWell(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  stoneMat: THREE.Material,
  woodMat: THREE.Material,
  roofMat: THREE.Material,
  colliders: IslandColliders,
): void {
  const group = new THREE.Group();
  group.position.copy(pos);

  // Circular stone masonry rim (hollow look with recessed water surface)
  const wellBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.18, 0.92, 14), stoneMat);
  wellBase.position.y = 0.46;
  wellBase.castShadow = true;
  wellBase.receiveShadow = true;
  group.add(wellBase);

  const waterDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.84, 18),
    new THREE.MeshStandardMaterial({ color: 0x3b6791, roughness: 0.08, metalness: 0.78 }),
  );
  waterDisc.rotation.x = -Math.PI / 2;
  waterDisc.position.y = 0.93;
  group.add(waterDisc);

  for (const sx of [-0.82, 0.82]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.9, 0.15), woodMat);
    post.position.set(sx, 1.55, 0);
    post.castShadow = true;
    group.add(post);
  }

  // Rope windlass barrel
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.65, 8), woodMat);
  axle.rotation.z = Math.PI / 2;
  axle.position.set(0, 1.65, 0);
  group.add(axle);

  // Pitched shingle roof canopy
  for (const side of [-1, 1]) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.1, 1.2), roofMat);
    slope.position.set(0, 2.55, side * 0.45);
    slope.rotation.x = side * 0.56;
    slope.castShadow = true;
    group.add(slope);
  }

  scene.add(group);
  colliders.cylinders.push({
    x: pos.x,
    z: pos.z,
    minY: pos.y,
    maxY: pos.y + 3.0,
    radius: 1.25,
  });
}

function addMedievalTavern(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  rotY: number,
  stoneMat: THREE.Material,
  woodMat: THREE.Material,
  halfTimberMat: THREE.Material,
  roofMat: THREE.Material,
  glowTexture: THREE.Texture,
  anisotropy: number,
  flickers: FlickerLight[],
  chimneySmoke: ChimneySmokePuff[],
  colliders: IslandColliders,
): void {
  const { map: winMap, emissiveMap: winEmissive } = createWindowTexture();
  applyAnisotropy(winMap, anisotropy);
  applyAnisotropy(winEmissive, anisotropy);
  const windowMat = new THREE.MeshStandardMaterial({
    map: winMap,
    emissiveMap: winEmissive,
    emissive: 0xffb84d,
    emissiveIntensity: 1.65,
    roughness: 0.25,
  });

  const tavern = new THREE.Group();
  tavern.position.copy(pos);
  tavern.rotation.y = rotY;

  // Stone lower floor + overhang half-timbered upper story
  const lowerHall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.3, 4.2), stoneMat);
  lowerHall.position.y = 1.15;
  lowerHall.castShadow = true;
  lowerHall.receiveShadow = true;
  tavern.add(lowerHall);

  const upperHall = new THREE.Mesh(new THREE.BoxGeometry(5.9, 2.0, 4.4), halfTimberMat);
  upperHall.position.y = 3.25;
  upperHall.castShadow = true;
  upperHall.receiveShadow = true;
  tavern.add(upperHall);

  // Steep pitched shingle roof + exposed timber ridge beam
  for (const side of [-1, 1]) {
    const roofSlope = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.18, 3.6), roofMat);
    roofSlope.position.set(0, 5.15, side * 1.22);
    roofSlope.rotation.x = side * 0.68;
    roofSlope.castShadow = true;
    tavern.add(roofSlope);
  }
  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.22, 0.22), woodMat);
  ridgeBeam.position.set(0, 6.22, 0);
  tavern.add(ridgeBeam);

  // Clean tapered attic wall tiers tucked cleanly inside the pitched roof
  const atticLower = new THREE.Mesh(new THREE.BoxGeometry(5.65, 0.85, 2.85), halfTimberMat);
  atticLower.position.set(0, 4.65, 0);
  tavern.add(atticLower);
  const atticUpper = new THREE.Mesh(new THREE.BoxGeometry(5.55, 0.72, 1.55), halfTimberMat);
  atticUpper.position.set(0, 5.42, 0);
  tavern.add(atticUpper);

  // 2 dormers + 2 stone chimneys emitting cozy smoke
  for (const dx of [-1.45, 1.45]) {
    const dormer = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.9, 1.05), halfTimberMat);
    dormer.position.set(dx, 5.05, 1.65);
    tavern.add(dormer);
    const dormerWin = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.65), windowMat);
    dormerWin.position.set(dx, 5.05, 2.19);
    tavern.add(dormerWin);
    const dRoof = new THREE.Mesh(new THREE.ConeGeometry(0.82, 0.72, 4), roofMat);
    dRoof.position.set(dx, 5.78, 1.65);
    dRoof.rotation.y = Math.PI / 4;
    tavern.add(dRoof);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.0, 0.65), stoneMat);
    chimney.position.set(dx * 1.3, 6.2, -0.45);
    chimney.castShadow = true;
    tavern.add(chimney);

    tavern.updateMatrixWorld(true);
    const chimneyWorld = new THREE.Vector3(dx * 1.3, 7.35, -0.45).applyMatrix4(tavern.matrixWorld);
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 7, 7),
        new THREE.MeshBasicMaterial({ color: 0xcfdcf0, transparent: true, opacity: 0.25, depthWrite: false }),
      );
      puff.position.copy(chimneyWorld);
      scene.add(puff);
      chimneySmoke.push({
        mesh: puff,
        basePos: chimneyWorld.clone(),
        phase: sIdx * 0.33 + (dx > 0 ? 0.15 : 0),
      });
    }
  }

  // Front timber porch & warm glowing windows + porch lanterns
  const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.12, 1.6), roofMat);
  porchRoof.position.set(0, 2.28, 2.8);
  porchRoof.rotation.x = 0.24;
  porchRoof.castShadow = true;
  tavern.add(porchRoof);

  for (const px of [-2.4, -0.8, 0.8, 2.4]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.2, 7), woodMat);
    col.position.set(px, 1.1, 3.4);
    col.castShadow = true;
    tavern.add(col);
  }

  // Glowing ground & upper windows + arched timber front door
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.85, 0.14), woodMat);
  door.position.set(0, 0.92, 2.12);
  tavern.add(door);

  for (const wx of [-1.7, 1.7]) {
    const lowWin = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.95), windowMat);
    lowWin.position.set(wx, 1.25, 2.13);
    tavern.add(lowWin);

    const halo = makeGlowSprite(glowTexture, 0xffbc58, 2.4, 0.5);
    halo.position.set(wx, 1.3, 2.45);
    tavern.add(halo);
  }
  for (const wx of [-1.8, 0, 1.8]) {
    const upWin = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.85), windowMat);
    upWin.position.set(wx, 3.35, 2.22);
    tavern.add(upWin);
  }

  // Warm porch lantern light
  tavern.updateMatrixWorld(true);
  const porchLanternWorld = new THREE.Vector3(0.95, 2.1, 3.35).applyMatrix4(tavern.matrixWorld);
  const porchPt = new THREE.PointLight(0xffb44d, 8.2, 24, 1.25);
  porchPt.position.copy(porchLanternWorld);
  scene.add(porchPt);
  const porchHalo = makeGlowSprite(glowTexture, 0xffbe5c, 2.8, 0.62);
  porchHalo.position.copy(porchLanternWorld);
  scene.add(porchHalo);
  flickers.push({ light: porchPt, halo: porchHalo, baseIntensity: 8.2, phase: 1.9 });

  // Hanging Steaming-Cauldron Tavern Signpost out front
  const signPost = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 3.1, 7), woodMat);
  signPost.position.set(2.9, 1.55, 3.6);
  signPost.castShadow = true;
  tavern.add(signPost);

  const signBeam = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), woodMat);
  signBeam.position.set(3.4, 2.95, 3.6);
  tavern.add(signBeam);

  const cauldronTex = createTavernSignTexture();
  applyAnisotropy(cauldronTex, anisotropy);
  const signBoard = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.95, 0.08),
    new THREE.MeshStandardMaterial({ map: cauldronTex, roughness: 0.72 }),
  );
  signBoard.position.set(3.45, 2.28, 3.6);
  signBoard.castShadow = true;
  tavern.add(signBoard);

  scene.add(tavern);
  colliders.boxes.push({
    minX: pos.x - 3.6,
    maxX: pos.x + 3.6,
    minY: pos.y,
    maxY: pos.y + 6.0,
    minZ: pos.z - 3.6,
    maxZ: pos.z + 3.6,
    standable: false,
  });
}

function addPineTree(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  woodMat: THREE.Material,
  foliageMat: THREE.Material,
  scale: number,
  colliders?: IslandColliders,
): void {
  const tree = new THREE.Group();
  tree.position.copy(pos);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18 * scale, 0.36 * scale, 2.5 * scale, 7),
    woodMat,
  );
  trunk.position.y = 1.25 * scale;
  trunk.castShadow = true;
  tree.add(trunk);

  // 5 layered spruce bough tiers for rich layered silhouette
  for (let tier = 0; tier < 5; tier++) {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry((1.9 - tier * 0.29) * scale, (1.85 - tier * 0.16) * scale, 8),
      foliageMat,
    );
    cone.position.y = (2.2 + tier * 0.86) * scale;
    cone.rotation.y = tier * 0.35;
    cone.castShadow = true;
    tree.add(cone);
  }

  scene.add(tree);
  if (colliders) {
    colliders.cylinders.push({
      x: pos.x,
      z: pos.z,
      minY: pos.y,
      maxY: pos.y + 5.2 * scale,
      radius: 0.48 * scale,
    });
  }
}

function addGroundDetails(
  scene: THREE.Scene,
  biomeId: string,
  center: THREE.Vector3,
  radius: number,
  isTemple: boolean,
): void {
  const rockCount = 48;
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6f757e, roughness: 0.85, flatShading: true });
  const rockInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.24, 0), rockMat, rockCount);
  rockInst.receiveShadow = true;
  const dummy = new THREE.Object3D();

  for (let i = 0; i < rockCount; i++) {
    const ang = (i / rockCount) * Math.PI * 2 * 2.3 + 0.15;
    const dist = 5.4 + (((i * 37) % 100) / 100) * (radius - 6.6);
    const lx = Math.cos(ang) * dist;
    const lz = Math.sin(ang) * dist;
    const y = center.y + sampleIslandHeight(biomeId, lx, lz);
    dummy.position.set(center.x + lx, y + 0.05, center.z + lz);
    dummy.rotation.set(i * 0.4, i * 1.1, i * 0.2);
    const sc = 0.65 + ((i * 19) % 10) * 0.11;
    dummy.scale.set(sc * 1.25, sc * 0.68, sc);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  scene.add(rockInst);

  const grassCount = 96;
  const grassHex =
    biomeId === 'ash-citadel'
      ? 0x784a36
      : biomeId === 'wind-archipelago'
        ? 0x4f7d76
        : biomeId === 'sunken-echo'
          ? 0x3b7a78
          : 0x4f8a48;
  const grassMat = new THREE.MeshStandardMaterial({ color: grassHex, roughness: 0.78, flatShading: true });
  const grassInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.08, 0.42, 4), grassMat, grassCount);
  for (let i = 0; i < grassCount; i++) {
    const ang = (i / grassCount) * Math.PI * 2 * 3.1 + 0.4;
    let dist = 5.2 + (((i * 53) % 100) / 100) * (radius - 6.0);
    if (isTemple && Math.sin(ang) > 0.65 && Math.abs(Math.cos(ang)) < 0.45) {
      dist = 15.2;
    }
    const lx = Math.cos(ang) * dist;
    const lz = Math.sin(ang) * dist;
    const y = center.y + sampleIslandHeight(biomeId, lx, lz);
    dummy.position.set(center.x + lx, y + 0.18, center.z + lz);
    dummy.rotation.set(((i % 3) - 1) * 0.15, i * 0.8, 0);
    const gs = 0.8 + ((i * 23) % 10) * 0.08;
    dummy.scale.setScalar(gs);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  scene.add(grassInst);
}

function buildPortalArch(
  scene: THREE.Scene,
  pos: THREE.Vector3,
  lookAtTarget: THREE.Vector3,
  accentColor: THREE.Color,
  stoneMat: THREE.Material,
  glowTexture: THREE.Texture,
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
      emissiveIntensity: 1.35,
      roughness: 0.22,
    }),
  );
  ring.position.set(0, 0.25, 0);
  archGroup.add(ring);

  const innerGlow = new THREE.Mesh(
    new THREE.CircleGeometry(1.12, 24),
    new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    }),
  );
  innerGlow.position.set(0, 0.25, 0);
  archGroup.add(innerGlow);

  const halo = makeGlowSprite(glowTexture, accentColor.getHex(), 3.4, 0.42);
  halo.position.set(0, 0.25, 0);
  archGroup.add(halo);

  scene.add(archGroup);
  return { ring, innerGlow };
}

function buildEnemyMesh(archetype: EnemyArchetype): {
  mesh: THREE.Group;
  telegraphRing: THREE.Mesh;
} {
  const group = new THREE.Group();
  const robeColor = archetype === 'commander' ? 0x2c111d : archetype === 'caster' ? 0x271c40 : 0x1e2436;
  const trimColor = archetype === 'commander' ? 0xff493b : archetype === 'caster' ? 0xb455ff : 0xff5e57;
  const scale = archetype === 'commander' ? 1.55 : archetype === 'caster' ? 1.12 : 1.0;

  const robe = new THREE.Mesh(
    new THREE.ConeGeometry(0.52 * scale, 1.55 * scale, 7),
    new THREE.MeshStandardMaterial({
      color: robeColor,
      emissive: trimColor,
      emissiveIntensity: 0.24,
      roughness: 0.65,
      flatShading: true,
    }),
  );
  robe.position.y = 0.8 * scale;
  robe.castShadow = true;
  group.add(robe);

  const hood = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32 * scale, 0),
    new THREE.MeshStandardMaterial({
      color: 0x161724,
      roughness: 0.55,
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
        new THREE.MeshStandardMaterial({ color: 0x3b1620, emissive: 0x991f1f, emissiveIntensity: 0.6 }),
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
    new THREE.MeshStandardMaterial({ color: 0x3a614b, roughness: 0.66, flatShading: true }),
  );
  cloak.position.y = 0.7;
  cloak.castShadow = true;
  group.add(cloak);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xf2dac0, roughness: 0.55 }),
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
    new THREE.MeshBasicMaterial({
      color: 0xf4c96b,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.06;
  group.add(halo);
  return group;
}

function buildHeroRig(woodMat: THREE.Material): HeroRig {
  const root = new THREE.Group();

  const legMat = new THREE.MeshStandardMaterial({ color: 0x3b2c22, roughness: 0.75 });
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
    new THREE.MeshStandardMaterial({ color: 0x3b5c78, roughness: 0.62, flatShading: true }),
  );
  cloak.position.y = 0.95;
  cloak.castShadow = true;
  root.add(cloak);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xf5dbc0, roughness: 0.55 }),
  );
  head.position.y = 1.62;
  root.add(head);

  const hood = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.42, 7),
    new THREE.MeshStandardMaterial({ color: 0x2c465e, roughness: 0.68, flatShading: true }),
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
    new THREE.MeshBasicMaterial({ color: 0xffd87e }),
  );
  lantern.position.set(0, 1.2, 0.08);
  staffArm.add(lantern);

  const lanternLight = new THREE.PointLight(0xffc266, 5.4, 18, 1.35);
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
  anisotropy = 4,
): BuiltWorld {
  const stoneTex = createStoneTexture();
  applyAnisotropy(stoneTex.map, anisotropy);
  applyAnisotropy(stoneTex.bumpMap, anisotropy);

  const woodTex = createWoodTexture();
  applyAnisotropy(woodTex.map, anisotropy);
  applyAnisotropy(woodTex.bumpMap, anisotropy);

  const halfTimberTex = createHalfTimberTexture();
  applyAnisotropy(halfTimberTex.map, anisotropy);
  applyAnisotropy(halfTimberTex.bumpMap, anisotropy);

  const roofTex = createRoofShingleTexture();
  applyAnisotropy(roofTex.map, anisotropy);
  applyAnisotropy(roofTex.bumpMap, anisotropy);

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.18,
    roughness: 0.78,
    metalness: 0.08,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    bumpMap: woodTex.bumpMap,
    bumpScale: 0.14,
    roughness: 0.8,
  });
  const halfTimberMat = new THREE.MeshStandardMaterial({
    map: halfTimberTex.map,
    bumpMap: halfTimberTex.bumpMap,
    bumpScale: 0.16,
    roughness: 0.74,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    map: roofTex.map,
    bumpMap: roofTex.bumpMap,
    bumpScale: 0.24,
    roughness: 0.72,
    metalness: 0.12,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x2a313b,
    roughness: 0.42,
    metalness: 0.8,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0x204232,
    roughness: 0.82,
    flatShading: true,
  });
  const horizonPineMat = new THREE.MeshStandardMaterial({
    color: 0x234048,
    roughness: 0.88,
    flatShading: true,
  });
  const autumnMat = new THREE.MeshStandardMaterial({
    color: 0x8f552b,
    roughness: 0.78,
    flatShading: true,
  });

  // Painterly Blue-Hour Twilight & Warm Sunset Sky Dome
  const skyTex = createSkyDomeTexture();
  applyAnisotropy(skyTex, anisotropy);
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(210, 32, 20),
    new THREE.MeshBasicMaterial({
      map: skyTex,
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
      new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffae5e : 0xffe094,
        transparent: true,
        opacity: 0.88,
      }),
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
  const chimneySmoke: ChimneySmokePuff[] = [];
  const treeCanopies: BuiltWorld['treeCanopies'] = [];
  const centerCrystalGroup = new THREE.Group();
  const centerShardMeshes: THREE.Mesh[] = [];
  const islands = new Map<string, IslandSceneRecord>();

  // Ambient fireflies / warm embers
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
      color: 0xffd27d,
      transparent: true,
      opacity: 0.65,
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
    const center = ISLAND_COORDS[idx];
    const radius = idx === 0 ? 20 : idx === 2 ? 20 : 19;
    const accentColor = new THREE.Color(biome.accent_hex || '#f4c96b');
    const fogColor = new THREE.Color(biome.fog_hex || '#2b3f5c');

    const ground = createGroundMesh(biome.id, radius, anisotropy);
    ground.position.copy(center);
    scene.add(ground);
    addGroundDetails(scene, biome.id, center, radius, idx === 0);

    const colliders: IslandColliders = {
      biomeId: biome.id,
      center: center.clone(),
      radius,
      cylinders: [],
      boxes: [],
      spawnPoint: center
        .clone()
        .add(
          idx === 0
            ? new THREE.Vector3(-1.4, sampleIslandHeight(biome.id, -1.4, 8.2), 8.2)
            : new THREE.Vector3(0, sampleIslandHeight(biome.id, 0, 8.8), 8.8),
        ),
    };

    const portals: PortalLink[] = [];
    const objectives: BiomeQuestObjective[] = [];
    const enemies: EnemyEntity[] = [];

    if (idx === 0) {
      // TEMPLE HUB: Altar + Crystal + Pillars + Tavern + Wishing Well + Crossroads Signpost + Pine Silhouette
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
      const centerHalo = makeGlowSprite(glowTexture, 0xffe08a, 4.4, 0.45);
      centerCrystalGroup.add(centerHalo);
      const shardPalette = [0xf4c96b, 0x46f0c8, 0x5cb8ff, 0x739bff, 0xff825c];
      for (let s = 0; s < 5; s++) {
        const sMesh = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.68, 0),
          new THREE.MeshPhysicalMaterial({
            color: shardPalette[s],
            emissive: shardPalette[s],
            emissiveIntensity: 0.75,
            roughness: 0.12,
            metalness: 0.18,
            clearcoat: 1.0,
            clearcoatRoughness: 0.08,
            flatShading: true,
          }),
        );
        sMesh.scale.set(0.52, 1.12, 0.52);
        centerCrystalGroup.add(sMesh);
        centerShardMeshes.push(sMesh);
      }

      // Half-timbered Tavern + Covered Wishing Well + Courtyard Timber Fences
      addMedievalTavern(
        scene,
        new THREE.Vector3(-9.4, 0, -9.2),
        0.56,
        stoneMat,
        woodMat,
        halfTimberMat,
        roofMat,
        glowTexture,
        anisotropy,
        flickerLights,
        chimneySmoke,
        colliders,
      );
      addWishingWell(scene, new THREE.Vector3(6.2, 0, 1.2), stoneMat, woodMat, roofMat, colliders);
      addTimberFence(
        scene,
        new THREE.Vector3(-6.2, 0, -4.6),
        new THREE.Vector3(-3.6, 0, -3.9),
        woodMat,
        colliders,
      );
      addTimberFence(
        scene,
        new THREE.Vector3(7.5, 0, 2.5),
        new THREE.Vector3(8.8, 0, 0.2),
        woodMat,
        colliders,
      );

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
            new THREE.OctahedronGeometry(0.24, 0),
            new THREE.MeshBasicMaterial({ color: 0xffba5c }),
          );
          brazier.position.set(px, ph + 0.24, pz);
          scene.add(brazier);
        }
      }

      // Layered Pines & Blooming Broadleaf Trees (keeping southern camera corridor unobstructed)
      for (let t = 0; t < 18; t++) {
        const ang = (t / 18) * Math.PI * 2 + 0.14;
        if (Math.sin(ang) > 0.72 && Math.abs(Math.cos(ang)) < 0.55) continue;
        const isHorizonRim = t % 2 === 1;
        const dist = isHorizonRim ? 20.6 + (t % 3) * 0.9 : 16.4 + (t % 2) * 1.2;
        addPineTree(
          scene,
          new THREE.Vector3(Math.cos(ang) * dist, isHorizonRim ? -0.9 : 0, Math.sin(ang) * dist),
          woodMat,
          isHorizonRim ? horizonPineMat : pineMat,
          isHorizonRim ? 1.25 + (t % 3) * 0.18 : 0.95 + (t % 3) * 0.16,
          isHorizonRim ? undefined : colliders,
        );
      }

      [0.32, 0.96, 2.38, 3.04, 3.85, 5.45].forEach((ang) => {
        const tx = Math.cos(ang) * 12.6;
        const tz = Math.sin(ang) * 12.6;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 2.8, 6), woodMat);
        trunk.position.set(tx, 1.4, tz);
        trunk.castShadow = true;
        scene.add(trunk);
        const canopyMat = new THREE.MeshStandardMaterial({
          color: 0x9c6030,
          emissive: 0x26442d,
          emissiveIntensity: 0.12,
          roughness: 0.72,
          flatShading: true,
        });
        const canopy = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 1), canopyMat);
        canopy.position.set(tx, 3.25, tz);
        canopy.castShadow = true;
        scene.add(canopy);
        treeCanopies.push({ mesh: canopy, mat: canopyMat });
        colliders.cylinders.push({ x: tx, z: tz, minY: 0, maxY: 3.5, radius: 0.42 });
      });

      // Crossroads wooden signpost with hanging lantern & sun-wheel milestone
      addMedievalSignpost(
        scene,
        new THREE.Vector3(-4.8, 0, 5.4),
        woodMat,
        ironMat,
        stoneMat,
        glowTexture,
        anisotropy,
        flickerLights,
        colliders,
      );
      addLanternPost(
        scene,
        new THREE.Vector3(4.6, 0, 7.2),
        woodMat,
        ironMat,
        glowTexture,
        flickerLights,
        colliders,
        0xffb357,
        true,
      );

      // 4 Portal Archways to biomes 1..4 (offset South portal slightly east so camera corridor stays clear)
      const portalOffsets = [
        new THREE.Vector3(0, 1.75, -15.4),
        new THREE.Vector3(15.4, 1.75, 0),
        new THREE.Vector3(6.2, 1.75, 14.8),
        new THREE.Vector3(-15.4, 1.75, 0),
      ];
      biomes.slice(1, 5).forEach((targetBiome, pIdx) => {
        const pPos = portalOffsets[pIdx];
        const pColor = new THREE.Color(targetBiome.accent_hex || '#f4c96b');
        const arch = buildPortalArch(scene, pPos, center, pColor, stoneMat, glowTexture);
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
          glowTexture,
          flickerLights,
          colliders,
          0xffb85c,
          pIdx < 2,
        );
      });

      // Temple Shadow Scouts guarding outer sanctum shard
      enemies.push(
        createEnemy(
          'temple-scout-1',
          'temple',
          'scout',
          'Теневой лазутчик',
          false,
          center.clone().add(new THREE.Vector3(-3.2, 0.2, -9.8)),
        ),
        createEnemy(
          'temple-scout-2',
          'temple',
          'scout',
          'Разведчик Затмения',
          false,
          center.clone().add(new THREE.Vector3(3.4, 0.2, -9.8)),
        ),
      );
    } else {
      // OUTER BIOME ISLANDS
      const returnPos = center.clone().add(new THREE.Vector3(0, 1.75, 13.5));
      const arch = buildPortalArch(
        scene,
        returnPos,
        center,
        new THREE.Color(0xf4c96b),
        stoneMat,
        glowTexture,
      );
      portals.push({
        targetBiomeId: 'temple',
        position: returnPos,
        ring: arch.ring,
        innerGlow: arch.innerGlow,
      });
      addLanternPost(
        scene,
        center.clone().add(new THREE.Vector3(3.0, 0, 11.5)),
        woodMat,
        ironMat,
        glowTexture,
        flickerLights,
        colliders,
        0xffb357,
        true,
      );

      if (biome.id === 'emerald-wilds') {
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const dist = 13.5 + (i % 2) * 2.1;
          const tx = center.x + Math.cos(a) * dist;
          const tz = center.z + Math.sin(a) * dist;
          const ty = center.y + sampleIslandHeight(biome.id, tx - center.x, tz - center.z);
          addPineTree(
            scene,
            new THREE.Vector3(tx, ty, tz),
            woodMat,
            i % 3 === 0 ? autumnMat : pineMat,
            1.15,
            colliders,
          );
        }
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
            createObjective(
              scene,
              id,
              biome.id,
              'Очистить Алтарь Корней',
              'shrine',
              pos,
              0x3be88d,
              stoneMat,
              completedObjectives.has(id),
            ),
          );
        });
        enemies.push(
          createEnemy(
            'ew-scout-1',
            biome.id,
            'scout',
            'Лесной Плетун Мрака',
            false,
            center.clone().add(new THREE.Vector3(-5, 0.2, -5)),
          ),
          createEnemy(
            'ew-scout-2',
            biome.id,
            'scout',
            'Шипастый гончий',
            false,
            center.clone().add(new THREE.Vector3(5, 0.2, -5)),
          ),
          createEnemy(
            'ew-caster-1',
            biome.id,
            'caster',
            'Часовой Зарослей',
            false,
            center.clone().add(new THREE.Vector3(0, 0.2, -7.5)),
          ),
        );
      } else if (biome.id === 'wind-archipelago') {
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
              createObjective(
                scene,
                id,
                biome.id,
                'Настроить Шпиль Ветра',
                'spire',
                oPos,
                0x4ad2ff,
                stoneMat,
                completedObjectives.has(id),
              ),
            );
          }
        });
        enemies.push(
          createEnemy(
            'wa-caster-1',
            biome.id,
            'caster',
            'Буревой Фантом',
            false,
            center.clone().add(new THREE.Vector3(-2, 0.3, -2)),
          ),
          createEnemy(
            'wa-caster-2',
            biome.id,
            'caster',
            'Страж Вихря',
            false,
            center.clone().add(new THREE.Vector3(6.4, 4.2, -3.6)),
          ),
        );
      } else if (biome.id === 'sunken-echo') {
        const water = new THREE.Mesh(
          new THREE.RingGeometry(15, 29, 40),
          new THREE.MeshStandardMaterial({ color: 0x26547c, roughness: 0.08, metalness: 0.72 }),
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

        [new THREE.Vector3(-8, 0, 0), new THREE.Vector3(8, 0, 0), new THREE.Vector3(0, 0, -9.5)].forEach(
          (off, oIdx) => {
            const id = `echo-beacon-${oIdx + 1}`;
            const pos = center.clone().add(off);
            pos.y = center.y + sampleIslandHeight(biome.id, off.x, off.z);
            objectives.push(
              createObjective(
                scene,
                id,
                biome.id,
                'Зажечь Жемчужный Маяк',
                'beacon',
                pos,
                0x6d9bff,
                stoneMat,
                completedObjectives.has(id),
              ),
            );
          },
        );
        enemies.push(
          createEnemy(
            'se-scout-1',
            biome.id,
            'scout',
            'Глубинный мимик',
            false,
            center.clone().add(new THREE.Vector3(-4, 0.2, -3)),
          ),
          createEnemy(
            'se-boss',
            biome.id,
            'commander',
            'Страж Глубин',
            true,
            center.clone().add(new THREE.Vector3(0, 0.4, -5.5)),
          ),
        );
      } else {
        for (let s = 0; s < 8; s++) {
          const ang = (s / 8) * Math.PI * 2;
          const rx = center.x + Math.cos(ang) * 15.2;
          const rz = center.z + Math.sin(ang) * 15.2;
          const spire = new THREE.Mesh(
            new THREE.ConeGeometry(1.1, 6.2 + (s % 3), 5),
            new THREE.MeshStandardMaterial({
              color: 0x362228,
              emissive: 0x8c2828,
              emissiveIntensity: 0.42,
              flatShading: true,
            }),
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
            createObjective(
              scene,
              id,
              biome.id,
              'Разрушить Якорь Затмения',
              'anchor',
              pos,
              0xff704d,
              stoneMat,
              completedObjectives.has(id),
            ),
          );
        });
        enemies.push(
          createEnemy(
            `${biome.id}-caster`,
            biome.id,
            'caster',
            'Инквизитор Затмения',
            false,
            center.clone().add(new THREE.Vector3(4.5, 0.4, -4.5)),
          ),
          createEnemy(
            `${biome.id}-commander`,
            biome.id,
            'commander',
            'Командор Ордена Теней',
            true,
            center.clone().add(new THREE.Vector3(0, 1.1, -5.5)),
          ),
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

    // Collectible Crystal Shard (clearcoated refractive crystal + halo)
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
      new THREE.MeshPhysicalMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 1.05,
        roughness: 0.1,
        metalness: 0.2,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        flatShading: true,
      }),
    );
    shardMesh.scale.set(0.68, 1.45, 0.68);
    shardGroup.add(shardMesh);
    const shardHalo = makeGlowSprite(glowTexture, accentColor.getHex(), 2.8, 0.52);
    shardGroup.add(shardHalo);
    const shardRing = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.15, 24),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      }),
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
    chimneySmoke,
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

  const beaconLight = new THREE.PointLight(activated ? activeColor : 0x8b3ea8, activated ? 4.2 : 2.6, 11);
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
