/**
 * Per-body chunked voxel store.
 * Body-local integer coords; chunks are 16³ palette Uint8Arrays.
 */

import { Block, CHUNK_SIZE, identityTransform, isCollisionSolid, type BlockId, type BodyTransform } from './voxels';

export function chunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

export function parseChunkKey(key: string): [number, number, number] {
  const [a, b, c] = key.split(',').map(Number);
  return [a!, b!, c!];
}

export function worldToChunk(x: number, y: number, z: number): {
  cx: number;
  cy: number;
  cz: number;
  lx: number;
  ly: number;
  lz: number;
} {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  return {
    cx,
    cy,
    cz,
    lx: x - cx * CHUNK_SIZE,
    ly: y - cy * CHUNK_SIZE,
    lz: z - cz * CHUNK_SIZE,
  };
}

function localIndex(lx: number, ly: number, lz: number): number {
  return lx + ly * CHUNK_SIZE + lz * CHUNK_SIZE * CHUNK_SIZE;
}

export class VoxelBodyStore {
  id: number;
  transform: BodyTransform;
  readonly chunks = new Map<string, Uint8Array>();
  readonly dirty = new Set<string>();

  /** Axis-aligned bounds in body-local coords (inclusive min, exclusive max). */
  minX = 0;
  minY = 0;
  minZ = 0;
  maxX = 0;
  maxY = 0;
  maxZ = 0;
  private hasBounds = false;

  constructor(id: number, transform: BodyTransform = identityTransform()) {
    this.id = id;
    this.transform = transform;
  }

  get(x: number, y: number, z: number): BlockId {
    const { cx, cy, cz, lx, ly, lz } = worldToChunk(x, y, z);
    const chunk = this.chunks.get(chunkKey(cx, cy, cz));
    if (!chunk) return Block.Air;
    return chunk[localIndex(lx, ly, lz)]!;
  }

  set(x: number, y: number, z: number, block: BlockId): void {
    const { cx, cy, cz, lx, ly, lz } = worldToChunk(x, y, z);
    const key = chunkKey(cx, cy, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      if (block === Block.Air) return;
      chunk = new Uint8Array(CHUNK_SIZE ** 3);
      this.chunks.set(key, chunk);
    }
    const idx = localIndex(lx, ly, lz);
    if (chunk[idx] === block) return;
    chunk[idx] = block;
    this.dirty.add(key);
    this.expandBounds(x, y, z);
  }

  isSolid(x: number, y: number, z: number): boolean {
    return isCollisionSolid(this.get(x, y, z));
  }

  /** True if cell has any craft matter (including water). */
  isFilled(x: number, y: number, z: number): boolean {
    return this.get(x, y, z) !== Block.Air;
  }

  clearDirty(): void {
    this.dirty.clear();
  }

  markAllDirty(): void {
    for (const key of this.chunks.keys()) this.dirty.add(key);
  }

  solidCount(): number {
    let n = 0;
    for (const chunk of this.chunks.values()) {
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] !== Block.Air) n++;
      }
    }
    return n;
  }

  countBlock(block: BlockId): number {
    let n = 0;
    for (const chunk of this.chunks.values()) {
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] === block) n++;
      }
    }
    return n;
  }

  /** Visit every non-air voxel (body-local integer coords). */
  forEachFilled(
    fn: (x: number, y: number, z: number, block: BlockId) => void,
  ): void {
    for (const [key, chunk] of this.chunks) {
      const [cx, cy, cz] = parseChunkKey(key);
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let ly = 0; ly < CHUNK_SIZE; ly++) {
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const b = chunk[localIndex(lx, ly, lz)]!;
            if (b === Block.Air) continue;
            fn(
              cx * CHUNK_SIZE + lx,
              cy * CHUNK_SIZE + ly,
              cz * CHUNK_SIZE + lz,
              b,
            );
          }
        }
      }
    }
  }

  /** Wipe all voxels (keeps id/transform). */
  clearAll(): void {
    this.chunks.clear();
    this.dirty.clear();
    this.hasBounds = false;
    this.minX = this.minY = this.minZ = 0;
    this.maxX = this.maxY = this.maxZ = 0;
  }

  private expandBounds(x: number, y: number, z: number): void {
    if (!this.hasBounds) {
      this.minX = x;
      this.minY = y;
      this.minZ = z;
      this.maxX = x + 1;
      this.maxY = y + 1;
      this.maxZ = z + 1;
      this.hasBounds = true;
      return;
    }
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (z < this.minZ) this.minZ = z;
    if (x + 1 > this.maxX) this.maxX = x + 1;
    if (y + 1 > this.maxY) this.maxY = y + 1;
    if (z + 1 > this.maxZ) this.maxZ = z + 1;
  }
}
