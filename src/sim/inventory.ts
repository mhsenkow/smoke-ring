/**
 * Player craft inventory — dug voxels become placeable matter.
 */

import { Block, type BlockId } from '../world/voxels';

export interface VoxelInventory {
  bark: number;
  wood: number;
  foliage: number;
  water: number;
  hut: number;
  fire: number;
}

export function createInventory(partial: Partial<VoxelInventory> = {}): VoxelInventory {
  return {
    bark: 8,
    wood: 4,
    foliage: 0,
    water: 0,
    hut: 6,
    fire: 2,
    ...partial,
  };
}

export function inventoryCount(inv: VoxelInventory, block: BlockId): number {
  switch (block) {
    case Block.Bark:
      return inv.bark;
    case Block.Wood:
      return inv.wood;
    case Block.Foliage:
      return inv.foliage;
    case Block.Water:
      return inv.water;
    case Block.Hut:
      return inv.hut;
    case Block.Fire:
      return inv.fire;
    default:
      return 0;
  }
}

export function addToInventory(inv: VoxelInventory, block: BlockId, n = 1): boolean {
  switch (block) {
    case Block.Bark:
    case Block.Stockpile:
      inv.bark += n;
      return true;
    case Block.Wood:
      inv.wood += n;
      return true;
    case Block.Foliage:
      inv.foliage += n;
      return true;
    case Block.Water:
      inv.water += n;
      return true;
    case Block.Hut:
      inv.hut += n;
      return true;
    case Block.Fire:
      inv.fire += n;
      return true;
    case Block.Cistern:
      inv.bark += n; // lined timber salvage
      return true;
    default:
      return false;
  }
}

export function takeFromInventory(inv: VoxelInventory, block: BlockId, n = 1): boolean {
  if (inventoryCount(inv, block) < n) return false;
  switch (block) {
    case Block.Bark:
      inv.bark -= n;
      return true;
    case Block.Wood:
      inv.wood -= n;
      return true;
    case Block.Foliage:
      inv.foliage -= n;
      return true;
    case Block.Water:
      inv.water -= n;
      return true;
    case Block.Hut:
      inv.hut -= n;
      return true;
    case Block.Fire:
      inv.fire -= n;
      return true;
    default:
      return false;
  }
}

export function inventorySummary(inv: VoxelInventory): string {
  return `bark ${inv.bark} wood ${inv.wood} leaf ${inv.foliage} water ${inv.water} hut ${inv.hut} fire ${inv.fire}`;
}
