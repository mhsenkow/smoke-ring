/**
 * Colony construction helpers — huts, bark paths, cistern pockets.
 * Cisterns are the hook for Phase 3 pond water.
 */

import { Block } from './voxels';
import type { VoxelBodyStore } from './chunkStore';
import { digBlock, placeBlock } from './build';
import { sampleDown } from '../sim/colonist';

export interface HutSite {
  /** Floor center (body-local). */
  cx: number;
  cy: number;
  cz: number;
  /** Which wall has the door gap (0=+Y, 1=-Y, 2=+Z, 3=-Z). */
  door: 0 | 1 | 2 | 3;
  /** Remaining cells to place (hut blocks). */
  queue: Array<{ x: number; y: number; z: number; block: number }>;
  done: boolean;
  /** 1 = basic, 2+ = upgraded (more beds). */
  level: number;
  /** True while an upgrade queue is in progress. */
  upgrading: boolean;
}

export interface CisternSite {
  x: number;
  y: number;
  z: number;
  /** Stored water liters (filled later by pond capture). */
  water: number;
  capacity: number;
  dug: boolean;
}

/** Build a 3×3 hut footprint queue on the canopy around (cx,cy,cz). */
export function createHutSite(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
  xCenter: number,
  door: 0 | 1 | 2 | 3 = 0,
): HutSite {
  const down = sampleDown(cx, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const queue: HutSite['queue'] = [];

  // Find floor X (solid under stand)
  const floor = findFloorCell(body, cx, cy, cz, down.dx, down.dy, down.dz);

  // 3×3 bark floor + hut walls 1 high + partial roof
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      const fy = floor.y + dy;
      const fz = floor.z + dz;
      const fx = floor.x;
      // Floor
      queue.push({
        x: fx,
        y: fy,
        z: fz,
        block: Block.Bark,
      });
      // Walls on perimeter, along up
      const edge = Math.abs(dy) === 1 || Math.abs(dz) === 1;
      if (edge) {
        const isDoor =
          (door === 0 && dy === 1 && dz === 0) ||
          (door === 1 && dy === -1 && dz === 0) ||
          (door === 2 && dz === 1 && dy === 0) ||
          (door === 3 && dz === -1 && dy === 0);
        if (!isDoor) {
          queue.push({
            x: Math.round(fx + up.x),
            y: fy,
            z: fz,
            block: Block.Hut,
          });
          queue.push({
            x: Math.round(fx + up.x * 2),
            y: fy,
            z: fz,
            block: Block.Hut,
          });
        }
      }
    }
  }
  // Simple roof over center
  queue.push({
    x: Math.round(floor.x + up.x * 3),
    y: floor.y,
    z: floor.z,
    block: Block.Wood,
  });

  return { cx, cy, cz, door, queue, done: false, level: 1, upgrading: false };
}

/** Next unfinished hut cell, or null if done. */
export function nextHutCell(site: HutSite): { x: number; y: number; z: number; block: number } | null {
  while (site.queue.length > 0) {
    const cell = site.queue[0]!;
    return cell;
  }
  site.done = true;
  return null;
}

export function completeHutCell(site: HutSite, body: VoxelBodyStore): boolean {
  const cell = site.queue.shift();
  if (!cell) {
    site.done = true;
    if (site.upgrading) {
      site.level = Math.min(3, site.level + 1);
      site.upgrading = false;
    }
    return false;
  }
  const existing = body.get(cell.x, cell.y, cell.z);
  if (existing === cell.block) {
    if (site.queue.length === 0) {
      site.done = true;
      if (site.upgrading) {
        site.level = Math.min(3, site.level + 1);
        site.upgrading = false;
      }
    }
    return true;
  }
  if (existing !== Block.Air && existing !== Block.Foliage) {
    // Dig foliage/air only; skip if something else
    if (existing === Block.Foliage) {
      body.set(cell.x, cell.y, cell.z, Block.Air);
    } else {
      return true; // skip occupied
    }
  }
  if (cell.block === Block.Bark || cell.block === Block.Hut || cell.block === Block.Wood) {
    // Replace foliage floor in place, or place in air with support
    if (body.get(cell.x, cell.y, cell.z) === Block.Air || body.get(cell.x, cell.y, cell.z) === Block.Foliage) {
      body.set(cell.x, cell.y, cell.z, cell.block);
    } else {
      const r = placeBlock(body, cell.x, cell.y, cell.z, cell.block);
      if (!r.ok) return true;
    }
  }
  if (site.queue.length === 0) {
    site.done = true;
    if (site.upgrading) {
      site.level = Math.min(3, site.level + 1);
      site.upgrading = false;
    }
  }
  return true;
}

/**
 * Queue a second-story upgrade on a finished hut (wood posts + roof).
 * Returns false if already maxed or still building.
 */
export function enqueueHutUpgrade(
  site: HutSite,
  body: VoxelBodyStore,
  xCenter: number,
): boolean {
  if (!site.done || site.upgrading || site.level >= 3) return false;
  const down = sampleDown(site.cx, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const floor = findFloorCell(body, site.cx, site.cy, site.cz, down.dx, down.dy, down.dz);
  site.done = false;
  site.upgrading = true;
  site.queue = [];
  const story = site.level; // 1→2 or 2→3
  // Corner posts + loft roof
  for (const [dy, dz] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ] as const) {
    site.queue.push({
      x: Math.round(floor.x + up.x * (1 + story)),
      y: floor.y + dy,
      z: floor.z + dz,
      block: Block.Wood,
    });
    site.queue.push({
      x: Math.round(floor.x + up.x * (2 + story)),
      y: floor.y + dy,
      z: floor.z + dz,
      block: Block.Hut,
    });
  }
  site.queue.push({
    x: Math.round(floor.x + up.x * (3 + story)),
    y: floor.y,
    z: floor.z,
    block: Block.Wood,
  });
  return true;
}

/** Pave one foliage floor cell to bark (a path stone). */
export function pavePathCell(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
): boolean {
  const b = body.get(x, y, z);
  if (b === Block.Bark || b === Block.Stockpile || b === Block.Hut) return true;
  if (b === Block.Foliage || b === Block.Air) {
    body.set(x, y, z, Block.Bark);
    return true;
  }
  return false;
}

/** Line of floor cells from A to B on the canopy (for path jobs). */
export function pathCellsBetween(
  body: VoxelBodyStore,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  xCenter: number,
): Array<{ x: number; y: number; z: number }> {
  const down = sampleDown(ax, xCenter);
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az)));
  const out: Array<{ x: number; y: number; z: number }> = [];
  const seen = new Set<string>();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const pz = az + (bz - az) * t;
    const floor = findFloorCell(body, px, py, pz, down.dx, down.dy, down.dz);
    const key = `${floor.x},${floor.y},${floor.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(floor);
  }
  return out;
}

/** Dig a 2×2 cistern pocket into the canopy; returns site. */
export function digCisternAt(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  xCenter: number,
): CisternSite {
  const down = sampleDown(x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const floor = findFloorCell(body, x, y, z, down.dx, down.dy, down.dz);

  for (let dy = 0; dy <= 1; dy++) {
    for (let dz = 0; dz <= 1; dz++) {
      const fx = floor.x;
      const fy = floor.y + dy;
      const fz = floor.z + dz;
      // Hollow one cell along up (basin), line with cistern block below
      digBlock(body, Math.round(fx + up.x), fy, fz);
      body.set(fx, fy, fz, Block.Cistern);
    }
  }

  return {
    x: floor.x,
    y: floor.y,
    z: floor.z,
    water: 0,
    capacity: 40,
    dug: true,
  };
}

/**
 * Disk (or outer ring when minR set) of canopy floor to convert into bark plaza.
 */
export function plazaCellsAround(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
  xCenter: number,
  radius: number,
  minRadius = 0,
): Array<{ x: number; y: number; z: number }> {
  const down = sampleDown(cx, xCenter);
  const out: Array<{ x: number; y: number; z: number }> = [];
  const seen = new Set<string>();
  const r = Math.ceil(radius);
  const min2 = minRadius * minRadius;
  const max2 = radius * radius + 0.5;
  for (let dy = -r; dy <= r; dy++) {
    for (let dz = -r; dz <= r; dz++) {
      const d2 = dy * dy + dz * dz;
      if (d2 > max2 || d2 < min2) continue;
      const floor = findFloorCell(
        body,
        cx,
        cy + dy,
        cz + dz,
        down.dx,
        down.dy,
        down.dz,
      );
      const b = body.get(floor.x, floor.y, floor.z);
      if (b !== Block.Foliage && b !== Block.Air) continue;
      const key = `${floor.x},${floor.y},${floor.z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(floor);
    }
  }
  return out;
}

export type GardenCellKind = 'bed' | 'border' | 'post';

export interface GardenWorkCell {
  x: number;
  y: number;
  z: number;
  kind: GardenCellKind;
}

/**
 * A tidy garden plot: bark border, wood corner posts, foliage crop beds.
 * Placed on the canopy near home — turns wild tip into tended beds.
 */
export function createGardenPlot(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
  xCenter: number,
): GardenWorkCell[] {
  const down = sampleDown(cx, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const floor = findFloorCell(body, cx, cy, cz, down.dx, down.dy, down.dz);
  const cells: GardenWorkCell[] = [];

  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      const fy = floor.y + dy;
      const fz = floor.z + dz;
      const fx = floor.x;
      const edge = Math.abs(dy) === 1 || Math.abs(dz) === 1;
      const corner = Math.abs(dy) === 1 && Math.abs(dz) === 1;
      if (corner) {
        cells.push({ x: fx, y: fy, z: fz, kind: 'border' });
        cells.push({
          x: Math.round(fx + up.x),
          y: fy,
          z: fz,
          kind: 'post',
        });
      } else if (edge) {
        cells.push({ x: fx, y: fy, z: fz, kind: 'border' });
      } else {
        cells.push({ x: fx, y: fy, z: fz, kind: 'border' });
        cells.push({
          x: Math.round(fx + up.x),
          y: fy,
          z: fz,
          kind: 'bed',
        });
      }
    }
  }
  return cells;
}

/** Apply one garden work cell. */
export function applyGardenCell(
  body: VoxelBodyStore,
  cell: GardenWorkCell,
): boolean {
  if (cell.kind === 'border') {
    return pavePathCell(body, cell.x, cell.y, cell.z);
  }
  if (cell.kind === 'post') {
    const b = body.get(cell.x, cell.y, cell.z);
    if (b === Block.Wood || b === Block.Hut) return true;
    if (b === Block.Foliage) body.set(cell.x, cell.y, cell.z, Block.Air);
    if (body.get(cell.x, cell.y, cell.z) === Block.Air) {
      body.set(cell.x, cell.y, cell.z, Block.Wood);
      return true;
    }
    return placeBlock(body, cell.x, cell.y, cell.z, Block.Wood).ok;
  }
  // bed — cultivated foliage crop
  const b = body.get(cell.x, cell.y, cell.z);
  if (b === Block.Foliage) return true;
  if (b === Block.Air) {
    body.set(cell.x, cell.y, cell.z, Block.Foliage);
    return true;
  }
  if (b === Block.Bark || b === Block.Stockpile) {
    // Grow bed one step "up" from the pad if empty
    return false;
  }
  return false;
}

function findFloorCell(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  dx: number,
  dy: number,
  dz: number,
): { x: number; y: number; z: number } {
  let px = x;
  let py = y;
  let pz = z;
  for (let i = 0; i < 30; i++) {
    const ix = Math.floor(px + dx * 0.6);
    const iy = Math.floor(py + dy * 0.6);
    const iz = Math.floor(pz + dz * 0.6);
    if (body.isSolid(ix, iy, iz)) return { x: ix, y: iy, z: iz };
    px += dx * 0.5;
    py += dy * 0.5;
    pz += dz * 0.5;
  }
  return { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
}
