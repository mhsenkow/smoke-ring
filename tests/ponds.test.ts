import { describe, expect, it } from 'vitest';
import { sampleField, feelSurfaceG } from '../src/sim/fieldGravity';
import {
  dripPondsIntoCisterns,
  pondWaterLeft,
  spawnPonds,
  tickPonds,
  tryCapturePond,
} from '../src/sim/ponds';
import { createColonyState } from '../src/sim/colonyPlan';
import { Block, isCollisionSolid } from '../src/world/voxels';
import { generateWaterBlob } from '../src/world/waterGen';
import { spawnSkyTrees } from '../src/world/skyTrees';

describe('field gravity', () => {
  it('pulls toward the bole when off-spine', () => {
    const f = sampleField(40, 30, 0, 0);
    expect(f.pullY).toBeLessThan(0);
    expect(f.surfaceWeight).toBeGreaterThan(0);
    expect(feelSurfaceG(f)).toBeLessThan(14);
  });

  it('is weaker at midtrunk than at the tuft', () => {
    const tip = feelSurfaceG(sampleField(80, 0, 0, 0));
    const mid = feelSurfaceG(sampleField(0, 0, 0, 0));
    expect(tip).toBeGreaterThan(mid);
  });
});

describe('water voxels', () => {
  it('is craft matter but not collision-solid', () => {
    expect(isCollisionSolid(Block.Water)).toBe(false);
    expect(isCollisionSolid(Block.Bark)).toBe(true);
  });

  it('builds a diggable water blob', () => {
    const body = generateWaterBlob(4, 9, 1);
    expect(body.countBlock(Block.Water)).toBeGreaterThan(20);
  });
});

describe('ponds', () => {
  it('spawns voxel ponds and advances CW state', () => {
    const ponds = spawnPonds(3, 'pond-test', 100);
    expect(ponds).toHaveLength(3);
    expect(pondWaterLeft(ponds[0]!)).toBeGreaterThan(0);
    const y0 = ponds[0]!.state.y;
    tickPonds(ponds, 2);
    expect(ponds[0]!.state.y).not.toBe(y0);
  });

  it('scoops water voxels into cisterns when in reach', () => {
    const colony = createColonyState({ x: 0, y: 0, z: 0 }, 4);
    colony.cisterns.push({
      x: 0,
      y: 0,
      z: 0,
      water: 0,
      capacity: 100,
      dug: true,
    });
    const ponds = spawnPonds(1, 'scoop', 40);
    const p = ponds[0]!;
    p.state.x = 0;
    p.state.y = 0;
    p.state.z = 0;
    const before = pondWaterLeft(p);
    const r = tryCapturePond(ponds, colony, 0, 0, 0, 20);
    expect(r.liters).toBeGreaterThan(0);
    expect(colony.waterTotal).toBe(r.liters);
    expect(pondWaterLeft(p)).toBe(before - r.liters);
  });

  it('auto-drips when overlapping a cistern', () => {
    const colony = createColonyState({ x: 0, y: 0, z: 0 }, 4);
    colony.cisterns.push({
      x: 0,
      y: 0,
      z: 0,
      water: 0,
      capacity: 50,
      dug: true,
    });
    const ponds = spawnPonds(1, 'drip', 40);
    ponds[0]!.state = { x: 1, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    const got = dripPondsIntoCisterns(ponds, colony, 1);
    expect(got).toBeGreaterThan(0);
  });
});

describe('sky trees', () => {
  it('spawns fully voxelated integral trees', () => {
    const trees = spawnSkyTrees('sky-test');
    expect(trees).toHaveLength(2);
    expect(trees[0]!.tree.body.solidCount()).toBeGreaterThan(100);
    expect(trees[1]!.tree.body.solidCount()).toBeGreaterThan(50);
  });
});
