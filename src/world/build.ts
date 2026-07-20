/**
 * Build / dig / harvest mutations on a voxel body.
 * Digging foliage is for farms & foundations — you walk ON leaves, not through them.
 */

import { Block, isHarvestable, type BlockId } from './voxels';
import type { VoxelBodyStore } from './chunkStore';

export type BuildTool =
  | 'walk'
  | 'dig'
  | 'bark'
  | 'wood'
  | 'hut'
  | 'harvest'
  | 'water'
  | 'fire';

export const TOOL_BLOCKS: Partial<Record<BuildTool, BlockId>> = {
  bark: Block.Bark,
  wood: Block.Wood,
  hut: Block.Hut,
  water: Block.Water,
  fire: Block.Fire,
};

export interface BuildResult {
  ok: boolean;
  reason?: string;
  foodGained?: number;
}

/** Dig (remove) a craft voxel. Foliage yields food; returns the block removed. */
export function digBlock(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
): BuildResult & { block?: BlockId } {
  const b = body.get(x, y, z);
  if (b === Block.Air) return { ok: false, reason: 'empty' };
  if (b === Block.Wood && Math.abs(x) < 30 && Math.hypot(y, z) < 4) {
    return { ok: false, reason: 'heartwood — leave the tree\'s spine' };
  }
  const food = isHarvestable(b) ? 1 : 0;
  body.set(x, y, z, Block.Air);
  return { ok: true, foodGained: food, block: b };
}

/** Place a block in air, must be adjacent to occupied matter (incl. water). */
export function placeBlock(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  block: BlockId,
): BuildResult {
  if (body.isFilled(x, y, z)) return { ok: false, reason: 'occupied' };
  if (!hasSupportNeighbor(body, x, y, z)) {
    return { ok: false, reason: 'needs support' };
  }
  body.set(x, y, z, block);
  return { ok: true };
}

export function harvestFoliage(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
): BuildResult {
  if (!isHarvestable(body.get(x, y, z))) {
    return { ok: false, reason: 'not foliage' };
  }
  body.set(x, y, z, Block.Air);
  return { ok: true, foodGained: 1 };
}

function hasSupportNeighbor(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
): boolean {
  return (
    body.isFilled(x + 1, y, z) ||
    body.isFilled(x - 1, y, z) ||
    body.isFilled(x, y + 1, z) ||
    body.isFilled(x, y - 1, z) ||
    body.isFilled(x, y, z + 1) ||
    body.isFilled(x, y, z - 1)
  );
}

/** Find a foliage voxel near a point (for AI forage). */
export function findNearbyFoliage(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  radius: number,
): { x: number; y: number; z: number } | null {
  const r = Math.ceil(radius);
  let best: { x: number; y: number; z: number } | null = null;
  let bestD = Infinity;
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        const px = Math.floor(x) + dx;
        const py = Math.floor(y) + dy;
        const pz = Math.floor(z) + dz;
        if (!isHarvestable(body.get(px, py, pz))) continue;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = { x: px, y: py, z: pz };
        }
      }
    }
  }
  return best;
}
