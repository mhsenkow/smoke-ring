import { describe, expect, it } from 'vitest';
import { generateIntegralTree, PHASE1_TREE } from '../src/world/treeGen';
import {
  assignSnapMomenta,
  clearTrunkBreak,
  conserveLinearMomenta,
  createTreeSnapRuntime,
  executeTreeSnap,
  floodSplitComponents,
} from '../src/sim/treeSnap';
import { createTreeVitals } from '../src/sim/treeVitals';

describe('tree-snap momenta', () => {
  it('conserves linear momentum for two masses at rest', () => {
    const m1 = 1200;
    const m2 = 800;
    const { vHome, vAway } = conserveLinearMomenta(m1, m2, 3);
    const px = m1 * vHome.x + m2 * vAway.x;
    const py = m1 * vHome.y + m2 * vAway.y;
    expect(Math.abs(px)).toBeLessThan(1e-9);
    expect(Math.abs(py)).toBeLessThan(1e-9);
  });

  it('assignSnapMomenta conserves with side flip', () => {
    for (const homeIsOut of [true, false]) {
      const m = assignSnapMomenta(1000, 700, homeIsOut, 2.5);
      const px = m.massHome * m.vHome.x + m.massAway * m.vAway.x;
      const py = m.massHome * m.vHome.y + m.massAway * m.vAway.y;
      expect(Math.abs(px)).toBeLessThan(1e-9);
      expect(Math.abs(py)).toBeLessThan(1e-9);
    }
  });
});

describe('tree-snap split', () => {
  it('clears a midtrunk break and flood-splits into two components', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 80,
      tuftRx: 12,
      tuftRy: 14,
      tuftRz: 10,
      tuftBend: 12,
      seed: 'snap-split',
    });
    const before = tree.body.solidCount();
    const cleared = clearTrunkBreak(tree.body, tree.xCenter, 2, 14);
    expect(cleared).toBeGreaterThan(10);
    const { outCells, inCells } = floodSplitComponents(
      tree.body,
      tree.outTuftSpawn,
      tree.inTuftSpawn,
    );
    expect(outCells.length).toBeGreaterThan(50);
    expect(inCells.length).toBeGreaterThan(50);
    expect(outCells.length + inCells.length).toBe(tree.body.solidCount());
    expect(outCells.length + inCells.length).toBeLessThan(before);
  });

  it('executeTreeSnap rebuilds home and emits a drifting half', () => {
    const tree = generateIntegralTree({
      ...PHASE1_TREE,
      trunkLength: 80,
      tuftRx: 12,
      tuftRy: 14,
      tuftRz: 10,
      tuftBend: 12,
      seed: 'snap-exec',
    });
    const vitals = createTreeVitals();
    vitals.integrity = 10;
    const snap = createTreeSnapRuntime();
    const before = tree.body.solidCount();
    const result = executeTreeSnap({
      body: tree.body,
      vitals,
      xCenter: tree.xCenter,
      outSeed: tree.outTuftSpawn,
      inSeed: tree.inTuftSpawn,
      playerX: tree.outTuftSpawn.x,
      snapRuntime: snap,
    });
    expect(result.ok).toBe(true);
    expect(snap.snapped).toBe(true);
    expect(snap.homeSide).toBe('out');
    expect(snap.departing).not.toBeNull();
    expect(tree.body.solidCount()).toBe(result.homeCells);
    expect(snap.departing!.mass).toBe(result.awayCells);
    expect(result.homeCells + result.awayCells).toBeLessThan(before);
    expect(vitals.snapped).toBe(true);
    expect(vitals.crisis).toMatch(/SNAPPED/);

    const m = result.momenta!;
    const px = m.massHome * m.vHome.x + m.massAway * m.vAway.x;
    expect(Math.abs(px)).toBeLessThan(1e-6);
  });
});
