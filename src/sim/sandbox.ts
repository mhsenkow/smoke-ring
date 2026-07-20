/**
 * Phase 0 sandbox world: free-floating CW bodies (colored cubes).
 */

import {
  applyImpulse,
  cloneState,
  createState,
  step,
  type CwForces,
  type CwState,
  DEFAULT_N,
} from '../sim/cw';

export interface SandboxBody {
  id: number;
  label: string;
  color: number;
  state: CwState;
  /** Visual size. */
  size: number;
  /** If true, player thrust applies here. */
  controllable: boolean;
}

export interface SandboxSnapshot {
  bodies: SandboxBody[];
  n: number;
  selectedId: number;
}

let nextBodyId = 1;

export function createSandbox(): SandboxSnapshot {
  nextBodyId = 1;
  const player = makeBody('Player', 0xe8a060, true, createState({ x: 0, y: 0, z: 0 }));
  // Reference particle at origin with zero velocity — shows relative drift
  const reference = makeBody('Reference', 0x88aacc, false, createState());
  // Companion with a small Eastward velocity already — will rise Out
  const companion = makeBody(
    'Drift demo',
    0x70c090,
    false,
    createState({ x: 5, y: -10, z: 2, vy: 0.8 }),
  );
  // Axial bobber
  const bobber = makeBody(
    'Axial',
    0xc070b0,
    false,
    createState({ x: -8, y: 15, z: 12, vz: 0 }),
  );

  return {
    bodies: [player, reference, companion, bobber],
    n: DEFAULT_N,
    selectedId: player.id,
  };
}

function makeBody(
  label: string,
  color: number,
  controllable: boolean,
  state: CwState,
): SandboxBody {
  return {
    id: nextBodyId++,
    label,
    color,
    state,
    size: controllable ? 2.2 : 1.4,
    controllable,
  };
}

export function tickSandbox(
  sandbox: SandboxSnapshot,
  dt: number,
  thrust: { x: number; y: number; z: number },
  drag = 0.02,
): void {
  for (const body of sandbox.bodies) {
    const forces: CwForces = { drag };
    if (body.controllable && body.id === sandbox.selectedId) {
      forces.thrustX = thrust.x;
      forces.thrustY = thrust.y;
      forces.thrustZ = thrust.z;
      // While thrusting, skip drag so the poke is readable
      if (thrust.x !== 0 || thrust.y !== 0 || thrust.z !== 0) {
        forces.drag = 0;
      }
    }
    body.state = step(body.state, dt, forces, sandbox.n);
  }
}

export function impulseSelected(
  sandbox: SandboxSnapshot,
  dvx: number,
  dvy: number,
  dvz: number,
): void {
  const body = sandbox.bodies.find((b) => b.id === sandbox.selectedId);
  if (!body) return;
  body.state = applyImpulse(body.state, dvx, dvy, dvz);
}

export function resetSelected(sandbox: SandboxSnapshot): void {
  const body = sandbox.bodies.find((b) => b.id === sandbox.selectedId);
  if (!body) return;
  body.state = createState();
}

export function getSelected(sandbox: SandboxSnapshot): SandboxBody | undefined {
  return sandbox.bodies.find((b) => b.id === sandbox.selectedId);
}

export function snapshotStates(sandbox: SandboxSnapshot): CwState[] {
  return sandbox.bodies.map((b) => cloneState(b.state));
}
