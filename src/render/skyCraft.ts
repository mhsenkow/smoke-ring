/**
 * Trajectory preview polyline + prey / wing-pod meshes.
 */

import * as THREE from 'three';
import type { TrajectorySample } from '../sim/ballistics';
import type { Prey } from '../sim/prey';
import type { WingPod } from '../sim/wingPod';
import { bodyToThree } from './voxelMesh';

export class TrajectoryLine {
  readonly object: THREE.Line;
  private readonly positions: Float32Array;
  private readonly geom: THREE.BufferGeometry;

  constructor(maxPoints = 64) {
    this.positions = new Float32Array(maxPoints * 3);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3),
    );
    this.object = new THREE.Line(
      this.geom,
      new THREE.LineBasicMaterial({
        color: 0x7ec8ff,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  setSamples(samples: TrajectorySample[]): void {
    if (samples.length < 2) {
      this.object.visible = false;
      return;
    }
    const n = Math.min(samples.length, this.positions.length / 3);
    for (let i = 0; i < n; i++) {
      const s = samples[i]!;
      const t = bodyToThree(s.x, s.y, s.z);
      this.positions[i * 3] = t.x;
      this.positions[i * 3 + 1] = t.y;
      this.positions[i * 3 + 2] = t.z;
    }
    this.geom.setDrawRange(0, n);
    this.geom.attributes.position!.needsUpdate = true;
    this.geom.computeBoundingSphere();
    this.object.visible = true;
  }
}

export class PreyRenderer {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<number, THREE.Mesh>();

  constructor() {
    this.group.name = 'prey';
  }

  sync(prey: Prey[]): void {
    for (const p of prey) {
      let m = this.meshes.get(p.id);
      if (!p.alive) {
        if (m) m.visible = false;
        continue;
      }
      if (!m) {
        const color = new THREE.Color().setHSL(p.hue, 0.55, 0.55);
        m = new THREE.Mesh(
          new THREE.BoxGeometry(1, 0.55, 0.45),
          new THREE.MeshStandardMaterial({
            color,
            flatShading: true,
            roughness: 0.55,
            emissive: color,
            emissiveIntensity: 0.15,
          }),
        );
        m.scale.setScalar(p.size);
        this.meshes.set(p.id, m);
        this.group.add(m);
      }
      m.visible = true;
      m.position.copy(bodyToThree(p.state.x, p.state.y, p.state.z));
      m.rotation.y += 0.02;
    }
  }
}

export class MoteRenderer {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<number, THREE.Mesh>();

  constructor() {
    this.group.name = 'energy-motes';
  }

  sync(motes: import('../sim/motes').EnergyMote[]): void {
    for (const m of motes) {
      let mesh = this.meshes.get(m.id);
      if (!m.alive) {
        if (mesh) mesh.visible = false;
        continue;
      }
      if (!mesh) {
        const color = new THREE.Color().setHSL(m.hue, 0.85, 0.62);
        mesh = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.35, 0),
          new THREE.MeshStandardMaterial({
            color,
            flatShading: true,
            roughness: 0.35,
            emissive: color,
            emissiveIntensity: m.lodged ? 0.55 : 0.85,
            transparent: true,
            opacity: 0.92,
          }),
        );
        mesh.scale.setScalar(m.size);
        this.meshes.set(m.id, mesh);
        this.group.add(mesh);
      }
      mesh.visible = true;
      mesh.position.copy(bodyToThree(m.state.x, m.state.y, m.state.z));
      mesh.rotation.x += 0.04;
      mesh.rotation.y += 0.06;
    }
  }
}

export class WingPodRenderer {
  readonly group = new THREE.Group();
  private readonly mesh: THREE.Group;

  constructor() {
    this.group.name = 'wing-pod';
    this.mesh = new THREE.Group();
    const bark = new THREE.MeshStandardMaterial({
      color: 0x6a4a32,
      flatShading: true,
      roughness: 0.85,
    });
    const sail = new THREE.MeshStandardMaterial({
      color: 0xc8b890,
      flatShading: true,
      roughness: 0.7,
      transparent: true,
      opacity: 0.9,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 0.9), bark);
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.8, 0.8), sail);
    wingL.position.set(0, 0.2, 0.7);
    const wingR = wingL.clone();
    wingR.position.z = -0.7;
    this.mesh.add(hull, wingL, wingR);
    this.group.add(this.mesh);
  }

  sync(pod: WingPod): void {
    const t = bodyToThree(
      pod.mounted ? pod.state.x : pod.dockX,
      pod.mounted ? pod.state.y : pod.dockY,
      pod.mounted ? pod.state.z : pod.dockZ,
    );
    this.group.position.copy(t);
    this.mesh.scale.setScalar(pod.mounted ? 1 : 0.85);
  }
}
