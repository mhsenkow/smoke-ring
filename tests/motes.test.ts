import { describe, expect, it } from 'vitest';
import { createColonyState } from '../src/sim/colonyPlan';
import {
  nearestActiveMote,
  spawnMoteField,
  tickMotes,
  tryCollectMote,
} from '../src/sim/motes';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';

describe('energy motes', () => {
  it('drifts toward foliage and lodges', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'mote-lodge' });
    const colony = createColonyState(tree.outTuftSpawn, 8);
    const motes = spawnMoteField(6, 'mote-lodge', PHASE1_TREE.trunkLength);
    for (let i = 0; i < 400; i++) {
      tickMotes(motes, tree.body, colony, tree.xCenter, 0.05);
    }
    const lodged = motes.filter((m) => m.lodged);
    expect(lodged.length).toBeGreaterThan(0);
  });

  it('bleeds lodged energy into colony pool', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'mote-bleed' });
    const colony = createColonyState(tree.outTuftSpawn, 8);
    const motes = spawnMoteField(4, 'mote-bleed', PHASE1_TREE.trunkLength);
    for (const m of motes) {
      m.lodged = true;
      m.energy = 10;
    }
    tickMotes(motes, tree.body, colony, tree.xCenter, 1);
    expect(colony.energy).toBeGreaterThan(0);
  });

  it('player/tribe collection removes mote', () => {
    const motes = spawnMoteField(3, 'mote-collect', 80);
    const m = motes[0]!;
    m.state.x = 0;
    m.state.y = 0;
    m.state.z = 0;
    const got = tryCollectMote(motes, 0, 0, 0, 5);
    expect(got.energy).toBeGreaterThan(0);
    expect(m.alive).toBe(false);
    expect(nearestActiveMote(motes, 0, 0, 0, 20)).toBeNull();
  });
});
