/**
 * Tree-snap — Phase 4 dramatic event.
 *
 * When trunk integrity collapses: clear a midtrunk break, flood-split into two
 * voxel bodies, assign linear+angular momenta that conserve the pre-snap total
 * (tree at rest → m1·v1 + m2·v2 = 0), hand the departing half to CW drift, and
 * leave the player's half playable with a damping tumble.
 */

import { VoxelBodyStore } from '../world/chunkStore';
import { Block, identityTransform, type BlockId } from '../world/voxels';
import { createState, step, type CwState } from './cw';
import type { TreeVitals } from './treeVitals';

export interface SnappedHalf {
  id: number;
  body: VoxelBodyStore;
  state: CwState;
  /** Angular velocity (rad/s) in body axes — drives visual tumble. */
  omegaX: number;
  omegaY: number;
  omegaZ: number;
  spinPitch: number;
  spinYaw: number;
  spinRoll: number;
  side: 'out' | 'in';
  mass: number;
  alive: boolean;
}

export interface TreeSnapRuntime {
  snapped: boolean;
  homeSide: 'out' | 'in';
  departing: SnappedHalf | null;
  /** Home-half tumble rate (damps toward 0). */
  homeOmega: number;
  homeSpin: number;
  eventAge: number;
}

export interface SnapMomenta {
  vHome: { x: number; y: number; z: number };
  vAway: { x: number; y: number; z: number };
  wHome: number;
  wAway: { x: number; y: number; z: number };
  massHome: number;
  massAway: number;
}

export function createTreeSnapRuntime(): TreeSnapRuntime {
  return {
    snapped: false,
    homeSide: 'out',
    departing: null,
    homeOmega: 0,
    homeSpin: 0,
    eventAge: 0,
  };
}

/** Impulse magnitudes that conserve linear momentum for two masses at rest. */
export function conserveLinearMomenta(
  massHome: number,
  massAway: number,
  separationSpeed = 2.4,
): { vHome: { x: number; y: number; z: number }; vAway: { x: number; y: number; z: number } } {
  const m1 = Math.max(1, massHome);
  const m2 = Math.max(1, massAway);
  // Equal-and-opposite along Out (x); slight East (y) for CW drama
  const vAwayX = separationSpeed;
  const vHomeX = (-m2 / m1) * vAwayX;
  const vAwayY = separationSpeed * 0.35;
  const vHomeY = (-m2 / m1) * vAwayY;
  return {
    vHome: { x: vHomeX, y: vHomeY, z: 0 },
    vAway: { x: vAwayX, y: vAwayY, z: 0 },
  };
}

export function assignSnapMomenta(
  massHome: number,
  massAway: number,
  homeIsOut: boolean,
  separationSpeed = 2.4,
): SnapMomenta {
  const lin = conserveLinearMomenta(massHome, massAway, separationSpeed);
  // If home is the in-tuft, flip so the departing (out) half flies Out
  const sign = homeIsOut ? 1 : -1;
  return {
    vHome: {
      x: lin.vHome.x * sign,
      y: lin.vHome.y * sign,
      z: 0,
    },
    vAway: {
      x: lin.vAway.x * sign,
      y: lin.vAway.y * sign,
      z: 0,
    },
    wHome: 0.55 * sign,
    wAway: { x: 0.35, y: 0.9 * sign, z: 0.2 },
    massHome,
    massAway,
  };
}

/** Clear a midtrunk wood/bark band so the ∫ becomes two pieces. */
export function clearTrunkBreak(
  body: VoxelBodyStore,
  snapX: number,
  halfWidth = 2,
  maxRadial = 14,
): number {
  const x0 = Math.floor(snapX - halfWidth);
  const x1 = Math.ceil(snapX + halfWidth);
  const victims: Array<{ x: number; y: number; z: number }> = [];
  body.forEachFilled((x, y, z, block) => {
    if (x < x0 || x > x1) return;
    if (Math.hypot(y, z) > maxRadial) return;
    if (
      block === Block.Wood ||
      block === Block.Bark ||
      block === Block.Foliage
    ) {
      victims.push({ x, y, z });
    }
  });
  for (const v of victims) body.set(v.x, v.y, v.z, Block.Air);
  return victims.length;
}

type Cell = { x: number; y: number; z: number; block: BlockId };

/**
 * Flood-fill from out and in seeds after the break. Orphans join nearest seed by x.
 */
export function floodSplitComponents(
  body: VoxelBodyStore,
  seedOut: { x: number; y: number; z: number },
  seedIn: { x: number; y: number; z: number },
): { outCells: Cell[]; inCells: Cell[] } {
  const filled = new Map<string, BlockId>();
  body.forEachFilled((x, y, z, block) => {
    filled.set(`${x},${y},${z}`, block);
  });

  const flood = (seed: { x: number; y: number; z: number }): Set<string> => {
    const seen = new Set<string>();
    const startKey = nearestFilledKey(filled, seed.x, seed.y, seed.z);
    if (!startKey) return seen;
    const q: string[] = [startKey];
    seen.add(startKey);
    while (q.length) {
      const k = q.pop()!;
      const [x, y, z] = k.split(',').map(Number) as [number, number, number];
      for (const [dx, dy, dz] of NEIGHBORS) {
        const nk = `${x + dx},${y + dy},${z + dz}`;
        if (!filled.has(nk) || seen.has(nk)) continue;
        seen.add(nk);
        q.push(nk);
      }
    }
    return seen;
  };

  const outSet = flood(seedOut);
  const inSet = flood(seedIn);
  // Resolve overlaps (shouldn't happen after break) — prefer out
  for (const k of outSet) inSet.delete(k);

  const outCells: Cell[] = [];
  const inCells: Cell[] = [];
  for (const [k, block] of filled) {
    const [x, y, z] = k.split(',').map(Number) as [number, number, number];
    if (outSet.has(k)) {
      outCells.push({ x, y, z, block });
    } else if (inSet.has(k)) {
      inCells.push({ x, y, z, block });
    } else {
      // Orphan: nearer tip by x
      if (Math.abs(x - seedOut.x) <= Math.abs(x - seedIn.x)) {
        outCells.push({ x, y, z, block });
      } else {
        inCells.push({ x, y, z, block });
      }
    }
  }
  return { outCells, inCells };
}

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function nearestFilledKey(
  filled: Map<string, BlockId>,
  x: number,
  y: number,
  z: number,
): string | null {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let best: string | null = null;
  let bestD = Infinity;
  for (let dx = -6; dx <= 6; dx++) {
    for (let dy = -6; dy <= 6; dy++) {
      for (let dz = -6; dz <= 6; dz++) {
        const k = `${ix + dx},${iy + dy},${iz + dz}`;
        if (!filled.has(k)) continue;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
    }
  }
  return best;
}

export function buildBodyFromCells(
  cells: Cell[],
  id: number,
): VoxelBodyStore {
  const body = new VoxelBodyStore(id, identityTransform());
  for (const c of cells) body.set(c.x, c.y, c.z, c.block);
  return body;
}

export function bodyMass(body: VoxelBodyStore): number {
  return Math.max(1, body.solidCount());
}

export function bodyCom(body: VoxelBodyStore): { x: number; y: number; z: number } {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let n = 0;
  body.forEachFilled((x, y, z) => {
    sx += x + 0.5;
    sy += y + 0.5;
    sz += z + 0.5;
    n++;
  });
  if (n === 0) return { x: 0, y: 0, z: 0 };
  return { x: sx / n, y: sy / n, z: sz / n };
}

export interface ExecuteSnapArgs {
  body: VoxelBodyStore;
  vitals: TreeVitals;
  xCenter: number;
  outSeed: { x: number; y: number; z: number };
  inSeed: { x: number; y: number; z: number };
  /** Player body-local x — chooses which half stays home. */
  playerX: number;
  snapRuntime: TreeSnapRuntime;
  nextBodyId?: number;
}

export interface ExecuteSnapResult {
  ok: boolean;
  reason?: string;
  homeCells: number;
  awayCells: number;
  momenta: SnapMomenta | null;
}

/**
 * Perform the snap: mutates `body` into the home half; fills `snapRuntime.departing`.
 */
export function executeTreeSnap(args: ExecuteSnapArgs): ExecuteSnapResult {
  const {
    body,
    vitals,
    xCenter,
    outSeed,
    inSeed,
    playerX,
    snapRuntime,
  } = args;
  if (snapRuntime.snapped) {
    return {
      ok: false,
      reason: 'already snapped',
      homeCells: 0,
      awayCells: 0,
      momenta: null,
    };
  }

  clearTrunkBreak(body, xCenter, 2, 16);
  const { outCells, inCells } = floodSplitComponents(body, outSeed, inSeed);
  if (outCells.length < 40 || inCells.length < 40) {
    return {
      ok: false,
      reason: 'split too small',
      homeCells: outCells.length,
      awayCells: inCells.length,
      momenta: null,
    };
  }

  const homeIsOut = playerX >= xCenter;
  const homeCells = homeIsOut ? outCells : inCells;
  const awayCells = homeIsOut ? inCells : outCells;
  const homeSide: 'out' | 'in' = homeIsOut ? 'out' : 'in';
  const awaySide: 'out' | 'in' = homeIsOut ? 'in' : 'out';

  const awayId = args.nextBodyId ?? body.id + 900;
  const awayBody = buildBodyFromCells(awayCells, awayId);
  const massHome = homeCells.length;
  const massAway = awayCells.length;
  const momenta = assignSnapMomenta(massHome, massAway, homeIsOut);

  // Rebuild home body in place
  body.clearAll();
  for (const c of homeCells) body.set(c.x, c.y, c.z, c.block);
  body.markAllDirty();

  const com = bodyCom(awayBody);
  const departing: SnappedHalf = {
    id: awayId,
    body: awayBody,
    state: createState({
      x: com.x + momenta.vAway.x * 0.5,
      y: com.y + momenta.vAway.y * 0.5,
      z: com.z,
      vx: momenta.vAway.x,
      vy: momenta.vAway.y,
      vz: momenta.vAway.z,
    }),
    omegaX: momenta.wAway.x,
    omegaY: momenta.wAway.y,
    omegaZ: momenta.wAway.z,
    spinPitch: 0,
    spinYaw: 0,
    spinRoll: 0,
    side: awaySide,
    mass: massAway,
    alive: true,
  };
  awayBody.transform.x = departing.state.x;
  awayBody.transform.y = departing.state.y;
  awayBody.transform.z = departing.state.z;

  snapRuntime.snapped = true;
  snapRuntime.homeSide = homeSide;
  snapRuntime.departing = departing;
  snapRuntime.homeOmega = momenta.wHome;
  snapRuntime.homeSpin = 0;
  snapRuntime.eventAge = 0;

  vitals.integrity = Math.max(28, vitals.integrity * 0.35);
  vitals.health = Math.max(20, vitals.health - 22);
  vitals.crisis = 'TREE SNAPPED — cling to your half; the other drifts Out';
  vitals.snapped = true;

  return {
    ok: true,
    homeCells: massHome,
    awayCells: massAway,
    momenta,
  };
}

/** Integrity / fire gate for the spontaneous snap. */
export function shouldTreeSnap(
  vitals: TreeVitals,
  snapRuntime: TreeSnapRuntime,
  fireCount: number,
): boolean {
  if (snapRuntime.snapped || vitals.snapped) return false;
  if (vitals.integrity <= 12) return true;
  if (vitals.integrity <= 22 && fireCount >= 14) return true;
  return false;
}

export function tickTreeSnap(
  snap: TreeSnapRuntime,
  dt: number,
): void {
  if (!snap.snapped) return;
  snap.eventAge += dt;
  snap.homeSpin += snap.homeOmega * dt;
  // Damp home tumble over ~25s
  snap.homeOmega *= Math.exp(-0.08 * dt);
  if (Math.abs(snap.homeOmega) < 0.01) snap.homeOmega = 0;

  const half = snap.departing;
  if (!half || !half.alive) return;
  half.state = step(half.state, dt, { drag: 0.015 });
  half.body.transform.x = half.state.x;
  half.body.transform.y = half.state.y;
  half.body.transform.z = half.state.z;
  half.spinPitch += half.omegaX * dt;
  half.spinYaw += half.omegaY * dt;
  half.spinRoll += half.omegaZ * dt;
  // Slow the spin over minutes
  half.omegaX *= Math.exp(-0.01 * dt);
  half.omegaY *= Math.exp(-0.01 * dt);
  half.omegaZ *= Math.exp(-0.01 * dt);
}

/** Approx centrifugal accent for home tumble (body-local). */
export function tumbleCentrifugal(
  x: number,
  _y: number,
  z: number,
  homeOmega: number,
  xCenter: number,
): { ax: number; ay: number; az: number } {
  if (Math.abs(homeOmega) < 0.02) return { ax: 0, ay: 0, az: 0 };
  // Spin roughly about East (y) — throw along Out/axial
  const rx = x - xCenter;
  const rz = z;
  const w2 = homeOmega * homeOmega;
  return {
    ax: w2 * rx * 0.15,
    ay: 0,
    az: w2 * rz * 0.15,
  };
}

/** Nudge colonists that were on the departing half back toward home. */
export function rescueTowardHome(
  pos: { x: number; y: number; z: number; vx: number; vy: number; vz: number },
  homeSide: 'out' | 'in',
  xCenter: number,
  homeTarget: { x: number; y: number; z: number },
): void {
  const onAway =
    homeSide === 'out' ? pos.x < xCenter - 2 : pos.x > xCenter + 2;
  if (!onAway) return;
  const dx = homeTarget.x - pos.x;
  const dy = homeTarget.y - pos.y;
  const dz = homeTarget.z - pos.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  pos.vx += (dx / len) * 3.5;
  pos.vy += (dy / len) * 3.5;
  pos.vz += (dz / len) * 3.5;
  // Soft teleport if still deep on the wrong side after impulse setup
  if (Math.abs(pos.x - xCenter) > 8 && (homeSide === 'out' ? pos.x < xCenter : pos.x > xCenter)) {
    pos.x = homeTarget.x;
    pos.y = homeTarget.y;
    pos.z = homeTarget.z;
    pos.vx *= 0.2;
    pos.vy *= 0.2;
    pos.vz *= 0.2;
  }
}
