/**
 * Render helpers for floating voxel bodies (ponds, sky trees).
 * Everything visible is voxels — no icospheres / cylinder landmarks.
 */

import * as THREE from 'three';
import type { Pond } from '../sim/ponds';
import type { SkyTree } from '../world/skyTrees';
import { bodyToThree, VoxelBodyRenderer } from './voxelMesh';

export class VoxelPondField {
  readonly group = new THREE.Group();
  private readonly renders = new Map<number, VoxelBodyRenderer>();

  constructor() {
    this.group.name = 'voxel-ponds';
  }

  sync(ponds: Pond[], force = false): void {
    for (const p of ponds) {
      let r = this.renders.get(p.id);
      if (!p.alive) {
        if (r) r.group.visible = false;
        continue;
      }
      if (!r) {
        r = new VoxelBodyRenderer();
        r.group.name = `pond-${p.id}`;
        this.renders.set(p.id, r);
        this.group.add(r.group);
        r.sync(p.body, true);
      } else {
        r.group.visible = true;
        if (force || p.body.dirty.size > 0) r.sync(p.body, force);
      }
      const t = bodyToThree(p.state.x, p.state.y, p.state.z);
      r.group.position.copy(t);
    }
  }
}

export class VoxelSkyTreeField {
  readonly group = new THREE.Group();
  private readonly renders: VoxelBodyRenderer[] = [];

  constructor(trees: SkyTree[]) {
    this.group.name = 'voxel-sky-trees';
    for (const st of trees) {
      const r = new VoxelBodyRenderer();
      r.group.name = `sky-tree-${st.id}`;
      r.sync(st.tree.body, true);
      const t = bodyToThree(st.x, st.y, st.z);
      r.group.position.copy(t);
      this.group.add(r.group);
      this.renders.push(r);
    }
  }

  get chunkCount(): number {
    return this.renders.reduce((a, r) => a + r.chunkCount, 0);
  }
}
