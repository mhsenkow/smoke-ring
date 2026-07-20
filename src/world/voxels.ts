/**
 * Per-body voxel grid stub (Phase 1+).
 * Bodies own integer grids + a transform into the tactical frame.
 */

export const CHUNK_SIZE = 16;

export type BlockId = number;

export const Block = {
  Air: 0,
  Bark: 1,
  Foliage: 2,
  Wood: 3,
  Cistern: 4,
  Fire: 5,
  /** Woven hut / built structure. */
  Hut: 6,
  /** Marked stockpile floor (still solid bark-like). */
  Stockpile: 7,
  /** Free-floating or contained water — diggable / pourable voxels. */
  Water: 8,
} as const;

/** Collision solid — water/fire are diggable craft matter, not floors. */
export function isCollisionSolid(block: BlockId): boolean {
  return block !== Block.Air && block !== Block.Water && block !== Block.Fire;
}

/** Anything that occupies a cell for crafting (includes water). */
export function isOccupied(block: BlockId): boolean {
  return block !== Block.Air;
}

/** Face occlusion / meshing opacity (water is translucent-class). */
export function isOpaque(block: BlockId): boolean {
  return block !== Block.Air && block !== Block.Water;
}

export function isWater(block: BlockId): boolean {
  return block === Block.Water;
}

/** Walk speed multiplier when standing on this block. Foliage is living ground — walkable but slower. */
export function walkSpeedOn(block: BlockId): number {
  switch (block) {
    case Block.Foliage:
      return 0.62;
    case Block.Bark:
    case Block.Stockpile:
      return 1.0;
    case Block.Wood:
    case Block.Hut:
      return 0.9;
    case Block.Water:
      return 0.4;
    default:
      return 0.75;
  }
}

export function isHarvestable(block: BlockId): boolean {
  return block === Block.Foliage;
}

export function isBuildableFloor(block: BlockId): boolean {
  return (
    block === Block.Bark ||
    block === Block.Wood ||
    block === Block.Hut ||
    block === Block.Stockpile ||
    block === Block.Foliage
  );
}

export interface BodyTransform {
  x: number;
  y: number;
  z: number;
  /** Quaternion components; identity = tidally aligned. */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export function identityTransform(x = 0, y = 0, z = 0): BodyTransform {
  return { x, y, z, qx: 0, qy: 0, qz: 0, qw: 1 };
}

/** Placeholder: real chunk store arrives in Phase 1. */
export interface VoxelBody {
  id: number;
  transform: BodyTransform;
  /** Reserved for chunk map keyed by "cx,cy,cz". */
  chunks: Map<string, Uint8Array>;
}
