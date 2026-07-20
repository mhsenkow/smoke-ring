import { describe, expect, it } from 'vitest';
import {
  bootstrapColonyPlan,
  createColonyState,
  tickColonyIdle,
  totalWorkLeft,
} from '../src/sim/colonyPlan';
import { createRng } from '../src/sim/rng';
import {
  createTribe,
  createTribespersonAt,
  tribeCapacity,
  tryGrowTribe,
} from '../src/sim/tribe';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';

describe('idle colony loop', () => {
  it('planted beds grow food passively', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-food' });
    const colony = createColonyState(tree.outTuftSpawn, 10);
    colony.bedsPlanted = 20;
    let grown = 0;
    for (let i = 0; i < 100; i++) {
      grown += tickColonyIdle(colony, tree.body, tree.xCenter, 0.5).foodGrown;
    }
    expect(grown).toBeGreaterThan(10);
    expect(colony.stockpile.food).toBeGreaterThan(10);
  });

  it('tiers up when all goals are met and dreams bigger', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-tier' });
    const colony = createColonyState(tree.outTuftSpawn, 10);
    // Force a "goals all met" state
    colony.hutGoal = 0;
    colony.gardenGoal = 0;
    colony.cisternGoal = 0;
    colony.plazaRadiusGoal = 0;
    colony.mineRadiusGoal = 0;
    const fx = tickColonyIdle(colony, tree.body, tree.xCenter, 0.05);
    expect(fx.tierUp).toBe(2);
    expect(colony.tier).toBe(2);
    expect(colony.hutGoal).toBeGreaterThan(0);
    expect(colony.mineRadiusGoal).toBeGreaterThan(0);
    // Tier-up seeds fresh work immediately
    expect(totalWorkLeft(colony)).toBeGreaterThan(0);
  });

  it('food surplus + finished huts attract newcomers up to capacity', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-grow' });
    const colony = createColonyState(tree.outTuftSpawn, 100);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    // Finish two huts by force
    for (const h of colony.huts.slice(0, 2)) {
      h.queue.length = 0;
      h.done = true;
    }
    const tribe = createTribe(tree.outTuftSpawn, 10, 'idle-grow');
    const rng = createRng('idle-grow');
    const before = tribe.length;
    const cap = tribeCapacity(colony);
    expect(cap).toBe(14);
    for (let i = 0; i < 20; i++) {
      tryGrowTribe(tribe, colony, tree.body, tree.xCenter, rng);
    }
    expect(tribe.length).toBeGreaterThan(before);
    expect(tribe.length).toBeLessThanOrEqual(cap);
    // Growth costs food
    expect(colony.stockpile.food).toBeLessThan(100);
  });

  it('recreates a saved newcomer deterministically', () => {
    const a = createTribespersonAt(17, 1, 2, 3);
    const b = createTribespersonAt(17, 9, 9, 9);
    expect(a.name).toBe(b.name);
    expect(a.role).toBe(b.role);
    expect(a.color).toBe(b.color);
  });
});
