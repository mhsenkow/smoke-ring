/**
 * Drifting voxel water ponds — CW free bodies made of Water blocks.
 * Scoop digs voxels → inventory/cisterns. Harpoon tethers a pond to the home tree.
 */

import {
  createState,
  step,
  type CwState,
  DEFAULT_N,
} from './cw';
import { createRng, type Rng } from './rng';
import { pourWaterIntoCisterns, type ColonyState } from './colonyPlan';
import { Block } from '../world/voxels';
import type { VoxelBodyStore } from '../world/chunkStore';
import { generateWaterBlob, scoopWaterVoxels } from '../world/waterGen';

export interface Pond {
  id: number;
  state: CwState;
  radius: number;
  body: VoxelBodyStore;
  alive: boolean;
  /** Harpooned — spring-pulled toward home instead of free CW drift. */
  tethered: boolean;
  tetherX: number;
  tetherY: number;
  tetherZ: number;
}

export function spawnPonds(
  count: number,
  seed: string,
  treeHalfLength = 100,
): Pond[] {
  const rng = createRng(seed + '-ponds');
  const ponds: Pond[] = [];
  for (let i = 0; i < count; i++) {
    const side = rng() < 0.5 ? 1 : -1;
    const radius = 4 + Math.floor(rng() * 6);
    const id = 100 + i;
    const body = generateWaterBlob(radius, id, Math.floor(rng() * 1000));
    ponds.push({
      id: i + 1,
      state: createState({
        x: (rng() - 0.5) * treeHalfLength * 0.8,
        y: side * (50 + rng() * 90),
        z: (rng() - 0.5) * 55,
        vx: (rng() - 0.5) * 0.25,
        vy: -side * (0.35 + rng() * 0.7),
        vz: (rng() - 0.5) * 0.2,
      }),
      radius,
      body,
      alive: body.countBlock(Block.Water) > 0,
      tethered: false,
      tetherX: 0,
      tetherY: 0,
      tetherZ: 0,
    });
  }
  return ponds;
}

export function tickPonds(ponds: Pond[], dt: number, n = DEFAULT_N): void {
  for (const p of ponds) {
    if (!p.alive) continue;
    if (p.tethered) {
      // Spring toward tether point + heavy drag (harpoon line)
      const dx = p.tetherX - p.state.x;
      const dy = p.tetherY - p.state.y;
      const dz = p.tetherZ - p.state.z;
      const k = 0.35;
      const drag = 1.8;
      p.state.vx += dx * k * dt - p.state.vx * drag * dt;
      p.state.vy += dy * k * dt - p.state.vy * drag * dt;
      p.state.vz += dz * k * dt - p.state.vz * drag * dt;
      p.state.x += p.state.vx * dt;
      p.state.y += p.state.vy * dt;
      p.state.z += p.state.vz * dt;
    } else {
      p.state = step(p.state, dt, { drag: 0.015 }, n);
    }
    p.body.transform.x = p.state.x;
    p.body.transform.y = p.state.y;
    p.body.transform.z = p.state.z;
  }
}

export function pondWaterLeft(p: Pond): number {
  return p.body.countBlock(Block.Water);
}

/**
 * Harpoon the nearest untethered pond in reach — anchors near a cistern or stockpile.
 */
export function tryHarpoonPond(
  ponds: Pond[],
  colony: ColonyState,
  px: number,
  py: number,
  pz: number,
  reach = 22,
): { ok: boolean; pondId: number | null; reason?: string } {
  let best: Pond | null = null;
  let bestD = Infinity;
  for (const p of ponds) {
    if (!p.alive || p.tethered) continue;
    const d = Math.hypot(p.state.x - px, p.state.y - py, p.state.z - pz);
    if (d < p.radius + reach && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (!best) return { ok: false, pondId: null, reason: 'no pond in harpoon range' };

  const anchor = colony.cisterns[0] ?? {
    x: colony.stockpile.x,
    y: colony.stockpile.y,
    z: colony.stockpile.z,
  };
  // Park just off the pad so water doesn't bury the stockpile
  best.tethered = true;
  best.tetherX = anchor.x + 6;
  best.tetherY = anchor.y + 4;
  best.tetherZ = anchor.z;
  // Kill free orbital velocity so the line can win
  best.state.vx *= 0.2;
  best.state.vy *= 0.2;
  best.state.vz *= 0.2;
  return { ok: true, pondId: best.id };
}

export function tryCapturePond(
  ponds: Pond[],
  colony: ColonyState,
  px: number,
  py: number,
  pz: number,
  reach = 16,
): { liters: number; pondId: number | null } {
  let best: Pond | null = null;
  let bestD = Infinity;
  for (const p of ponds) {
    if (!p.alive) continue;
    const d = Math.hypot(p.state.x - px, p.state.y - py, p.state.z - pz);
    if (d < p.radius + reach && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (!best) return { liters: 0, pondId: null };

  const lx = px - best.state.x;
  const ly = py - best.state.y;
  const lz = pz - best.state.z;
  const want = Math.min(12, colonyCisternSpace(colony));
  if (want <= 0) return { liters: 0, pondId: best.id };

  const taken = scoopWaterVoxels(best.body, lx, ly, lz, want, reach);
  if (taken <= 0) return { liters: 0, pondId: best.id };

  const accepted = pourWaterIntoCisterns(colony, taken);
  if (accepted < taken) {
    refundWater(best.body, taken - accepted);
  }
  best.alive = pondWaterLeft(best) > 0;
  return { liters: accepted, pondId: best.id };
}

/** Scoop water voxels into personal inventory (no cistern needed). */
export function scoopWaterToInventory(
  ponds: Pond[],
  px: number,
  py: number,
  pz: number,
  maxTake: number,
  reach = 14,
): { taken: number; pondId: number | null } {
  let best: Pond | null = null;
  let bestD = Infinity;
  for (const p of ponds) {
    if (!p.alive) continue;
    const d = Math.hypot(p.state.x - px, p.state.y - py, p.state.z - pz);
    if (d < p.radius + reach && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (!best || maxTake <= 0) return { taken: 0, pondId: null };
  const taken = scoopWaterVoxels(
    best.body,
    px - best.state.x,
    py - best.state.y,
    pz - best.state.z,
    maxTake,
    reach,
  );
  best.alive = pondWaterLeft(best) > 0;
  return { taken, pondId: best.id };
}

function colonyCisternSpace(colony: ColonyState): number {
  return colony.cisterns.reduce((a, c) => a + (c.capacity - c.water), 0);
}

function refundWater(body: VoxelBodyStore, n: number): void {
  let left = n;
  for (let r = 0; r < 12 && left > 0; r++) {
    for (let x = -r; x <= r && left > 0; x++) {
      for (let y = -r; y <= r && left > 0; y++) {
        for (let z = -r; z <= r && left > 0; z++) {
          if (body.get(x, y, z) === Block.Air) {
            body.set(x, y, z, Block.Water);
            left--;
          }
        }
      }
    }
  }
}

/** Respawn empty pond slots upwind so the sky economy doesn't die. */
export function respawnPonds(
  ponds: Pond[],
  rng: Rng,
  treeHalfLength: number,
  chance = 0.008,
): void {
  for (let i = 0; i < ponds.length; i++) {
    const p = ponds[i]!;
    if (p.alive && pondWaterLeft(p) > 0) continue;
    if (rng() > chance) continue;
    const side = rng() < 0.5 ? 1 : -1;
    const radius = 4 + Math.floor(rng() * 6);
    const body = generateWaterBlob(radius, 100 + i, Math.floor(rng() * 1000));
    ponds[i] = {
      id: p.id,
      state: createState({
        x: (rng() - 0.5) * treeHalfLength * 0.8,
        y: side * (55 + rng() * 90),
        z: (rng() - 0.5) * 55,
        vx: (rng() - 0.5) * 0.2,
        vy: -side * (0.35 + rng() * 0.6),
        vz: (rng() - 0.5) * 0.2,
      }),
      radius,
      body,
      alive: true,
      tethered: false,
      tetherX: 0,
      tetherY: 0,
      tetherZ: 0,
    };
  }
}

export function dripPondsIntoCisterns(
  ponds: Pond[],
  colony: ColonyState,
  dt: number,
): number {
  if (colony.cisterns.length === 0) return 0;
  let total = 0;
  const want = Math.max(1, Math.floor(4 * dt));
  for (const p of ponds) {
    if (!p.alive) continue;
    for (const c of colony.cisterns) {
      const d = Math.hypot(p.state.x - c.x, p.state.y - c.y, p.state.z - c.z);
      if (d > p.radius + 10) continue;
      const space = c.capacity - c.water;
      const take = scoopWaterVoxels(
        p.body,
        c.x - p.state.x,
        c.y - p.state.y,
        c.z - p.state.z,
        Math.min(want, space),
        12,
      );
      const got = pourWaterIntoCisterns(colony, take);
      total += got;
      p.alive = pondWaterLeft(p) > 0;
      if (!p.alive) break;
    }
  }
  return total;
}
