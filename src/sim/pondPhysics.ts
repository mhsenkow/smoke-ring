/**
 * Pond ↔ trunk interaction — tidal cling, surface tension, bark film.
 *
 * Perf notes: all voxel scans are throttled and bounded. Bark proximity uses
 * an AABB pre-reject + expanding-shell search at ~4 Hz per pond; the water
 * film is tracked incrementally in a Set (no full-tree scans per tick), with
 * a slow periodic rescan to catch water placed by the player or other systems.
 */

import type { VoxelBodyStore } from '../world/chunkStore';
import { Block } from '../world/voxels';
import { sampleField } from './fieldGravity';
import { sampleDown } from './colonist';
import type { Pond } from './ponds';
import { pondWaterLeft } from './ponds';
import { pourWaterIntoCisterns, type ColonyState } from './colonyPlan';
import type { Rng } from './rng';

const NEIGH = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

/** How often each pond re-checks bark proximity / splashes (seconds). */
const POND_CHECK_INTERVAL = 0.25;
/** How often the film advances (seconds). */
const FILM_INTERVAL = 0.2;
/** Max film cells advanced per film tick. */
const FILM_BUDGET = 48;
/** Full-tree rescan cadence to pick up externally-placed water (seconds). */
const FILM_RESCAN_INTERVAL = 8;
/** Bark search radius for pond contact. */
const BARK_RADIUS = 10;
/** Surface cells sampled per splash. */
const SPLASH_SAMPLES = 10;

export interface PondTreeFx {
  splashed: number;
  filmSpread: number;
  soaked: number;
}

export interface PondPhysicsState {
  /** Water-film cells on the tree, keyed "x,y,z" — maintained incrementally. */
  film: Set<string>;
  filmAccum: number;
  filmCursor: number;
  rescanAccum: number;
  /** Per-pond stagger timers for the bark check. */
  pondAccum: Map<number, number>;
  /** Cached bark distance per pond from the last check. */
  barkDist: Map<number, number | null>;
}

export function createPondPhysics(): PondPhysicsState {
  return {
    film: new Set(),
    filmAccum: 0,
    filmCursor: 0,
    rescanAccum: FILM_RESCAN_INTERVAL, // rescan on first tick to seed the set
    pondAccum: new Map(),
    barkDist: new Map(),
  };
}

export function tickPondTreePhysics(
  state: PondPhysicsState,
  ponds: Pond[],
  tree: VoxelBodyStore,
  xCenter: number,
  dt: number,
): PondTreeFx {
  let splashed = 0;
  for (const p of ponds) {
    if (!p.alive) continue;

    // Tidal pull — cheap, every tick.
    const field = sampleField(p.state.x, p.state.y, p.state.z, xCenter);
    p.state.vx += field.pullX * dt * 0.35;
    p.state.vy += field.pullY * dt * 0.35;
    p.state.vz += field.pullZ * dt * 0.35;

    // Bark contact — throttled + staggered per pond.
    const acc = (state.pondAccum.get(p.id) ?? (p.id % 5) * 0.05) + dt;
    if (acc < POND_CHECK_INTERVAL) {
      state.pondAccum.set(p.id, acc);
      applyBarkDamp(p, state.barkDist.get(p.id) ?? null, dt);
      continue;
    }
    state.pondAccum.set(p.id, 0);

    const barkDist = nearAabb(tree, p.state.x, p.state.y, p.state.z, p.radius + 4)
      ? nearestBarkDistance(tree, p.state.x, p.state.y, p.state.z, BARK_RADIUS)
      : null;
    state.barkDist.set(p.id, barkDist);
    if (barkDist === null || barkDist > p.radius + 4) continue;

    applyBarkDamp(p, barkDist, dt);

    const moved = splashPondToTree(p, tree, state, SPLASH_SAMPLES);
    if (moved > 0) {
      splashed += moved;
      p.alive = pondWaterLeft(p) > 0;
    }
  }
  return { splashed, filmSpread: 0, soaked: 0 };
}

function applyBarkDamp(p: Pond, barkDist: number | null, dt: number): void {
  if (barkDist === null || barkDist > p.radius + 4) return;
  const damp = Math.max(0.35, barkDist / (p.radius + 4));
  const k = 1 - (1 - damp) * dt * 2.5;
  p.state.vx *= k;
  p.state.vy *= k;
  p.state.vz *= k;
}

export function tickTreeWaterFilm(
  state: PondPhysicsState,
  tree: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  dt: number,
  rng: Rng,
): PondTreeFx {
  state.filmAccum += dt;
  state.rescanAccum += dt;

  if (state.rescanAccum >= FILM_RESCAN_INTERVAL) {
    state.rescanAccum = 0;
    rescanFilm(state, tree);
  }

  if (state.filmAccum < FILM_INTERVAL || state.film.size === 0) {
    return { splashed: 0, filmSpread: 0, soaked: 0 };
  }
  const step = state.filmAccum;
  state.filmAccum = 0;

  let filmSpread = 0;
  let soaked = 0;

  const keys = [...state.film];
  const budget = Math.min(FILM_BUDGET, keys.length);
  const start = state.filmCursor % keys.length;
  state.filmCursor = (start + budget) % Math.max(1, keys.length);

  for (let i = 0; i < budget; i++) {
    const key = keys[(start + i) % keys.length]!;
    const [x, y, z] = key.split(',').map(Number) as [number, number, number];

    // Stale entry (dug out, evaporated, absorbed elsewhere).
    if (tree.get(x, y, z) !== Block.Water) {
      state.film.delete(key);
      continue;
    }

    // Soak into a nearby cistern first.
    let absorbed = false;
    for (const c of colony.cisterns) {
      if (
        c.water < c.capacity &&
        Math.hypot(x - c.x, y - c.y, z - c.z) < 3.5 &&
        rng() < 0.5
      ) {
        tree.set(x, y, z, Block.Air);
        state.film.delete(key);
        soaked += pourWaterIntoCisterns(colony, 1);
        absorbed = true;
        break;
      }
    }
    if (absorbed) continue;

    // Drip along tidal down when there's supported air below.
    const down = sampleDown(x + 0.5, xCenter);
    const tx = Math.floor(x + down.dx);
    const ty = Math.floor(y + down.dy);
    const tz = Math.floor(z + down.dz);
    if (tree.get(tx, ty, tz) === Block.Air && hasBarkSupport(tree, tx, ty, tz)) {
      tree.set(tx, ty, tz, Block.Water);
      tree.set(x, y, z, Block.Air);
      state.film.delete(key);
      state.film.add(`${tx},${ty},${tz}`);
      filmSpread++;
      continue;
    }

    // Capillary creep — MOVES the cell (conserves water).
    if (rng() < 0.35 * step) {
      const nb = pickSpreadNeighbor(tree, x, y, z, xCenter, rng);
      if (nb) {
        tree.set(nb.x, nb.y, nb.z, Block.Water);
        tree.set(x, y, z, Block.Air);
        state.film.delete(key);
        state.film.add(`${nb.x},${nb.y},${nb.z}`);
        filmSpread++;
        continue;
      }
    }

    // Slow evaporation so bark never stays soaked forever.
    if (rng() < 0.02 * step) {
      tree.set(x, y, z, Block.Air);
      state.film.delete(key);
    }
  }

  if (soaked > 0) {
    colony.waterTotal = colony.cisterns.reduce((a, c) => a + c.water, 0);
  }

  return { splashed: 0, filmSpread, soaked };
}

/** Full scan — slow, so only runs every FILM_RESCAN_INTERVAL seconds. */
function rescanFilm(state: PondPhysicsState, tree: VoxelBodyStore): void {
  state.film.clear();
  tree.forEachFilled((x, y, z, b) => {
    if (b === Block.Water) state.film.add(`${x},${y},${z}`);
  });
}

/** Cheap AABB pre-reject before any voxel scanning. */
function nearAabb(
  tree: VoxelBodyStore,
  wx: number,
  wy: number,
  wz: number,
  pad: number,
): boolean {
  return (
    wx >= tree.minX - pad &&
    wx <= tree.maxX + pad &&
    wy >= tree.minY - pad &&
    wy <= tree.maxY + pad &&
    wz >= tree.minZ - pad &&
    wz <= tree.maxZ + pad
  );
}

/** Expanding-shell search — early-exits on the first bark shell hit. */
function nearestBarkDistance(
  tree: VoxelBodyStore,
  wx: number,
  wy: number,
  wz: number,
  radius: number,
): number | null {
  const ix = Math.floor(wx);
  const iy = Math.floor(wy);
  const iz = Math.floor(wz);
  for (let d = 0; d <= radius; d++) {
    let best: number | null = null;
    for (let dx = -d; dx <= d; dx++) {
      for (let dy = -d; dy <= d; dy++) {
        for (let dz = -d; dz <= d; dz++) {
          // Shell surface only.
          if (
            Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== d
          ) {
            continue;
          }
          const b = tree.get(ix + dx, iy + dy, iz + dz);
          if (b !== Block.Bark && b !== Block.Wood && b !== Block.Foliage) {
            continue;
          }
          const dist = Math.hypot(
            ix + dx + 0.5 - wx,
            iy + dy + 0.5 - wy,
            iz + dz + 0.5 - wz,
          );
          if (best === null || dist < best) best = dist;
        }
      }
    }
    if (best !== null) return best;
  }
  return null;
}

/**
 * Sample a handful of pond-surface voxels and try to transfer each onto a
 * bark-adjacent air cell nearby. Bounded work regardless of pond size.
 */
function splashPondToTree(
  pond: Pond,
  tree: VoxelBodyStore,
  state: PondPhysicsState,
  maxCells: number,
): number {
  const surface: Array<{ x: number; y: number; z: number }> = [];
  pond.body.forEachFilled((px, py, pz, b) => {
    if (b !== Block.Water) return;
    if (isPondSurface(pond.body, px, py, pz)) surface.push({ x: px, y: py, z: pz });
  });
  if (surface.length === 0) return 0;

  let moved = 0;
  const stride = Math.max(1, Math.floor(surface.length / maxCells));
  for (let i = 0; i < surface.length && moved < maxCells; i += stride) {
    const s = surface[i]!;
    const wx = pond.state.x + s.x;
    const wy = pond.state.y + s.y;
    const wz = pond.state.z + s.z;
    const hit = nearestBarkAirSlot(tree, wx, wy, wz);
    if (!hit) continue;
    if (pond.body.get(s.x, s.y, s.z) !== Block.Water) continue;
    pond.body.set(s.x, s.y, s.z, Block.Air);
    tree.set(hit.tx, hit.ty, hit.tz, Block.Water);
    state.film.add(`${hit.tx},${hit.ty},${hit.tz}`);
    moved++;
  }
  return moved;
}

function isPondSurface(body: VoxelBodyStore, x: number, y: number, z: number): boolean {
  for (const [dx, dy, dz] of NEIGH) {
    if (body.get(x + dx, y + dy, z + dz) === Block.Air) return true;
  }
  return false;
}

function nearestBarkAirSlot(
  tree: VoxelBodyStore,
  wx: number,
  wy: number,
  wz: number,
): { tx: number; ty: number; tz: number; d: number } | null {
  let best: { tx: number; ty: number; tz: number; d: number } | null = null;
  const ix = Math.floor(wx);
  const iy = Math.floor(wy);
  const iz = Math.floor(wz);
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        const tx = ix + dx;
        const ty = iy + dy;
        const tz = iz + dz;
        if (tree.get(tx, ty, tz) !== Block.Air) continue;
        if (!hasBarkSupport(tree, tx, ty, tz)) continue;
        const d = (tx + 0.5 - wx) ** 2 + (ty + 0.5 - wy) ** 2 + (tz + 0.5 - wz) ** 2;
        if (!best || d < best.d) best = { tx, ty, tz, d };
      }
    }
  }
  return best;
}

function hasBarkSupport(
  tree: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
): boolean {
  for (const [dx, dy, dz] of NEIGH) {
    const b = tree.get(x + dx, y + dy, z + dz);
    if (
      b === Block.Bark ||
      b === Block.Wood ||
      b === Block.Foliage ||
      b === Block.Cistern ||
      b === Block.Hut
    ) {
      return true;
    }
  }
  return false;
}

function pickSpreadNeighbor(
  tree: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  xCenter: number,
  rng: Rng,
): { x: number; y: number; z: number } | null {
  const down = sampleDown(x + 0.5, xCenter);
  const opts: Array<{ x: number; y: number; z: number; score: number }> = [];
  for (const [dx, dy, dz] of NEIGH) {
    const nx = x + dx;
    const ny = y + dy;
    const nz = z + dz;
    if (tree.get(nx, ny, nz) !== Block.Air) continue;
    if (!hasBarkSupport(tree, nx, ny, nz)) continue;
    const alongDown = dx * down.dx + dy * down.dy + dz * down.dz;
    opts.push({ x: nx, y: ny, z: nz, score: alongDown * 2 + rng() });
  }
  if (opts.length === 0) return null;
  opts.sort((a, b) => b.score - a.score);
  return opts[0]!;
}
