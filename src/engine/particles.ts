import * as THREE from 'three';

interface BurstParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  maxRadius: number;
}

export class ParticleSystem {
  private scene: THREE.Scene;
  private particles: BurstParticle[] = [];
  private rings: ShockwaveRing[] = [];
  private sharedGeom = new THREE.OctahedronGeometry(0.14, 0);
  private sharedRingGeom = new THREE.RingGeometry(0.72, 1.0, 32);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnBurst(pos: THREE.Vector3, colorHex: number, count: number, speed = 5.5): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.95,
    });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sharedGeom, mat.clone());
      mesh.position.copy(pos);
      const theta = Math.random() * Math.PI * 2;
      const up = 0.35 + Math.random() * 0.9;
      const spd = speed * (0.45 + Math.random() * 0.75);
      const vel = new THREE.Vector3(
        Math.cos(theta) * spd,
        up * spd,
        Math.sin(theta) * spd,
      );
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel,
        age: 0,
        maxAge: 0.4 + Math.random() * 0.4,
      });
    }
    mat.dispose();
  }

  public spawnShockwave(pos: THREE.Vector3, colorHex: number, maxRadius: number, maxAge = 0.45): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.sharedRingGeom, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, pos.y + 0.14, pos.z);
    this.scene.add(mesh);
    this.rings.push({ mesh, age: 0, maxAge, maxRadius });
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      p.vel.y -= 14 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += dt * 5;
      p.mesh.rotation.y += dt * 4;
      const t = p.age / p.maxAge;
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 1 - t);
      p.mesh.scale.setScalar(Math.max(0.1, 1 - t * 0.7));
      if (p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        mat.dispose();
        this.particles.splice(i, 1);
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = r.age / r.maxAge;
      r.mesh.scale.setScalar(0.5 + t * r.maxRadius);
      const mat = r.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 0.85 * (1 - t));
      if (r.age >= r.maxAge) {
        this.scene.remove(r.mesh);
        mat.dispose();
        this.rings.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    for (const r of this.rings) {
      this.scene.remove(r.mesh);
      (r.mesh.material as THREE.Material).dispose();
    }
    this.particles = [];
    this.rings = [];
    this.sharedGeom.dispose();
    this.sharedRingGeom.dispose();
  }
}
