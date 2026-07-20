/**
 * Branch energy motes — golden drift caught in foliage like sky pollen.
 */

import { createState, step, type CwState, DEFAULT_N } from './cw';
import { createRng, type Rng } from './rng';
import { WIND, upwindSpawnY } from './wind';
import { sampleField } from './fieldGravity';
import type { VoxelBodyStore } from '../world/chunkStore';
import { Block } from '../world/voxels';
import type { ColonyState } from './colonyPlan';

export interface EnergyMote {
  id: number;
  state: CwState;
  energy: number;
  alive: boolean;
  lodged: boolean;
  lodgeX: number;
  lodgeY: number;
  lodgeZ: number;
  hue: number;
  size: number;
  /** Throttle for the (expensive) foliage proximity scan. */
  scanAccum: number;
  foliageTarget: { x: number; y: number; z: number } | null;
}

export function spawnMoteField(
  count: number,
  seed: string,
  treeHalf = 100,
): EnergyMote[] {
  const rng = createRng(seed + '-motes');
  const out: EnergyMote[] = [];
  for (let i = 0; i < count; i++) out.push(makeMote(i + 1, rng, treeHalf));
  return out;
}

function makeMote(id: number, rng: Rng, treeHalf: number): EnergyMote {
  const y = upwindSpawnY(rng, 40, 140);
  return {
    id,
    state: createState({
      x: (rng() - 0.5) * treeHalf * 0.85,
      y,
      z: (rng() - 0.5) * 36,
      vx: (rng() - 0.5) * 0.15,
      vy: WIND.y * 0.5 + (rng() - 0.5) * 0.12,
      vz: (rng() - 0.5) * 0.12,
    }),
    energy: 2 + Math.floor(rng() * 4),
    alive: true,
    lodged: false,
    lodgeX: 0,
    lodgeY: 0,
    lodgeZ: 0,
    hue: 0.12 + rng() * 0.08,
    size: 0.45 + rng() * 0.35,
    scanAccum: rng() * 0.4,
    foliageTarget: null,
  };
}

export function tickMotes(
  motes: EnergyMote[],
  tree: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  dt: number,
  n = DEFAULT_N,
): number {
  let deposited = 0;
  for (const m of motes) {
    if (!m.alive) continue;

    if (m.lodged) {
      const bleed = Math.min(m.energy, 0.4 * dt);
      m.energy -= bleed;
      colony.energy += bleed;
      if (m.energy <= 0.05) m.alive = false;
      deposited += bleed;
      continue;
    }

    const field = sampleField(m.state.x, m.state.y, m.state.z, xCenter);

    // The foliage scan is a big voxel loop — refresh at ~2.5 Hz per mote,
    // staggered, and steer toward the cached target between scans.
    m.scanAccum += dt;
    if (m.scanAccum >= 0.4) {
      m.scanAccum = 0;
      m.foliageTarget = nearestFoliage(tree, m.state.x, m.state.y, m.state.z, 22);
    }
    const foliage = m.foliageTarget;
    let thrustX = field.pullX * 0.5;
    let thrustY = field.pullY * 0.5 + WIND.y * 0.04;
    let thrustZ = field.pullZ * 0.5;

    if (foliage) {
      const d = Math.hypot(
        foliage.x - m.state.x,
        foliage.y - m.state.y,
        foliage.z - m.state.z,
      );
      const inv = 1 / (d + 0.5);
      const pull = field.surfaceWeight * 0.14;
      thrustX += (foliage.x - m.state.x) * inv * pull;
      thrustY += (foliage.y - m.state.y) * inv * pull;
      thrustZ += (foliage.z - m.state.z) * inv * pull;

      if (d < 2.2 + m.size) {
        m.lodged = true;
        m.lodgeX = foliage.x;
        m.lodgeY = foliage.y;
        m.lodgeZ = foliage.z;
        m.state.x = foliage.x;
        m.state.y = foliage.y;
        m.state.z = foliage.z;
        m.state.vx = 0;
        m.state.vy = 0;
        m.state.vz = 0;
        continue;
      }
    }

    m.state = step(
      m.state,
      dt,
      { thrustX, thrustY, thrustZ, drag: 0.012 },
      n,
    );

    if (m.state.y < -170 || Math.abs(m.state.x) > 170) m.alive = false;
  }
  return deposited;
}

export function respawnMotes(
  motes: EnergyMote[],
  rng: Rng,
  treeHalf: number,
  chance = 0.025,
): void {
  for (let i = 0; i < motes.length; i++) {
    const m = motes[i]!;
    if (m.alive) continue;
    if (rng() > chance) continue;
    motes[i] = makeMote(m.id, rng, treeHalf);
  }
}

export function tryCollectMote(
  motes: EnergyMote[],
  px: number,
  py: number,
  pz: number,
  reach = 8,
): { energy: number } {
  let best: EnergyMote | null = null;
  let bestD = Infinity;
  for (const m of motes) {
    if (!m.alive) continue;
    const d = Math.hypot(m.state.x - px, m.state.y - py, m.state.z - pz);
    if (d < reach + m.size && d < bestD) {
      best = m;
      bestD = d;
    }
  }
  if (!best) return { energy: 0 };
  const got = best.energy;
  best.alive = false;
  best.lodged = false;
  return { energy: got };
}

export function nearestActiveMote(
  motes: EnergyMote[],
  x: number,
  y: number,
  z: number,
  radius = 28,
): EnergyMote | null {
  let best: EnergyMote | null = null;
  let bestD = Infinity;
  for (const m of motes) {
    if (!m.alive) continue;
    const d = Math.hypot(m.state.x - x, m.state.y - y, m.state.z - z);
    if (d > radius) continue;
    if (d < bestD) {
      best = m;
      bestD = d;
    }
  }
  return best;
}

function nearestFoliage(
  tree: VoxelBodyStore,
  wx: number,
  wy: number,
  wz: number,
  radius: number,
): { x: number; y: number; z: number } | null {
  // AABB pre-reject: drifting motes far from the tree skip the scan entirely.
  if (
    wx < tree.minX - radius ||
    wx > tree.maxX + radius ||
    wy < tree.minY - radius ||
    wy > tree.maxY + radius ||
    wz < tree.minZ - radius ||
    wz > tree.maxZ + radius
  ) {
    return null;
  }
  let best: { x: number; y: number; z: number; d: number } | null = null;
  const r = Math.ceil(radius);
  const ix = Math.floor(wx);
  const iy = Math.floor(wy);
  const iz = Math.floor(wz);
  for (let dx = -r; dx <= r; dx += 2) {
    for (let dy = -r; dy <= r; dy += 2) {
      for (let dz = -r; dz <= r; dz += 2) {
        const x = ix + dx;
        const y = iy + dy;
        const z = iz + dz;
        if (tree.get(x, y, z) !== Block.Foliage) continue;
        const d =
          (x + 0.5 - wx) ** 2 + (y + 0.5 - wy) ** 2 + (z + 0.5 - wz) ** 2;
        if (!best || d < best.d) {
          best = { x: x + 0.5, y: y + 0.5, z: z + 0.5, d };
        }
      }
    }
  }
  return best ? { x: best.x, y: best.y, z: best.z } : null;
}
