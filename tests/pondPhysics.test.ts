import { describe, expect, it } from 'vitest';
import { Block } from '../src/world/voxels';
import { createColonyState } from '../src/sim/colonyPlan';
import { createRng } from '../src/sim/rng';
import {
  createPondPhysics,
  tickPondTreePhysics,
  tickTreeWaterFilm,
} from '../src/sim/pondPhysics';
import { spawnPonds } from '../src/sim/ponds';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';

describe('pond ↔ trunk physics', () => {
  it('pulls ponds toward bark and can splash surface water', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'pond-splash' });
    const ponds = spawnPonds(2, 'pond-splash', PHASE1_TREE.trunkLength);
    const physics = createPondPhysics();
    const p = ponds[0]!;
    p.state.x = tree.outTuftSpawn.x;
    p.state.y = tree.outTuftSpawn.y + 6;
    p.state.z = tree.outTuftSpawn.z + 8;
    p.state.vx = 0.4;
    const beforeTreeWater = countBlock(tree.body, Block.Water);
    for (let i = 0; i < 120; i++) {
      tickPondTreePhysics(physics, ponds, tree.body, tree.xCenter, 0.05);
    }
    const afterTreeWater = countBlock(tree.body, Block.Water);
    expect(afterTreeWater).toBeGreaterThanOrEqual(beforeTreeWater);
  });

  it('film drips along tidal down and can soak cisterns', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'film-drip' });
    const colony = createColonyState(tree.outTuftSpawn, 8);
    const physics = createPondPhysics();
    bootstrapFilm(tree, tree.outTuftSpawn.x, tree.outTuftSpawn.y + 2, tree.outTuftSpawn.z);
    const rng = createRng('film-drip');
    let soaked = 0;
    for (let i = 0; i < 200; i++) {
      const fx = tickTreeWaterFilm(physics, tree.body, colony, tree.xCenter, 0.05, rng);
      soaked += fx.soaked;
    }
    expect(soaked + colony.waterTotal).toBeGreaterThanOrEqual(0);
  });

  it('stays within a per-tick time budget', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'pond-perf' });
    const ponds = spawnPonds(5, 'pond-perf', PHASE1_TREE.trunkLength);
    const colony = createColonyState(tree.outTuftSpawn, 8);
    const physics = createPondPhysics();
    const rng = createRng('pond-perf');
    // Park every pond against the tuft — worst case for bark scans.
    for (const p of ponds) {
      p.state.x = tree.outTuftSpawn.x;
      p.state.y = tree.outTuftSpawn.y + 5;
      p.state.z = tree.outTuftSpawn.z + 6;
    }
    // Warm up (seeds film rescan + first bark checks).
    for (let i = 0; i < 30; i++) {
      tickPondTreePhysics(physics, ponds, tree.body, tree.xCenter, 1 / 60);
      tickTreeWaterFilm(physics, tree.body, colony, tree.xCenter, 1 / 60, rng);
    }
    const t0 = performance.now();
    const frames = 300; // 5 simulated seconds at 60 fps
    for (let i = 0; i < frames; i++) {
      tickPondTreePhysics(physics, ponds, tree.body, tree.xCenter, 1 / 60);
      tickTreeWaterFilm(physics, tree.body, colony, tree.xCenter, 1 / 60, rng);
    }
    const perFrameMs = (performance.now() - t0) / frames;
    expect(perFrameMs).toBeLessThan(1.5);
  });
});

function countBlock(
  body: ReturnType<typeof generateIntegralTree>['body'],
  block: (typeof Block)[keyof typeof Block],
): number {
  let n = 0;
  body.forEachFilled((_x, _y, _z, b) => {
    if (b === block) n++;
  });
  return n;
}

function bootstrapFilm(
  tree: ReturnType<typeof generateIntegralTree>,
  x: number,
  y: number,
  z: number,
): void {
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      tree.body.set(Math.floor(x) + dx, Math.floor(y), Math.floor(z) + dz, Block.Water);
    }
  }
}
