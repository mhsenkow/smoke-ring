/**
 * Surface navgraph over exposed voxel faces.
 * Nodes = walkable/climbable faces; edges typed walk | climb | leap.
 * Phase 1: full bake; incremental patch arrives when building/fire land.
 */

import type { VoxelBodyStore } from './chunkStore';

export type EdgeType = 'walk' | 'climb' | 'leap';

export interface NavNode {
  id: number;
  /** Voxel the face belongs to. */
  x: number;
  y: number;
  z: number;
  /** Outward face normal (unit axis). */
  nx: number;
  ny: number;
  nz: number;
  /** Center of the face in body-local space. */
  cx: number;
  cy: number;
  cz: number;
}

export interface NavEdge {
  to: number;
  type: EdgeType;
  cost: number;
}

export interface NavGraph {
  nodes: NavNode[];
  /** Adjacency: nodeId → edges */
  edges: Map<number, NavEdge[]>;
}

const FACE_NORMALS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function nodeKey(x: number, y: number, z: number, nx: number, ny: number, nz: number): string {
  return `${x},${y},${z},${nx},${ny},${nz}`;
}

/**
 * Bake a navgraph for a body. Optionally restrict to a bounding box for speed.
 * A face is walkable if the voxel is solid and the neighbor along the normal is air.
 */
export function bakeNavGraph(
  body: VoxelBodyStore,
  opts: {
    minX?: number;
    maxX?: number;
    minY?: number;
    maxY?: number;
    minZ?: number;
    maxZ?: number;
    /** Max nodes (budget). */
    maxNodes?: number;
  } = {},
): NavGraph {
  const minX = opts.minX ?? body.minX;
  const maxX = opts.maxX ?? body.maxX;
  const minY = opts.minY ?? body.minY;
  const maxY = opts.maxY ?? body.maxY;
  const minZ = opts.minZ ?? body.minZ;
  const maxZ = opts.maxZ ?? body.maxZ;
  const maxNodes = opts.maxNodes ?? 50_000;

  const nodes: NavNode[] = [];
  const keyToId = new Map<string, number>();

  for (let x = minX; x < maxX; x++) {
    for (let y = minY; y < maxY; y++) {
      for (let z = minZ; z < maxZ; z++) {
        if (!body.isSolid(x, y, z)) continue;
        for (const [nx, ny, nz] of FACE_NORMALS) {
          if (body.isSolid(x + nx, y + ny, z + nz)) continue;
          if (nodes.length >= maxNodes) break;
          const id = nodes.length;
          const key = nodeKey(x, y, z, nx, ny, nz);
          keyToId.set(key, id);
          nodes.push({
            id,
            x,
            y,
            z,
            nx,
            ny,
            nz,
            cx: x + 0.5 + nx * 0.5,
            cy: y + 0.5 + ny * 0.5,
            cz: z + 0.5 + nz * 0.5,
          });
        }
        if (nodes.length >= maxNodes) break;
      }
      if (nodes.length >= maxNodes) break;
    }
    if (nodes.length >= maxNodes) break;
  }

  const edges = new Map<number, NavEdge[]>();

  for (const node of nodes) {
    const list: NavEdge[] = [];
    // Connect to neighboring faces that share an edge and are reachable
    for (const other of neighborCandidates(node, keyToId, nodes)) {
      const type = classifyEdge(node, other);
      const dx = other.cx - node.cx;
      const dy = other.cy - node.cy;
      const dz = other.cz - node.cz;
      const dist = Math.hypot(dx, dy, dz);
      const costMult = type === 'climb' ? 1.6 : type === 'leap' ? 2.2 : 1;
      list.push({ to: other.id, type, cost: dist * costMult });
    }
    edges.set(node.id, list);
  }

  return { nodes, edges };
}

function neighborCandidates(
  node: NavNode,
  keyToId: Map<string, number>,
  nodes: NavNode[],
): NavNode[] {
  const out: NavNode[] = [];
  // Check adjacent voxels' exposed faces within a small radius
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        for (const [nx, ny, nz] of FACE_NORMALS) {
          const key = nodeKey(node.x + dx, node.y + dy, node.z + dz, nx, ny, nz);
          const id = keyToId.get(key);
          if (id === undefined) continue;
          const other = nodes[id]!;
          // Must be reasonably close in face-center space
          const d = Math.hypot(
            other.cx - node.cx,
            other.cy - node.cy,
            other.cz - node.cz,
          );
          if (d > 0.1 && d < 2.1) out.push(other);
        }
      }
    }
  }
  return out;
}

function classifyEdge(a: NavNode, b: NavNode): EdgeType {
  const sameNormal =
    a.nx === b.nx && a.ny === b.ny && a.nz === b.nz;
  const dot =
    a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
  if (sameNormal) return 'walk';
  if (dot >= 0) return 'climb';
  return 'leap';
}

/** Nearest node to a body-local point (linear scan — fine for Phase 1 caps). */
export function nearestNode(
  graph: NavGraph,
  x: number,
  y: number,
  z: number,
): NavNode | null {
  let best: NavNode | null = null;
  let bestD = Infinity;
  for (const n of graph.nodes) {
    const d = (n.cx - x) ** 2 + (n.cy - y) ** 2 + (n.cz - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

export function graphStats(graph: NavGraph): { nodes: number; edges: number } {
  let edges = 0;
  for (const list of graph.edges.values()) edges += list.length;
  return { nodes: graph.nodes.length, edges };
}
