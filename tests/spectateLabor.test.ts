import { describe, expect, it } from 'vitest';
import {
  bootstrapColonyPlan,
  createColonyState,
  totalWorkLeft,
} from '../src/sim/colonyPlan';
import { createRng } from '../src/sim/rng';
import {
  createTribe,
  kickstartTribeJobs,
  stepTribesperson,
  tribeStats,
} from '../src/sim/tribe';
import { snapToGround } from '../src/sim/colonist';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';

describe('spectate evolution — balanced labor', () => {
  it('spreads workers across pave/plaza/garden/build instead of all mining', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 80,
      tuftRx: 16,
      tuftRy: 18,
      tuftRz: 14,
      tuftBend: 14,
      seed: 'spectate-labor',
    });
    const colony = createColonyState(tree.outTuftSpawn, 30);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    expect(totalWorkLeft(colony)).toBeGreaterThan(40);
    expect(colony.pathQueue.length + colony.plazaQueue.length).toBeGreaterThan(20);

    const tribe = createTribe(tree.outTuftSpawn, 12, 'spectate-labor');
    for (const p of tribe) snapToGround(p.body, tree.body, tree.xCenter, 4);
    kickstartTribeJobs(tribe, tree.body, colony, tree.xCenter);

    const rng = createRng('spectate-labor');
    for (let tick = 0; tick < 200; tick++) {
      const stats = tribeStats(tribe);
      const ctx = {
        jobCounts: {
          mine: stats.mining,
          pave: stats.paving,
          plaza: stats.plaza,
          garden: stats.gardening,
          build: stats.building,
          gather: stats.gathering,
          forage: stats.foraging,
        },
      };
      for (const p of tribe) {
        stepTribesperson(p, tree.body, colony, tree.xCenter, 0.05, rng, ctx);
      }
    }

    const end = tribeStats(tribe);
    const craft =
      end.paving + end.plaza + end.gardening + end.building + end.mining;
    expect(craft).toBeGreaterThan(6);
    // Must not be a pure mining pile — other crafts get hands
    expect(end.paving + end.plaza + end.gardening + end.building).toBeGreaterThan(2);
    expect(end.mining).toBeLessThan(tribe.length - 1);
  });

  it('plants beds while gardening so passive food can start', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      seed: 'spectate-beds',
      trunkLength: 80,
      tuftRx: 16,
      tuftRy: 18,
      tuftRz: 14,
      tuftBend: 14,
    });
    const colony = createColonyState(tree.outTuftSpawn, 24);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    expect(colony.gardenQueue.length).toBeGreaterThan(10);

    const tribe = createTribe(tree.outTuftSpawn, 12, 'spectate-beds');
    for (const p of tribe) {
      snapToGround(p.body, tree.body, tree.xCenter, 4);
      // Force garden roles to plant
      p.role = 'Gardener';
    }
    kickstartTribeJobs(tribe, tree.body, colony, tree.xCenter);
    const rng = createRng('spectate-beds');
    for (let tick = 0; tick < 400; tick++) {
      const stats = tribeStats(tribe);
      for (const p of tribe) {
        stepTribesperson(p, tree.body, colony, tree.xCenter, 0.05, rng, {
          jobCounts: { garden: stats.gardening, mine: stats.mining },
        });
      }
    }
    expect(colony.bedsPlanted).toBeGreaterThan(0);
  });
});
