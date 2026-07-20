/**
 * Fill a roughly spherical water blob centered at origin (pond-local voxels).
 */

import { Block } from './voxels';
import { VoxelBodyStore } from './chunkStore';
import { identityTransform } from './voxels';

export function generateWaterBlob(
  radius: number,
  id: number,
  seedNoise = 0,
): VoxelBodyStore {
  const body = new VoxelBodyStore(id, identityTransform());
  const r = Math.max(2, Math.floor(radius));
  const r2 = r * r;
  // Mild squash so free-fall ponds look a little blob-like
  const squashY = 0.85 + (seedNoise % 7) * 0.02;
  const squashZ = 0.9 + (seedNoise % 5) * 0.02;

  for (let x = -r; x <= r; x++) {
    for (let y = -r; y <= r; y++) {
      for (let z = -r; z <= r; z++) {
        const d =
          x * x +
          (y * y) / (squashY * squashY) +
          (z * z) / (squashZ * squashZ);
        // Jagged surface — voxels, not a smooth sphere
        const jag = ((x * 3 + y * 5 + z * 7 + seedNoise) % 5) * 0.15;
        if (d <= r2 + jag) {
          body.set(x, y, z, Block.Water);
        }
      }
    }
  }
  return body;
}

/** Remove up to `count` water voxels nearest to a local point. Returns liters (= voxels). */
export function scoopWaterVoxels(
  body: VoxelBodyStore,
  lx: number,
  ly: number,
  lz: number,
  count: number,
  reach = 10,
): number {
  const candidates: Array<{ x: number; y: number; z: number; d: number }> = [];
  const r = Math.ceil(reach);
  const ix0 = Math.floor(lx);
  const iy0 = Math.floor(ly);
  const iz0 = Math.floor(lz);
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        const x = ix0 + dx;
        const y = iy0 + dy;
        const z = iz0 + dz;
        if (body.get(x, y, z) !== Block.Water) continue;
        const d = (x + 0.5 - lx) ** 2 + (y + 0.5 - ly) ** 2 + (z + 0.5 - lz) ** 2;
        if (d > reach * reach) continue;
        candidates.push({ x, y, z, d });
      }
    }
  }
  candidates.sort((a, b) => a.d - b.d);
  let taken = 0;
  for (const c of candidates) {
    if (taken >= count) break;
    body.set(c.x, c.y, c.z, Block.Air);
    taken++;
  }
  return taken;
}
