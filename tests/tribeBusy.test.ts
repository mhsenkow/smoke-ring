import { describe, expect, it } from 'vitest';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';
import {
  bootstrapColonyPlan,
  createColonyState,
  colonyJobPressure,
  totalWorkLeft,
} from '../src/sim/colonyPlan';
import {
  createTribe,
  kickstartTribeJobs,
  stepTribesperson,
  tribeStats,
} from '../src/sim/tribe';
import { snapToGround } from '../src/sim/colonist';
import { createRng } from '../src/sim/rng';

describe('tribe stays busy converting', () => {
  it('keeps mining/building after kickstart', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 80,
      tuftRx: 16,
      tuftRy: 18,
      tuftRz: 14,
      tuftBend: 14,
      seed: 'busy-crew',
    });
    const colony = createColonyState(tree.outTuftSpawn, 24);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    expect(totalWorkLeft(colony)).toBeGreaterThan(20);
    expect(colonyJobPressure(colony).needMine).toBeGreaterThan(0.04);

    const tribe = createTribe(tree.outTuftSpawn, 10, 'busy-crew');
    for (const p of tribe) snapToGround(p.body, tree.body, tree.xCenter, 4);
    kickstartTribeJobs(tribe, tree.body, colony, tree.xCenter);

    const craft0 = tribe.filter((t) =>
      ['mine', 'pave', 'plaza', 'garden', 'build'].includes(t.job),
    ).length;
    expect(craft0).toBeGreaterThan(3);

    const rng = createRng('busy-crew-sim');
    for (let t = 0; t < 240; t++) {
      for (const p of tribe) {
        stepTribesperson(p, tree.body, colony, tree.xCenter, 1 / 30, rng);
      }
    }
    const stats = tribeStats(tribe);
    const craft =
      stats.mining +
      stats.paving +
      stats.plaza +
      stats.gardening +
      stats.building;
    const idle = tribe.filter((t) => t.job === 'idle').length;
    // Should still be converting, not all idle
    expect(craft + stats.hauling + stats.foraging).toBeGreaterThan(2);
    expect(idle).toBeLessThan(8);
  });
});
