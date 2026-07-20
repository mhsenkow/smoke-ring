/**
 * The rhyme test — design §4.2 / technical §2.
 *
 * Thrust East → object rises Out and falls behind (drifts West).
 * "East takes you Out, Out takes you West, ..."
 */

import { describe, expect, it } from 'vitest';
import {
  applyImpulse,
  createState,
  DEFAULT_N,
  propagate,
  tidalGravity,
} from '../src/sim/cw';

describe('CW closed-form propagator', () => {
  it('leaves a resting particle at the origin at rest', () => {
    const s0 = createState();
    const s1 = propagate(s0, 10, DEFAULT_N);
    expect(s1.x).toBeCloseTo(0, 10);
    expect(s1.y).toBeCloseTo(0, 10);
    expect(s1.z).toBeCloseTo(0, 10);
    expect(s1.vx).toBeCloseTo(0, 10);
    expect(s1.vy).toBeCloseTo(0, 10);
    expect(s1.vz).toBeCloseTo(0, 10);
  });

  it('is stable for large dt (time-warp friendly)', () => {
    const s0 = createState({ x: 3, vy: 0.5 });
    const total = 50;
    const sub = 0.05;
    const steps = Math.round(total / sub);

    const big = propagate(s0, total, DEFAULT_N);
    let small = createState({ x: 3, vy: 0.5 });
    for (let i = 0; i < steps; i++) {
      small = propagate(small, sub, DEFAULT_N);
    }
    // Closed-form is exact per step; many compositions accumulate FP noise.
    expect(big.x).toBeCloseTo(small.x, 1);
    expect(big.y).toBeCloseTo(small.y, 1);
    expect(big.vx).toBeCloseTo(small.vx, 1);
    expect(big.vy).toBeCloseTo(small.vy, 1);
  });
});

describe('the drift rhyme', () => {
  it('East impulse → rises Out immediately', () => {
    const n = DEFAULT_N;
    const subject = applyImpulse(createState(), 0, 2.0, 0);
    // Short window: x grows from the (2/n)(1-cos) · vy term
    const after = propagate(subject, 5, n);
    expect(after.x).toBeGreaterThan(0.5);
  });

  it('East impulse → eventually falls behind (drifts West of reference)', () => {
    const n = DEFAULT_N;
    // Secular along-track term is -3t·vy; after one orbital period the
    // mean-motion lag dominates ("falls behind" / West of the reference).
    const period = (2 * Math.PI) / n;
    const reference = createState();
    const subject = applyImpulse(createState(), 0, 2.0, 0);

    // Mid-period: still Out while already lagging West
    const mid = propagate(subject, 0.75 * period, n);
    expect(mid.x).toBeGreaterThan(1);
    expect(mid.y).toBeLessThan(-1);

    const refAfter = propagate(reference, period, n);
    const subAfter = propagate(subject, period, n);
    // Full period: epicyclic x returns near 0, secular y is strongly West
    expect(subAfter.y).toBeLessThan(refAfter.y - 10);
    expect(refAfter.x).toBeCloseTo(0, 10);
    expect(refAfter.y).toBeCloseTo(0, 10);
  });

  it('Out displacement without velocity → drifts West (Out takes you West)', () => {
    // A particle placed Out (+x) with zero relative velocity drifts West (-y)
    // over an orbital period fraction — classic CW epicyclic motion.
    const n = DEFAULT_N;
    const s0 = createState({ x: 10, y: 0, z: 0 });
    const after = propagate(s0, Math.PI / n, n); // half period
    expect(after.y).toBeLessThan(-1);
  });
});

describe('tidal gravity', () => {
  it('points away from tree center: Out-tuft positive, In-tuft negative', () => {
    const n = DEFAULT_N;
    const center = 0;
    const outTuft = tidalGravity(50, center, n);
    const inTuft = tidalGravity(-50, center, n);
    const mid = tidalGravity(0, center, n);

    expect(outTuft).toBeGreaterThan(0); // "down" = further Out
    expect(inTuft).toBeLessThan(0); // "down" = further In (toward Voy)
    expect(mid).toBeCloseTo(0, 10);
    expect(outTuft).toBeCloseTo(-inTuft, 10);
  });
});
