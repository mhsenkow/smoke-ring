/**
 * CW ballistic planner — shared by wing-pod preview UI and future NPC intercepts.
 * Coasting uses closed-form propagate; impulses are instantaneous Δv.
 */

import {
  applyImpulse,
  cloneState,
  DEFAULT_N,
  propagate,
  type CwState,
} from './cw';

export interface TrajectorySample {
  t: number;
  x: number;
  y: number;
  z: number;
}

/** Sample a free-coast arc from state for duration `horizon` seconds. */
export function sampleTrajectory(
  state: CwState,
  horizon: number,
  steps = 48,
  n = DEFAULT_N,
): TrajectorySample[] {
  const out: TrajectorySample[] = [];
  const dt = horizon / Math.max(1, steps);
  let s = cloneState(state);
  out.push({ t: 0, x: s.x, y: s.y, z: s.z });
  for (let i = 1; i <= steps; i++) {
    s = propagate(s, dt, n);
    out.push({ t: i * dt, x: s.x, y: s.y, z: s.z });
  }
  return out;
}

/**
 * Sample after an immediate impulse (preview of a burn then coast).
 */
export function sampleBurnCoast(
  state: CwState,
  dvx: number,
  dvy: number,
  dvz: number,
  horizon: number,
  steps = 48,
  n = DEFAULT_N,
): TrajectorySample[] {
  return sampleTrajectory(applyImpulse(state, dvx, dvy, dvz), horizon, steps, n);
}

/**
 * CW in-plane state transition blocks (for Lambert-style solve).
 * r(T) = A·r0 + B·v0  (ignoring z which is independent SHO)
 */
function cwMatrices(
  T: number,
  n: number,
): { Ax: number; Ayx: number; Bx: number; By: number; Axy: number; Byx: number } {
  const nt = n * T;
  const c = Math.cos(nt);
  const s = Math.sin(nt);
  const invN = 1 / n;
  // x' = (4-3c) x0 + (s/n) vx0 + (2/n)(1-c) vy0
  // y' = 6(s-nt) x0 + y0 - (2/n)(1-c) vx0 + ((4s/n)-3T) vy0
  return {
    Ax: 4 - 3 * c,
    Axy: 0, // x doesn't depend on y0
    Ayx: 6 * (s - nt),
    Bx: s * invN,
    By: (4 * s) * invN - 3 * T,
    Byx: -(2 * invN) * (1 - c),
  };
}

/**
 * Solve coast velocity at t=0 so free flight reaches (tx,ty,tz) at time T.
 * Returns null if T too small or matrix ill-conditioned.
 */
export function solveCoastVelocity(
  from: CwState,
  tx: number,
  ty: number,
  tz: number,
  T: number,
  n = DEFAULT_N,
): { vx: number; vy: number; vz: number } | null {
  if (T < 0.05) return null;
  const { Ax, Ayx, Bx, By, Byx } = cwMatrices(T, n);
  // Want:
  //   Ax*x0 + Bx*vx + (2/n)(1-c)*vy = tx
  //   Ayx*x0 + y0 + Byx*vx + By*vy = ty
  const nt = n * T;
  const c = Math.cos(nt);
  const invN = 1 / n;
  const Bxy = (2 * invN) * (1 - c);

  const rx = tx - Ax * from.x;
  const ry = ty - Ayx * from.x - from.y;

  // [ Bx  Bxy ] [vx] = [rx]
  // [ Byx By  ] [vy]   [ry]
  const det = Bx * By - Bxy * Byx;
  if (Math.abs(det) < 1e-8) return null;

  const vx = (rx * By - Bxy * ry) / det;
  const vy = (Bx * ry - rx * Byx) / det;

  // z: z(T) = z0 cos + (vz0/n) sin  →  vz0 = n (tz - z0 c) / s
  const s = Math.sin(nt);
  let vz = from.vz;
  if (Math.abs(s) > 1e-6) {
    vz = (n * (tz - from.z * c)) / s;
  }

  return { vx, vy, vz };
}

/** Impulse that changes current velocity to the coast solution. */
export function impulseToReach(
  from: CwState,
  tx: number,
  ty: number,
  tz: number,
  T: number,
  n = DEFAULT_N,
): { dvx: number; dvy: number; dvz: number } | null {
  const v = solveCoastVelocity(from, tx, ty, tz, T, n);
  if (!v) return null;
  return {
    dvx: v.vx - from.vx,
    dvy: v.vy - from.vy,
    dvz: v.vz - from.vz,
  };
}

/** Closest approach distance along a coast arc to a target point. */
export function closestApproach(
  state: CwState,
  tx: number,
  ty: number,
  tz: number,
  horizon: number,
  steps = 40,
  n = DEFAULT_N,
): { t: number; dist: number } {
  const samples = sampleTrajectory(state, horizon, steps, n);
  let best = { t: 0, dist: Infinity };
  for (const s of samples) {
    const d = Math.hypot(s.x - tx, s.y - ty, s.z - tz);
    if (d < best.dist) best = { t: s.t, dist: d };
  }
  return best;
}
