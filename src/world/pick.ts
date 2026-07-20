/**
 * Voxel picking from a Three.js ray (camera click).
 * Hits any craft matter (including water).
 */

import * as THREE from 'three';
import type { VoxelBodyStore } from '../world/chunkStore';
import { threeToBody } from '../render/voxelMesh';

export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  placeX: number;
  placeY: number;
  placeZ: number;
  distance: number;
  bodyId?: number;
}

/**
 * March a ray through body-local space. origin/dir are in the body's Three frame
 * (for home tree: group-local; for floating bodies: world minus body origin).
 */
export function pickVoxel(
  body: VoxelBodyStore,
  originThree: THREE.Vector3,
  dirThree: THREE.Vector3,
  maxDist = 80,
): VoxelHit | null {
  const origin = threeToBody(originThree);
  const end = threeToBody(
    new THREE.Vector3().copy(originThree).addScaledVector(dirThree, maxDist),
  );
  const dx = end.x - origin.x;
  const dy = end.y - origin.y;
  const dz = end.z - origin.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const step = 0.25;
  const n = Math.ceil(len / step);

  let prevX = Math.floor(origin.x);
  let prevY = Math.floor(origin.y);
  let prevZ = Math.floor(origin.z);

  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = origin.x + dx * t;
    const y = origin.y + dy * t;
    const z = origin.z + dz * t;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (ix === prevX && iy === prevY && iz === prevZ) continue;
    if (body.isFilled(ix, iy, iz)) {
      return {
        x: ix,
        y: iy,
        z: iz,
        placeX: prevX,
        placeY: prevY,
        placeZ: prevZ,
        distance: t * maxDist,
      };
    }
    prevX = ix;
    prevY = iy;
    prevZ = iz;
  }
  return null;
}

export interface PickableBody {
  id: number;
  body: VoxelBodyStore;
  /** Body origin in Three world / parent space. */
  originThree: THREE.Vector3;
}

/** Closest hit across several voxel bodies (home tree, ponds, sky trees). */
export function pickAcrossBodies(
  targets: PickableBody[],
  originWorld: THREE.Vector3,
  dirWorld: THREE.Vector3,
  maxDist = 80,
): (VoxelHit & { bodyId: number; body: VoxelBodyStore }) | null {
  let best: (VoxelHit & { bodyId: number; body: VoxelBodyStore }) | null = null;
  for (const t of targets) {
    const localOrig = originWorld.clone().sub(t.originThree);
    const hit = pickVoxel(t.body, localOrig, dirWorld, maxDist);
    if (!hit) continue;
    if (!best || hit.distance < best.distance) {
      best = { ...hit, bodyId: t.id, body: t.body };
    }
  }
  return best;
}
