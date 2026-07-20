/**
 * Clohessy–Wiltshire / Hill's equations — closed-form state transition.
 *
 * Local frame (design §4.2):
 *   x = radially Out (away from Voy)
 *   y = East (direction of orbital motion)
 *   z = axial (north/south along Voy's spin axis)
 *
 * Free drift: state(t+dt) = Φ(dt) · state(t)
 * Thrust/drag: integrate numerically, then resume closed-form.
 */

export const DEFAULT_N = 0.02; // rad/s game-scale

export interface CwState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface CwForces {
  thrustX?: number;
  thrustY?: number;
  thrustZ?: number;
  /** Exponential velocity decay rate (1/s). 0 = none. */
  drag?: number;
}

export function createState(
  partial: Partial<CwState> = {},
): CwState {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    ...partial,
  };
}

export function cloneState(s: CwState): CwState {
  return { x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz };
}

/**
 * Analytic CW state transition for free drift over interval dt.
 * Unconditionally stable; exact for any dt (including time-warp).
 */
export function propagate(state: CwState, dt: number, n: number = DEFAULT_N): CwState {
  if (dt === 0) return cloneState(state);

  const { x: x0, y: y0, z: z0, vx: vx0, vy: vy0, vz: vz0 } = state;
  const nt = n * dt;
  const c = Math.cos(nt);
  const s = Math.sin(nt);
  const invN = 1 / n;

  // In-plane (radial Out / East)
  const x =
    (4 - 3 * c) * x0 +
    (s * invN) * vx0 +
    (2 * invN) * (1 - c) * vy0;

  const y =
    6 * (s - nt) * x0 +
    y0 -
    (2 * invN) * (1 - c) * vx0 +
    ((4 * s) * invN - 3 * dt) * vy0;

  const vx = 3 * n * s * x0 + c * vx0 + 2 * s * vy0;

  const vy =
    6 * n * (c - 1) * x0 -
    2 * s * vx0 +
    (4 * c - 3) * vy0;

  // Out-of-plane (axial) — simple harmonic
  const z = z0 * c + vz0 * invN * s;
  const vz = -n * z0 * s + vz0 * c;

  return { x, y, z, vx, vy, vz };
}

/**
 * Semi-implicit Euler step while thrust/drag are active.
 * Substep for stability when forces are large relative to n.
 */
export function integrateForced(
  state: CwState,
  dt: number,
  forces: CwForces,
  n: number = DEFAULT_N,
  substeps = 4,
): CwState {
  const h = dt / substeps;
  let { x, y, z, vx, vy, vz } = state;
  const tx = forces.thrustX ?? 0;
  const ty = forces.thrustY ?? 0;
  const tz = forces.thrustZ ?? 0;
  const drag = forces.drag ?? 0;
  const n2 = n * n;

  for (let i = 0; i < substeps; i++) {
    // CW accelerations + thrust
    let ax = 3 * n2 * x + 2 * n * vy + tx;
    let ay = -2 * n * vx + ty;
    let az = -n2 * z + tz;

    // Linear drag on velocity (applied as accel)
    if (drag > 0) {
      ax -= drag * vx;
      ay -= drag * vy;
      az -= drag * vz;
    }

    vx += ax * h;
    vy += ay * h;
    vz += az * h;
    x += vx * h;
    y += vy * h;
    z += vz * h;
  }

  return { x, y, z, vx, vy, vz };
}

/**
 * Advance one sim step: forced integration if any force is nonzero, else closed-form.
 */
export function step(
  state: CwState,
  dt: number,
  forces: CwForces = {},
  n: number = DEFAULT_N,
): CwState {
  const hasForce =
    (forces.thrustX ?? 0) !== 0 ||
    (forces.thrustY ?? 0) !== 0 ||
    (forces.thrustZ ?? 0) !== 0 ||
    (forces.drag ?? 0) !== 0;

  if (hasForce) {
    return integrateForced(state, dt, forces, n);
  }
  return propagate(state, dt, n);
}

/** Apply an instantaneous Δv impulse (e.g. thruster poke). */
export function applyImpulse(
  state: CwState,
  dvx: number,
  dvy: number,
  dvz: number,
): CwState {
  return {
    ...state,
    vx: state.vx + dvx,
    vy: state.vy + dvy,
    vz: state.vz + dvz,
  };
}

/**
 * Apparent tidal gravity on a tidally-locked tree aligned along x.
 * g(x) = 3·n²·(x − xCenter), pointing away from the tree's CoM.
 */
export function tidalGravity(
  x: number,
  xCenter: number,
  n: number = DEFAULT_N,
): number {
  return 3 * n * n * (x - xCenter);
}
