/**
 * Fire cellular automaton — foliage burns fast; the Ring's nuclear weapon.
 * Tracks lit cells explicitly so we never scan the whole tree each tick.
 */

import { Block } from '../world/voxels';
import type { VoxelBodyStore } from '../world/chunkStore';
import type { Rng } from './rng';

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function key(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function parse(k: string): [number, number, number] {
  const [a, b, c] = k.split(',').map(Number);
  return [a!, b!, c!];
}

export class FireField {
  readonly cells = new Set<string>();

  ignite(body: VoxelBodyStore, x: number, y: number, z: number): boolean {
    const b = body.get(x, y, z);
    if (b === Block.Air || b === Block.Water || b === Block.Cistern) return false;
    body.set(x, y, z, Block.Fire);
    this.cells.add(key(x, y, z));
    return true;
  }

  note(x: number, y: number, z: number): void {
    this.cells.add(key(x, y, z));
  }

  get size(): number {
    return this.cells.size;
  }

  /**
   * Advance fire. Returns cells changed (spread + burnout).
   */
  tick(body: VoxelBodyStore, dt: number, rng: Rng, budget = 64): number {
    if (this.cells.size === 0) return 0;
    let changed = 0;
    const current = [...this.cells];
    const next = new Set<string>();

    for (const k of current) {
      if (changed >= budget) {
        next.add(k);
        continue;
      }
      const [x, y, z] = parse(k);
      if (body.get(x, y, z) !== Block.Fire) continue;

      for (const [dx, dy, dz] of NEIGHBORS) {
        if (changed >= budget) break;
        if (rng() > Math.min(0.95, 0.55 * dt * 10)) continue;
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        const n = body.get(nx, ny, nz);
        if (n === Block.Foliage || n === Block.Hut) {
          body.set(nx, ny, nz, Block.Fire);
          next.add(key(nx, ny, nz));
          changed++;
        } else if (n === Block.Wood && rng() < 0.2 * dt * 8) {
          body.set(nx, ny, nz, Block.Fire);
          next.add(key(nx, ny, nz));
          changed++;
        }
      }

      if (rng() < 0.45 * dt * 5 + 0.1) {
        body.set(x, y, z, Block.Air);
        changed++;
      } else {
        next.add(k);
      }
    }

    this.cells.clear();
    for (const k of next) this.cells.add(k);
    return changed;
  }

  /** Douse a fire cell (water or stomping). */
  extinguish(body: VoxelBodyStore, x: number, y: number, z: number): boolean {
    const k = key(x, y, z);
    if (body.get(x, y, z) !== Block.Fire && !this.cells.has(k)) return false;
    body.set(x, y, z, Block.Air);
    this.cells.delete(k);
    return true;
  }

  nearest(
    x: number,
    y: number,
    z: number,
  ): { x: number; y: number; z: number } | null {
    let best: { x: number; y: number; z: number } | null = null;
    let bestD = Infinity;
    for (const k of this.cells) {
      const [fx, fy, fz] = parse(k);
      const d = (fx - x) ** 2 + (fy - y) ** 2 + (fz - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { x: fx, y: fy, z: fz };
      }
    }
    return best;
  }

  toArray(): string[] {
    return [...this.cells];
  }

  fromArray(keys: string[]): void {
    this.cells.clear();
    for (const k of keys) this.cells.add(k);
  }
}
