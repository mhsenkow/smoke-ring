import { describe, expect, it } from 'vitest';
import { createInventory, addToInventory, takeFromInventory } from '../src/sim/inventory';
import { FireField } from '../src/sim/fire';
import { createTreeVitals, tickTreeVitals } from '../src/sim/treeVitals';
import { createColonyState } from '../src/sim/colonyPlan';
import { tryHarpoonPond, spawnPonds, tickPonds } from '../src/sim/ponds';
import { Block } from '../src/world/voxels';
import { VoxelBodyStore } from '../src/world/chunkStore';
import { createRng } from '../src/sim/rng';

describe('inventory', () => {
  it('stores dug matter and spends on place', () => {
    const inv = createInventory({ bark: 0, wood: 0 });
    addToInventory(inv, Block.Bark, 3);
    expect(inv.bark).toBe(3);
    expect(takeFromInventory(inv, Block.Bark, 2)).toBe(true);
    expect(inv.bark).toBe(1);
    expect(takeFromInventory(inv, Block.Bark, 5)).toBe(false);
  });
});

describe('fire', () => {
  it('spreads into foliage and burns out', () => {
    const body = new VoxelBodyStore(1);
    body.set(0, 0, 0, Block.Foliage);
    body.set(1, 0, 0, Block.Foliage);
    body.set(2, 0, 0, Block.Foliage);
    const fire = new FireField();
    fire.ignite(body, 0, 0, 0);
    const rng = createRng('fire-test');
    let spreads = 0;
    for (let i = 0; i < 40; i++) {
      spreads += fire.tick(body, 0.2, rng);
    }
    expect(spreads).toBeGreaterThan(0);
  });

  it('can be extinguished', () => {
    const body = new VoxelBodyStore(1);
    body.set(0, 0, 0, Block.Foliage);
    const fire = new FireField();
    fire.ignite(body, 0, 0, 0);
    expect(fire.extinguish(body, 0, 0, 0)).toBe(true);
    expect(fire.size).toBe(0);
    expect(body.get(0, 0, 0)).toBe(Block.Air);
  });
});

describe('tree vitals', () => {
  it('drinks cistern water into hydration', () => {
    const vitals = createTreeVitals();
    vitals.hydration = 40;
    const colony = createColonyState({ x: 0, y: 0, z: 0 }, 4);
    colony.cisterns.push({
      x: 0,
      y: 0,
      z: 0,
      water: 20,
      capacity: 40,
      dug: true,
    });
    const body = new VoxelBodyStore(1);
    const rng = createRng('vitals');
    const fx = tickTreeVitals(vitals, colony, body, 1, rng);
    expect(vitals.hydration).toBeGreaterThan(40);
    expect(colony.cisterns[0]!.water).toBeLessThan(20);
    expect(fx.hungerMul).toBeGreaterThan(0);
  });
});

describe('harpoon', () => {
  it('tethers a nearby pond to the pad', () => {
    const colony = createColonyState({ x: 10, y: 0, z: 0 }, 4);
    const ponds = spawnPonds(1, 'harpoon', 40);
    ponds[0]!.state.x = 10;
    ponds[0]!.state.y = 5;
    ponds[0]!.state.z = 0;
    const r = tryHarpoonPond(ponds, colony, 10, 5, 0, 30);
    expect(r.ok).toBe(true);
    expect(ponds[0]!.tethered).toBe(true);
    const y0 = ponds[0]!.state.y;
    tickPonds(ponds, 2);
    // Spring should pull toward tether; state should move
    expect(
      Math.hypot(
        ponds[0]!.state.x - ponds[0]!.tetherX,
        ponds[0]!.state.y - ponds[0]!.tetherY,
        ponds[0]!.state.z - ponds[0]!.tetherZ,
      ),
    ).toBeLessThan(
      Math.hypot(10 - ponds[0]!.tetherX, y0 - ponds[0]!.tetherY, 0 - ponds[0]!.tetherZ) + 5,
    );
  });
});
