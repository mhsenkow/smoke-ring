import { describe, expect, it } from 'vitest';
import { Block, walkSpeedOn } from '../src/world/voxels';
import { digBlock, placeBlock, harvestFoliage, findNearbyFoliage } from '../src/world/build';
import { VoxelBodyStore } from '../src/world/chunkStore';
import { createStockpile, depositFood, takeFood } from '../src/sim/resources';
import { createTribe, kickstartTribeJobs, stepTribesperson, tribeStats } from '../src/sim/tribe';
import {
  bootstrapColonyPlan,
  createColonyState,
  pourWaterIntoCisterns,
} from '../src/sim/colonyPlan';
import { createRng } from '../src/sim/rng';
import { createColonist, snapToGround, sampleDown } from '../src/sim/colonist';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';
import { pavePathCell, createHutSite } from '../src/world/blueprints';

describe('walk speeds', () => {
  it('foliage is slower than bark', () => {
    expect(walkSpeedOn(Block.Foliage)).toBeLessThan(walkSpeedOn(Block.Bark));
  });
});

describe('build / harvest', () => {
  it('harvests foliage for food', () => {
    const body = new VoxelBodyStore(1);
    body.set(0, 0, 0, Block.Foliage);
    const h = harvestFoliage(body, 0, 0, 0);
    expect(h.ok).toBe(true);
    expect(h.foodGained).toBe(1);
  });

  it('places supported blocks', () => {
    const body = new VoxelBodyStore(1);
    body.set(5, 5, 4, Block.Bark);
    expect(placeBlock(body, 5, 5, 5, Block.Hut).ok).toBe(true);
  });

  it('paves foliage into bark paths', () => {
    const body = new VoxelBodyStore(1);
    body.set(1, 2, 3, Block.Foliage);
    expect(pavePathCell(body, 1, 2, 3)).toBe(true);
    expect(body.get(1, 2, 3)).toBe(Block.Bark);
  });
});

describe('colony plan + water hook', () => {
  it('bootstraps huts and paths, accepts poured water', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 60,
      tuftRx: 14,
      tuftRy: 16,
      tuftRz: 12,
      tuftBend: 10,
      seed: 'colony-plan',
    });
    const colony = createColonyState(tree.outTuftSpawn, 10);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    expect(colony.huts.length).toBeGreaterThan(0);
    expect(colony.pathQueue.length).toBeGreaterThan(5);
    expect(colony.plazaQueue.length).toBeGreaterThan(0);
    expect(colony.gardenQueue.length).toBeGreaterThan(0);
    expect(colony.mineQueue.length).toBeGreaterThan(0);

    // Pretend a cistern exists and pour pond water into it
    colony.cisterns.push({
      x: 0,
      y: 0,
      z: 0,
      water: 0,
      capacity: 40,
      dug: true,
    });
    expect(pourWaterIntoCisterns(colony, 15)).toBe(15);
    expect(colony.waterTotal).toBe(15);
  });

  it('creates a hut site queue', () => {
    const body = new VoxelBodyStore(1);
    for (let y = -2; y <= 2; y++) {
      for (let z = -2; z <= 2; z++) {
        body.set(10, y, z, Block.Foliage);
      }
    }
    const hut = createHutSite(body, 9, 0, 0, 0, 0);
    expect(hut.queue.length).toBeGreaterThan(5);
  });
});

describe('grounding', () => {
  it('snaps with floor clearance', () => {
    const body = new VoxelBodyStore(1);
    for (let y = -2; y <= 2; y++) {
      for (let z = -2; z <= 2; z++) body.set(10, y, z, Block.Bark);
    }
    const c = createColonist(8, 0, 0);
    expect(snapToGround(c, body, 0, 5)).toBe(true);
    expect(10 - c.x).toBeGreaterThan(0.28);
    expect(sampleDown(c.x, 0).dx).toBe(1);
  });
});

describe('tribe', () => {
  it('spawns with roles and job stats', () => {
    const tribe = createTribe({ x: 0, y: 0, z: 0 }, 8, 't');
    expect(tribe.length).toBe(8);
    expect(tribe.some((t) => t.role === 'Gardener')).toBe(true);
    expect(tribe.some((t) => t.role === 'Miner')).toBe(true);
    const stats = tribeStats(tribe);
    expect(stats.paving).toBe(0);
    expect(stats.building).toBe(0);
    expect(stats.gardening).toBe(0);
    expect(stats.plaza).toBe(0);
    expect(stats.mining).toBe(0);
  });

  it('works down mine / plaza / path queues on the tip', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 60,
      tuftRx: 14,
      tuftRy: 16,
      tuftRz: 12,
      tuftBend: 10,
      seed: 'tribe-work',
    });
    const colony = createColonyState(tree.outTuftSpawn, 20);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    const work0 =
      colony.mineQueue.length +
      colony.pathQueue.length +
      colony.plazaQueue.length +
      colony.gardenQueue.length;
    const tribe = createTribe(tree.outTuftSpawn, 8, 'tribe-work');
    for (const p of tribe) snapToGround(p.body, tree.body, tree.xCenter, 4);
    kickstartTribeJobs(tribe, tree.body, colony, tree.xCenter);
    const rng = createRng('tribe-work-sim');
    for (let t = 0; t < 500; t++) {
      for (const p of tribe) {
        stepTribesperson(p, tree.body, colony, tree.xCenter, 1 / 30, rng);
      }
    }
    const remaining =
      colony.mineQueue.length +
      colony.pathQueue.length +
      colony.plazaQueue.length +
      colony.gardenQueue.length;
    expect(remaining).toBeLessThan(work0);
  });
});

describe('stockpile', () => {
  it('deposits food', () => {
    const s = createStockpile(0, 0, 0, 5);
    depositFood(s, 3);
    expect(takeFood(s, 10)).toBe(8);
  });
});

describe('misc', () => {
  it('digs and finds foliage', () => {
    const body = new VoxelBodyStore(1);
    body.set(3, 1, 0, Block.Foliage);
    expect(findNearbyFoliage(body, 0, 0, 0, 5)).toEqual({ x: 3, y: 1, z: 0 });
    expect(digBlock(body, 3, 1, 0).ok).toBe(true);
  });
});
