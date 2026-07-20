/**
 * Wing pod — first expedition vehicle.
 * Mount leaves tree cling; CW free-flight with thrust + fuel; land near canopy.
 */

import {
  applyImpulse,
  createState,
  step,
  type CwState,
  DEFAULT_N,
} from './cw';
import { sampleBurnCoast, type TrajectorySample } from './ballistics';

export interface WingPod {
  state: CwState;
  fuel: number;
  maxFuel: number;
  mounted: boolean;
  /** Docked berth on the home tree (body-local). */
  dockX: number;
  dockY: number;
  dockZ: number;
}

export function createWingPod(dock: {
  x: number;
  y: number;
  z: number;
}): WingPod {
  return {
    state: createState({
      x: dock.x,
      y: dock.y,
      z: dock.z,
    }),
    fuel: 40,
    maxFuel: 40,
    mounted: false,
    dockX: dock.x,
    dockY: dock.y,
    dockZ: dock.z,
  };
}

export function mountWingPod(pod: WingPod, px: number, py: number, pz: number): boolean {
  if (pod.mounted) return false;
  const d = Math.hypot(pod.dockX - px, pod.dockY - py, pod.dockZ - pz);
  if (d > 8) return false;
  pod.mounted = true;
  pod.state = createState({
    x: px,
    y: py,
    z: pz,
    vx: 0,
    vy: 0,
    vz: 0,
  });
  return true;
}

export function dismountWingPod(
  pod: WingPod,
  nearTree: boolean,
): { x: number; y: number; z: number } | null {
  if (!pod.mounted) return null;
  if (!nearTree) return null;
  pod.mounted = false;
  pod.dockX = pod.state.x;
  pod.dockY = pod.state.y;
  pod.dockZ = pod.state.z;
  return { x: pod.state.x, y: pod.state.y, z: pod.state.z };
}

export interface WingInput {
  /** Thrust in body/tactical axes: Out / East / Axial. */
  thrustX: number;
  thrustY: number;
  thrustZ: number;
}

const THRUST = 4.5;
const FUEL_PER_THRUST = 0.55;

export function tickWingPod(
  pod: WingPod,
  input: WingInput,
  dt: number,
  n = DEFAULT_N,
): void {
  if (!pod.mounted) return;

  let tx = input.thrustX * THRUST;
  let ty = input.thrustY * THRUST;
  let tz = input.thrustZ * THRUST;
  const mag = Math.hypot(tx, ty, tz);
  if (mag > 1e-6 && pod.fuel > 0) {
    const burn = Math.min(pod.fuel, FUEL_PER_THRUST * dt * (mag / THRUST));
    const scale = burn / (FUEL_PER_THRUST * dt + 1e-9);
    tx *= Math.min(1, scale);
    ty *= Math.min(1, scale);
    tz *= Math.min(1, scale);
    pod.fuel = Math.max(0, pod.fuel - burn);
    pod.state = step(pod.state, dt, { thrustX: tx, thrustY: ty, thrustZ: tz, drag: 0.02 }, n);
  } else {
    pod.state = step(pod.state, dt, { drag: 0.02 }, n);
  }
}

/** Preview coast if current thrust were released as an impulse (UI line). */
export function previewWingCoast(
  pod: WingPod,
  input: WingInput,
  horizon = 25,
): TrajectorySample[] {
  if (!pod.mounted) return [];
  const impulseScale = 2.2;
  return sampleBurnCoast(
    pod.state,
    input.thrustX * impulseScale,
    input.thrustY * impulseScale,
    input.thrustZ * impulseScale,
    horizon,
    40,
  );
}

export function refuelWingPod(pod: WingPod, amount: number): void {
  pod.fuel = Math.min(pod.maxFuel, pod.fuel + amount);
}

/**
 * Siphon colony energy into wing fuel at the dock.
 * Returns energy spent. No free refill — sky motes power expeditions.
 */
export function refuelWingFromEnergy(
  pod: WingPod,
  energyPool: { energy: number },
  maxSpend: number,
): number {
  if (pod.fuel >= pod.maxFuel || energyPool.energy <= 0 || maxSpend <= 0) {
    return 0;
  }
  const room = pod.maxFuel - pod.fuel;
  const spend = Math.min(room, energyPool.energy, maxSpend);
  energyPool.energy -= spend;
  pod.fuel += spend;
  return spend;
}

/** Kick for hunting. */
export function pokeWingPod(pod: WingPod, dvx: number, dvy: number, dvz: number): void {
  if (!pod.mounted) return;
  pod.state = applyImpulse(pod.state, dvx, dvy, dvz);
}
