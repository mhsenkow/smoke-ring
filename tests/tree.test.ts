/**
 * Phase 1 tests — tree generation, tidal field, navgraph.
 */

import { describe, expect, it } from 'vitest';
import { tidalGravity, DEFAULT_N } from '../src/sim/cw';
import { feelGravity, sampleDown } from '../src/sim/colonist';
import { Block } from '../src/world/voxels';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';
import { bakeNavGraph, graphStats, nearestNode } from '../src/world/navgraph';
import { meshChunk } from '../src/world/mesher';
import { CHUNK_SIZE } from '../src/world/voxels';

describe('integral tree generation', () => {
  it('produces bark trunk and foliage tufts with ∫ bend', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 80,
      tuftRx: 12,
      tuftRy: 14,
      tuftRz: 10,
      tuftBend: 12,
      seed: 'test-tree',
    });

    expect(tree.body.solidCount()).toBeGreaterThan(500);
    expect(tree.body.chunks.size).toBeGreaterThan(0);

    // Midtrunk is bark/wood
    const mid = tree.body.get(0, 0, 0);
    expect(mid === Block.Bark || mid === Block.Wood).toBe(true);

    // ∫ bend: foliage exists toward +Y on the Out end and −Y on the In end
    let foliageOut = 0;
    let foliageIn = 0;
    for (const [x, y, z] of scanBox(tree.body, 25, 60, 0, 40, -15, 15)) {
      if (tree.body.get(x, y, z) === Block.Foliage) foliageOut++;
    }
    for (const [x, y, z] of scanBox(tree.body, -60, -25, -40, 0, -15, 15)) {
      if (tree.body.get(x, y, z) === Block.Foliage) foliageIn++;
    }
    expect(foliageOut).toBeGreaterThan(10);
    expect(foliageIn).toBeGreaterThan(10);
    expect(tree.tipAnchors.out.y).toBeGreaterThan(tree.tipAnchors.inn.y);

    // Spawns are in air above the landing pad
    expect(
      tree.body.isSolid(
        Math.floor(tree.outTuftSpawn.x),
        Math.floor(tree.outTuftSpawn.y),
        Math.floor(tree.outTuftSpawn.z),
      ),
    ).toBe(false);

    // Pad has bark under the spawn (one step along tidal down)
    const down = Math.sign(tree.outTuftSpawn.x) || 1;
    const underX = Math.floor(tree.outTuftSpawn.x + down);
    // Search nearby for bark pad
    let foundBark = false;
    for (let dy = -8; dy <= 8 && !foundBark; dy++) {
      for (let dz = -8; dz <= 8 && !foundBark; dz++) {
        if (tree.body.get(underX, Math.floor(tree.outTuftSpawn.y) + dy, Math.floor(tree.outTuftSpawn.z) + dz) === Block.Bark) {
          foundBark = true;
        }
      }
    }
    expect(foundBark).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    const a = generateIntegralTree({ ...PHASE1_TREE, trunkLength: 60, seed: 'det' });
    const b = generateIntegralTree({ ...PHASE1_TREE, trunkLength: 60, seed: 'det' });
    expect(a.body.solidCount()).toBe(b.body.solidCount());
    expect(a.body.get(0, 0, 0)).toBe(b.body.get(0, 0, 0));
  });
});

describe('tidal gravity on tree', () => {
  it('Out-tuft down is +X, In-tuft down is -X, mid is ~0', () => {
    const out = sampleDown(80, 0, DEFAULT_N);
    const inn = sampleDown(-80, 0, DEFAULT_N);
    const mid = sampleDown(0, 0, DEFAULT_N);

    expect(out.dx).toBe(1);
    expect(inn.dx).toBe(-1);
    expect(mid.mag).toBe(0);
    // Raw tidal strength grows with |x|; feelGravity clamps at tips
    expect(Math.abs(tidalGravity(80, 0))).toBeGreaterThan(Math.abs(tidalGravity(20, 0)));
    expect(feelGravity(10, 0)).toBeLessThan(14);
  });

  it('matches cw.tidalGravity sign', () => {
    expect(tidalGravity(50, 0)).toBeGreaterThan(0);
    expect(tidalGravity(-50, 0)).toBeLessThan(0);
  });
});

describe('mesher', () => {
  it('emits faces for a solid chunk', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 40,
      tuftRx: 8,
      tuftRy: 8,
      tuftRz: 6,
      tuftBend: 6,
      seed: 'mesh',
    });
    // Find a non-empty chunk
    const key = [...tree.body.chunks.keys()][0]!;
    const [cx, cy, cz] = key.split(',').map(Number) as [number, number, number];
    const mesh = meshChunk(tree.body, cx, cy, cz);
    expect(mesh).not.toBeNull();
    expect(mesh!.vertexCount).toBeGreaterThan(0);
    expect(mesh!.indexCount).toBeGreaterThan(0);
    expect(mesh!.positions.length).toBe(mesh!.vertexCount * 3);
  });
});

describe('navgraph', () => {
  it('bakes nodes on exposed faces near a tuft', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 60,
      tuftRx: 10,
      tuftRy: 12,
      tuftRz: 8,
      tuftBend: 10,
      seed: 'nav',
    });
    const half = 30;
    const graph = bakeNavGraph(tree.body, {
      minX: half - 5,
      maxX: tree.body.maxX,
      maxNodes: 5000,
    });
    const stats = graphStats(graph);
    expect(stats.nodes).toBeGreaterThan(50);
    expect(stats.edges).toBeGreaterThan(50);

    const n = nearestNode(
      graph,
      tree.outTuftSpawn.x,
      tree.outTuftSpawn.y,
      tree.outTuftSpawn.z,
    );
    expect(n).not.toBeNull();
  });
});

describe('chunk sizing', () => {
  it('uses 16³ chunks', () => {
    expect(CHUNK_SIZE).toBe(16);
  });
});

function* scanBox(
  _body: unknown,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
): Generator<[number, number, number]> {
  for (let x = x0; x <= x1; x += 2) {
    for (let y = y0; y <= y1; y += 2) {
      for (let z = z0; z <= z1; z += 2) {
        yield [x, y, z];
      }
    }
  }
}
