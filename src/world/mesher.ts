/**
 * Greedy meshing for a single chunk (Phase 1: main thread).
 * Emits quads with per-vertex ambient occlusion.
 * Body-local coords; face normals in ±X/±Y/±Z.
 */

import { Block, CHUNK_SIZE, isOpaque, type BlockId } from './voxels';
import type { VoxelBodyStore } from './chunkStore';

export interface MeshArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
}

/** Palette — every craftable matter is a voxel color. */
const BLOCK_RGB: Record<number, [number, number, number]> = {
  [Block.Bark]: [0.42, 0.28, 0.16],
  [Block.Foliage]: [0.22, 0.48, 0.28],
  [Block.Wood]: [0.55, 0.4, 0.22],
  [Block.Cistern]: [0.35, 0.55, 0.7],
  [Block.Fire]: [0.95, 0.45, 0.12],
  [Block.Hut]: [0.62, 0.48, 0.28],
  [Block.Stockpile]: [0.5, 0.38, 0.18],
  [Block.Water]: [0.25, 0.55, 0.85],
};

/** Hide a face when the neighbor fully covers it. */
function faceHidden(self: BlockId, neighbor: BlockId): boolean {
  if (neighbor === Block.Air) return false;
  if (self === Block.Water) {
    return neighbor === Block.Water || isOpaque(neighbor);
  }
  // Opaque: hide against other opaque; show against water/air
  return isOpaque(neighbor);
}

const FACES: Array<{
  /** Axis: 0=x, 1=y, 2=z */
  axis: 0 | 1 | 2;
  /** +1 or -1 */
  dir: 1 | -1;
  /** Corners of the face in (u,v) → offset from voxel origin on the face plane. */
  corners: Array<[number, number, number]>;
  normal: [number, number, number];
}> = [
  // +X
  {
    axis: 0,
    dir: 1,
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
    normal: [1, 0, 0],
  },
  // -X
  {
    axis: 0,
    dir: -1,
    corners: [
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
      [0, 0, 0],
    ],
    normal: [-1, 0, 0],
  },
  // +Y
  {
    axis: 1,
    dir: 1,
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
    normal: [0, 1, 0],
  },
  // -Y
  {
    axis: 1,
    dir: -1,
    corners: [
      [0, 0, 1],
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
    ],
    normal: [0, -1, 0],
  },
  // +Z
  {
    axis: 2,
    dir: 1,
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    normal: [0, 0, 1],
  },
  // -Z
  {
    axis: 2,
    dir: -1,
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    normal: [0, 0, -1],
  },
];

/**
 * Naive (non-greedy) face emission with AO — Phase 1 readability over max merge.
 * True greedy merge can land when remesh budget matters (fire).
 */
export function meshChunk(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
): MeshArrays | null {
  const chunk = body.chunks.get(`${cx},${cy},${cz}`);
  if (!chunk) return null;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let v = 0;

  const ox = cx * CHUNK_SIZE;
  const oy = cy * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = ox + lx;
        const wy = oy + ly;
        const wz = oz + lz;
        const block = body.get(wx, wy, wz);
        if (block === Block.Air) continue;
        const rgb = BLOCK_RGB[block] ?? [1, 0, 1];

        for (const face of FACES) {
          const nx = wx + (face.axis === 0 ? face.dir : 0);
          const ny = wy + (face.axis === 1 ? face.dir : 0);
          const nz = wz + (face.axis === 2 ? face.dir : 0);
          if (faceHidden(block, body.get(nx, ny, nz))) continue;

          const base = v;
          for (let c = 0; c < 4; c++) {
            const [dx, dy, dz] = face.corners[c]!;
            positions.push(wx + dx, wy + dy, wz + dz);
            normals.push(face.normal[0], face.normal[1], face.normal[2]);
            const ao = vertexAO(body, wx, wy, wz, face.normal, dx, dy, dz);
            const shade = 0.55 + 0.45 * ao;
            colors.push(rgb[0]! * shade, rgb[1]! * shade, rgb[2]! * shade);
            v++;
          }
          // winding: 0,1,2 / 0,2,3
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  if (v === 0) return null;

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    vertexCount: v,
    indexCount: indices.length,
  };
}

/** Mesh every dirty chunk; returns list of (key, mesh). Clears dirty set. */
export function meshDirtyChunks(
  body: VoxelBodyStore,
): Array<{ key: string; cx: number; cy: number; cz: number; mesh: MeshArrays }> {
  const out: Array<{
    key: string;
    cx: number;
    cy: number;
    cz: number;
    mesh: MeshArrays;
  }> = [];
  for (const key of body.dirty) {
    const [cx, cy, cz] = key.split(',').map(Number) as [number, number, number];
    const mesh = meshChunk(body, cx, cy, cz);
    if (mesh) out.push({ key, cx, cy, cz, mesh });
  }
  body.clearDirty();
  return out;
}

/**
 * Classic Minecraft-style vertex AO: look at side1, side2, corner neighbors
 * outward from the face.
 */
function vertexAO(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  normal: [number, number, number],
  cornerDx: number,
  cornerDy: number,
  cornerDz: number,
): number {
  // Offset from voxel center toward the corner, then step into the empty face side
  const sx = Math.sign(cornerDx - 0.5) || (normal[0] !== 0 ? 0 : 1);
  const sy = Math.sign(cornerDy - 0.5) || (normal[1] !== 0 ? 0 : 1);
  const sz = Math.sign(cornerDz - 0.5) || (normal[2] !== 0 ? 0 : 1);

  // Two edge neighbors + corner in the plane of the face, on the empty side
  let side1: boolean;
  let side2: boolean;
  let corner: boolean;

  if (normal[0] !== 0) {
    side1 = body.isSolid(x + normal[0], y + sy, z);
    side2 = body.isSolid(x + normal[0], y, z + sz);
    corner = body.isSolid(x + normal[0], y + sy, z + sz);
  } else if (normal[1] !== 0) {
    side1 = body.isSolid(x + sx, y + normal[1], z);
    side2 = body.isSolid(x, y + normal[1], z + sz);
    corner = body.isSolid(x + sx, y + normal[1], z + sz);
  } else {
    side1 = body.isSolid(x + sx, y, z + normal[2]);
    side2 = body.isSolid(x, y + sy, z + normal[2]);
    corner = body.isSolid(x + sx, y + sy, z + normal[2]);
  }

  if (side1 && side2) return 0;
  return (3 - (Number(side1) + Number(side2) + Number(corner))) / 3;
}

export function blockColor(block: BlockId): [number, number, number] {
  return BLOCK_RGB[block] ?? [1, 0, 1];
}
