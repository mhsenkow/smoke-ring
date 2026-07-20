/**
 * Three.js mesh builder for voxel body chunks.
 * Body-local → Three.js: (x, z, -y). No procedural vertex sway.
 */

import * as THREE from 'three';
import type { VoxelBodyStore } from '../world/chunkStore';
import { meshChunk, type MeshArrays } from '../world/mesher';
import { parseChunkKey } from '../world/chunkStore';

export function bodyToThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, z, -y);
}

export function threeToBody(v: THREE.Vector3): { x: number; y: number; z: number } {
  return { x: v.x, y: -v.z, z: v.y };
}

export class VoxelBodyRenderer {
  readonly group = new THREE.Group();
  private readonly chunkMeshes = new Map<string, THREE.Mesh>();
  private readonly material: THREE.MeshStandardMaterial;

  constructor() {
    this.group.name = 'voxel-body';
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
  }

  sync(body: VoxelBodyStore, forceAll = false): void {
    if (forceAll) body.markAllDirty();

    for (const key of [...this.chunkMeshes.keys()]) {
      if (!body.chunks.has(key) && !body.dirty.has(key)) {
        this.removeChunk(key);
      }
    }

    const dirtyKeys = forceAll ? [...body.chunks.keys()] : [...body.dirty];
    for (const key of dirtyKeys) {
      const [cx, cy, cz] = parseChunkKey(key);
      const arrays = meshChunk(body, cx, cy, cz);
      if (!arrays) {
        this.removeChunk(key);
        continue;
      }
      this.upsertChunk(key, arrays);
    }
    body.clearDirty();
  }

  private upsertChunk(key: string, arrays: MeshArrays): void {
    let mesh = this.chunkMeshes.get(key);
    if (!mesh) {
      mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
      mesh.name = `chunk-${key}`;
      mesh.frustumCulled = true;
      this.group.add(mesh);
      this.chunkMeshes.set(key, mesh);
    }

    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = new Float32Array(arrays.positions.length);
    const nor = new Float32Array(arrays.normals.length);
    for (let i = 0; i < arrays.vertexCount; i++) {
      const bx = arrays.positions[i * 3]!;
      const by = arrays.positions[i * 3 + 1]!;
      const bz = arrays.positions[i * 3 + 2]!;
      pos[i * 3] = bx;
      pos[i * 3 + 1] = bz;
      pos[i * 3 + 2] = -by;

      const nx = arrays.normals[i * 3]!;
      const ny = arrays.normals[i * 3 + 1]!;
      const nz = arrays.normals[i * 3 + 2]!;
      nor[i * 3] = nx;
      nor[i * 3 + 1] = nz;
      nor[i * 3 + 2] = -ny;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(arrays.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
    geo.computeBoundingSphere();
  }

  private removeChunk(key: string): void {
    const mesh = this.chunkMeshes.get(key);
    if (!mesh) return;
    this.group.remove(mesh);
    mesh.geometry.dispose();
    this.chunkMeshes.delete(key);
  }

  dispose(): void {
    for (const key of [...this.chunkMeshes.keys()]) this.removeChunk(key);
    this.material.dispose();
  }

  get chunkCount(): number {
    return this.chunkMeshes.size;
  }
}
