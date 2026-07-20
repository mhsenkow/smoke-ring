import { describe, expect, it } from 'vitest';
import { createRng } from '../src/sim/rng';
import {
  createStrategicRing,
  tickStrategicRing,
  SECTOR_COUNT,
} from '../src/sim/strategicRing';

describe('strategic ring', () => {
  it('seeds 360 sectors and player claim', () => {
    const ring = createStrategicRing('ring-test', 10);
    expect(ring.sectors.length).toBe(SECTOR_COUNT);
    expect(ring.playerSector).toBe(10);
    expect(ring.sectors[10]!.factionId).toBe(0);
    expect(ring.factions.some((f) => f.kind === 'tribe')).toBe(true);
  });

  it('advances a strategic day and mutates claims', () => {
    const ring = createStrategicRing('ring-day', 0);
    ring.secondsPerDay = 1;
    const rng = createRng('ring-day-sim');
    let days = 0;
    for (let t = 0; t < 40; t++) {
      if (tickStrategicRing(ring, 1, rng)) days++;
    }
    expect(days).toBeGreaterThan(5);
    expect(ring.day).toBe(days);
  });
});
