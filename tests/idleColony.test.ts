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
import { createWingPod, refuelWingFromEnergy } from '../src/sim/wingPod';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';
import { enqueueHutUpgrade } from '../src/world/blueprints';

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
    colony.hutGoal = 0;
    colony.gardenGoal = 0;
    colony.cisternGoal = 0;
    colony.plazaRadiusGoal = 0;
    colony.mineRadiusGoal = 0;
    colony.bedsPlanted = 4;
    const fx = tickColonyIdle(colony, tree.body, tree.xCenter, 0.05);
    expect(fx.tierUp).toBe(2);
    expect(colony.tier).toBe(2);
    expect(colony.hutGoal).toBeGreaterThan(0);
    expect(colony.mineRadiusGoal).toBeGreaterThan(0);
    expect(totalWorkLeft(colony)).toBeGreaterThan(0);
  });

  it('mills excess food into seeds and opens garden plots', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-seeds' });
    const colony = createColonyState(tree.outTuftSpawn, 120);
    colony.stockpile.food = 120;
    let milled = 0;
    let plots = 0;
    for (let i = 0; i < 40; i++) {
      const fx = tickColonyIdle(colony, tree.body, tree.xCenter, 0.5);
      milled += fx.seedsMilled;
      plots += fx.plotsSeeded;
    }
    expect(milled + plots).toBeGreaterThan(0);
  });

  it('upgraded huts raise population capacity', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-cap' });
    const colony = createColonyState(tree.outTuftSpawn, 40);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    for (const h of colony.huts.slice(0, 2)) {
      h.queue.length = 0;
      h.done = true;
      h.level = 2;
    }
    // Clear unfinished hut partial credit so capacity is pure loft math
    for (const h of colony.huts.slice(2)) {
      h.queue.length = 0;
      h.done = false;
    }
    expect(tribeCapacity(colony)).toBe(12 + 2 * 2 * 2);
  });

  it('queues hut upgrades when wood is plentiful', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-up' });
    const colony = createColonyState(tree.outTuftSpawn, 40);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    const hut = colony.huts[0]!;
    hut.queue.length = 0;
    hut.done = true;
    hut.level = 1;
    colony.stockpile.wood = 20;
    const fx = tickColonyIdle(colony, tree.body, tree.xCenter, 0.05);
    expect(fx.upgradesQueued).toBeGreaterThan(0);
    expect(hut.upgrading || hut.queue.length > 0).toBe(true);
  });

  it('wing pod drinks colony energy at the dock', () => {
    const wing = createWingPod({ x: 0, y: 0, z: 0 });
    wing.fuel = 10;
    const pool = { energy: 20 };
    const spent = refuelWingFromEnergy(wing, pool, 5);
    expect(spent).toBe(5);
    expect(wing.fuel).toBe(15);
    expect(pool.energy).toBe(15);
  });

  it('food surplus + finished huts attract newcomers up to capacity', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'idle-grow' });
    const colony = createColonyState(tree.outTuftSpawn, 100);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    for (const h of colony.huts.slice(0, 2)) {
      h.queue.length = 0;
      h.done = true;
    }
    for (const h of colony.huts.slice(2)) {
      h.queue.length = 0;
    }
    const tribe = createTribe(tree.outTuftSpawn, 10, 'idle-grow');
    const rng = createRng('idle-grow');
    const before = tribe.length;
    const cap = tribeCapacity(colony);
    expect(cap).toBe(12 + 4); // founding + 2×2 beds
    for (let i = 0; i < 20; i++) {
      tryGrowTribe(tribe, colony, tree.body, tree.xCenter, rng);
    }
    expect(tribe.length).toBeGreaterThan(before);
    expect(tribe.length).toBeLessThanOrEqual(cap);
    expect(colony.stockpile.food).toBeLessThan(100);
  });

  it('recreates a saved newcomer deterministically', () => {
    const a = createTribespersonAt(17, 1, 2, 3);
    const b = createTribespersonAt(17, 9, 9, 9);
    expect(a.name).toBe(b.name);
    expect(a.role).toBe(b.role);
    expect(a.color).toBe(b.color);
  });

  it('enqueueHutUpgrade marks a finished hut for loft work', () => {
    const tree = generateIntegralTree({ ...PHASE1_TREE, seed: 'hut-up' });
    const colony = createColonyState(tree.outTuftSpawn, 10);
    bootstrapColonyPlan(colony, tree.body, tree.xCenter);
    const hut = colony.huts[0]!;
    hut.queue.length = 0;
    hut.done = true;
    expect(enqueueHutUpgrade(hut, tree.body, tree.xCenter)).toBe(true);
    expect(hut.upgrading).toBe(true);
    expect(hut.done).toBe(false);
    expect(hut.queue.length).toBeGreaterThan(0);
  });
});
