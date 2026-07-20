/**
 * Colony blackboard — convert the living tip into organized home.
 * Queues drive tribe mining, paving, gardening, and construction.
 */

import type { VoxelBodyStore } from '../world/chunkStore';
import { Block } from '../world/voxels';
import {
  createGardenPlot,
  createHutSite,
  digCisternAt,
  enqueueHutUpgrade,
  pathCellsBetween,
  plazaCellsAround,
  type CisternSite,
  type GardenWorkCell,
  type HutSite,
} from '../world/blueprints';
import { sampleDown } from './colonist';
import {
  convertFoodToSeeds,
  createStockpile,
  takeSeeds,
  type Stockpile,
} from './resources';

export interface ColonyState {
  stockpile: Stockpile;
  huts: HutSite[];
  cisterns: CisternSite[];
  pathQueue: Array<{ x: number; y: number; z: number }>;
  plazaQueue: Array<{ x: number; y: number; z: number }>;
  gardenQueue: GardenWorkCell[];
  /** Wild foliage to dig clear before / beside the pad. */
  mineQueue: Array<{ x: number; y: number; z: number }>;
  hutGoal: number;
  cisternGoal: number;
  gardenGoal: number;
  plazaRadius: number;
  plazaRadiusGoal: number;
  mineRadius: number;
  mineRadiusGoal: number;
  waterTotal: number;
  /** Branch energy from sky motes — powers faster build + tree vigor. */
  energy: number;
  homePhase: number;
  /** Idle-game escalation: each tier widens every goal so work never runs dry. */
  tier: number;
  /** Crop beds planted by gardeners — drives passive food income. */
  bedsPlanted: number;
  /** Fractional accumulator for passive garden food. */
  gardenClock: number;
}

export function createColonyState(
  spawn: { x: number; y: number; z: number },
  food = 12,
): ColonyState {
  return {
    stockpile: createStockpile(spawn.x, spawn.y, spawn.z, food),
    huts: [],
    cisterns: [],
    pathQueue: [],
    plazaQueue: [],
    gardenQueue: [],
    mineQueue: [],
    hutGoal: 5,
    cisternGoal: 3,
    gardenGoal: 8,
    plazaRadius: 0,
    plazaRadiusGoal: 14,
    mineRadius: 0,
    mineRadiusGoal: 16,
    waterTotal: 0,
    energy: 0,
    homePhase: 0,
    tier: 1,
    bedsPlanted: 0,
    gardenClock: 0,
  };
}

export function bootstrapColonyPlan(
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
): void {
  const s = colony.stockpile;
  const offsets: Array<[number, number, 0 | 1 | 2 | 3]> = [
    [0, 10, 1],
    [9, -4, 3],
    [-8, -6, 0],
    [12, 8, 2],
    [-11, 9, 1],
  ];
  for (const [oy, oz, door] of offsets) {
    if (colony.huts.length >= colony.hutGoal) break;
    colony.huts.push(
      createHutSite(body, s.x, s.y + oy, s.z + oz, xCenter, door),
    );
  }

  const seen = new Set<string>();
  const pushPath = (cells: Array<{ x: number; y: number; z: number }>) => {
    for (const c of cells) {
      const key = `${c.x},${c.y},${c.z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      colony.pathQueue.push(c);
    }
  };

  for (const hut of colony.huts) {
    pushPath(
      pathCellsBetween(body, s.x, s.y, s.z, s.x, hut.cy, hut.cz, xCenter),
    );
  }
  for (const [oy, oz] of [
    [14, 0],
    [0, 14],
    [-14, 2],
    [8, 12],
    [-10, -10],
    [16, -6],
    [-4, 16],
  ] as const) {
    pushPath(
      pathCellsBetween(body, s.x, s.y, s.z, s.x, s.y + oy, s.z + oz, xCenter),
    );
  }

  enqueuePlazaRing(colony, body, xCenter, 3);
  enqueuePlazaRing(colony, body, xCenter, 4);
  enqueuePlazaRing(colony, body, xCenter, 5);
  enqueueMineBand(colony, body, xCenter, 6);
  enqueueMineBand(colony, body, xCenter, 8);

  const gardenOffsets: Array<[number, number]> = [
    [6, 8],
    [-7, 5],
    [5, -8],
    [-6, -6],
    [11, 2],
    [-3, 12],
  ];
  for (const [oy, oz] of gardenOffsets) {
    if (colony.gardenQueue.length / 10 >= colony.gardenGoal) break;
    const plot = createGardenPlot(body, s.x, s.y + oy, s.z + oz, xCenter);
    colony.gardenQueue.push(...plot);
    pushPath(
      pathCellsBetween(body, s.x, s.y, s.z, s.x, s.y + oy, s.z + oz, xCenter),
    );
  }

  colony.homePhase = 1;
}

export function enqueuePlazaRing(
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
  radius: number,
): number {
  const s = colony.stockpile;
  const minR = radius <= 3 ? 0 : radius - 1;
  const cells = plazaCellsAround(body, s.x, s.y, s.z, xCenter, radius, minR);
  const seen = new Set(colony.plazaQueue.map((c) => `${c.x},${c.y},${c.z}`));
  let added = 0;
  for (const c of cells) {
    const key = `${c.x},${c.y},${c.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    colony.plazaQueue.push(c);
    added++;
  }
  colony.plazaRadius = Math.max(colony.plazaRadius, radius);
  return added;
}

/**
 * Wild foliage in a band — dig/clear so the pad can grow through living canopy.
 * Also clears one step "up" clutter above floor foliage (tuft mess).
 */
export function enqueueMineBand(
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
  radius: number,
): number {
  const s = colony.stockpile;
  const down = sampleDown(s.x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const r = Math.ceil(radius);
  const min2 = Math.max(0, (radius - 2.2) ** 2);
  const max2 = radius * radius + 0.5;
  const seen = new Set(colony.mineQueue.map((c) => `${c.x},${c.y},${c.z}`));
  let added = 0;

  for (let dy = -r; dy <= r; dy++) {
    for (let dz = -r; dz <= r; dz++) {
      const d2 = dy * dy + dz * dz;
      if (d2 > max2 || d2 < min2) continue;
      // Floor foliage to clear
      let px = s.x;
      let py = s.y + dy;
      let pz = s.z + dz;
      for (let i = 0; i < 24; i++) {
        const ix = Math.floor(px + down.dx * 0.6);
        const iy = Math.floor(py + down.dy * 0.6);
        const iz = Math.floor(pz + down.dz * 0.6);
        if (body.isSolid(ix, iy, iz)) {
          if (body.get(ix, iy, iz) === Block.Foliage) {
            const key = `${ix},${iy},${iz}`;
            if (!seen.has(key)) {
              seen.add(key);
              colony.mineQueue.push({ x: ix, y: iy, z: iz });
              added++;
            }
            // Clutter one step along up
            const ux = Math.round(ix + up.x);
            const uy = Math.round(iy + up.y);
            const uz = Math.round(iz + up.z);
            if (body.get(ux, uy, uz) === Block.Foliage) {
              const uk = `${ux},${uy},${uz}`;
              if (!seen.has(uk)) {
                seen.add(uk);
                colony.mineQueue.push({ x: ux, y: uy, z: uz });
                added++;
              }
            }
          }
          break;
        }
        px += down.dx * 0.5;
        py += down.dy * 0.5;
        pz += down.dz * 0.5;
      }
    }
  }
  colony.mineRadius = Math.max(colony.mineRadius, radius);
  return added;
}

/**
 * Keep feeding work: wider plaza, more gardens, mine bands, extra huts, ring roads.
 */
export function expandHomePlan(
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
): boolean {
  const s = colony.stockpile;
  let changed = false;

  if (
    colony.mineQueue.length < 12 &&
    colony.mineRadius < colony.mineRadiusGoal
  ) {
    if (enqueueMineBand(colony, body, xCenter, colony.mineRadius + 2) > 0) {
      changed = true;
    }
  }

  if (
    colony.plazaQueue.length < 12 &&
    colony.plazaRadius < colony.plazaRadiusGoal
  ) {
    if (enqueuePlazaRing(colony, body, xCenter, colony.plazaRadius + 1) > 0) {
      changed = true;
    }
  }

  if (colony.gardenQueue.length < 14 && colony.homePhase < colony.gardenGoal + 6) {
    const ang = colony.homePhase * 1.35;
    const rad = 7 + (colony.homePhase % 5) * 2.2;
    const oy = Math.cos(ang) * rad;
    const oz = Math.sin(ang) * rad;
    const plot = createGardenPlot(body, s.x, s.y + oy, s.z + oz, xCenter);
    if (plot.length > 0) {
      colony.gardenQueue.push(...plot);
      for (const c of pathCellsBetween(
        body,
        s.x,
        s.y,
        s.z,
        s.x,
        s.y + oy,
        s.z + oz,
        xCenter,
      )) {
        colony.pathQueue.push(c);
      }
      changed = true;
    }
  }

  // Extra hut sites as the colony grows
  if (colony.huts.length < colony.hutGoal) {
    const ang = colony.huts.length * 1.9;
    const rad = 11 + colony.huts.length;
    const oy = Math.cos(ang) * rad;
    const oz = Math.sin(ang) * rad;
    colony.huts.push(
      createHutSite(
        body,
        s.x,
        s.y + oy,
        s.z + oz,
        xCenter,
        (colony.huts.length % 4) as 0 | 1 | 2 | 3,
      ),
    );
    for (const c of pathCellsBetween(
      body,
      s.x,
      s.y,
      s.z,
      s.x,
      s.y + oy,
      s.z + oz,
      xCenter,
    )) {
      colony.pathQueue.push(c);
    }
    changed = true;
  }

  const doneHuts = colony.huts.filter((h) => h.done);
  if (doneHuts.length >= 2 && colony.homePhase % 3 === 0) {
    for (let i = 0; i < doneHuts.length; i++) {
      const a = doneHuts[i]!;
      const b = doneHuts[(i + 1) % doneHuts.length]!;
      for (const c of pathCellsBetween(
        body,
        a.cx,
        a.cy,
        a.cz,
        b.cx,
        b.cy,
        b.cz,
        xCenter,
      )) {
        colony.pathQueue.push(c);
      }
    }
    changed = true;
  }

  if (changed) colony.homePhase++;
  return changed;
}

export function refreshWaterTotal(colony: ColonyState): void {
  colony.waterTotal = colony.cisterns.reduce((a, c) => a + c.water, 0);
}

/** Soft cap so passive food doesn't trivialize foraging forever. */
const FOOD_SOFT_CAP = 250;

export interface IdleTickResult {
  /** Food produced by planted beds this tick (integer part deposited). */
  foodGrown: number;
  /** Non-null when the colony just tiered up — flash it. */
  tierUp: number | null;
  /** Seeds milled from excess food. */
  seedsMilled: number;
  /** New garden plots opened from seed spend. */
  plotsSeeded: number;
  /** Hut upgrades queued. */
  upgradesQueued: number;
}

/**
 * The idle-game heartbeat: gardens grow food, excess food mills into seeds,
 * seeds open new plots, finished huts upgrade when wood is plentiful, and
 * goals escalate so work never runs dry.
 */
export function tickColonyIdle(
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
  dt: number,
): IdleTickResult {
  // Passive food from planted crop beds (~1 food per bed per ~12s — visible while watching).
  let foodGrown = 0;
  if (colony.bedsPlanted > 0 && colony.stockpile.food < FOOD_SOFT_CAP) {
    colony.gardenClock += colony.bedsPlanted * 0.085 * dt;
    if (colony.gardenClock >= 1) {
      foodGrown = Math.floor(colony.gardenClock);
      colony.gardenClock -= foodGrown;
      colony.stockpile.food = Math.min(
        FOOD_SOFT_CAP,
        colony.stockpile.food + foodGrown,
      );
    }
  }

  // Excess food → seeds (keeps gardens compounding past the soft cap)
  let seedsMilled = 0;
  if (colony.stockpile.food > 80) {
    const tries = Math.min(3, Math.floor((colony.stockpile.food - 80) / 20));
    for (let i = 0; i < tries; i++) {
      seedsMilled += convertFoodToSeeds(colony.stockpile, 8);
    }
  }

  // Spend seeds on new garden plots when the queue is thin
  let plotsSeeded = 0;
  while (
    colony.stockpile.seeds >= 2 &&
    colony.gardenQueue.length < 10 &&
    plotsSeeded < 2
  ) {
    if (takeSeeds(colony.stockpile, 2) < 2) break;
    const ang = (colony.homePhase + plotsSeeded) * 1.7;
    const rad = 8 + ((colony.homePhase + plotsSeeded) % 6) * 2;
    const plot = createGardenPlot(
      body,
      colony.stockpile.x,
      colony.stockpile.y + Math.cos(ang) * rad,
      colony.stockpile.z + Math.sin(ang) * rad,
      xCenter,
    );
    if (plot.length === 0) {
      colony.stockpile.seeds += 2; // refund
      break;
    }
    colony.gardenQueue.push(...plot);
    plotsSeeded++;
    colony.gardenGoal = Math.max(
      colony.gardenGoal,
      Math.ceil(colony.gardenQueue.length / 10) + colony.bedsPlanted / 10,
    );
  }

  // Queue hut upgrades when wood is plentiful and base huts stand
  let upgradesQueued = 0;
  if (colony.stockpile.wood >= 6) {
    for (const h of colony.huts) {
      if (upgradesQueued >= 1) break;
      if (h.done && !h.upgrading && h.level < 3 && colony.stockpile.wood >= 6) {
        if (enqueueHutUpgrade(h, body, xCenter)) {
          colony.stockpile.wood -= 4;
          upgradesQueued++;
        }
      }
    }
  }

  let tierUp: number | null = null;
  if (readyToTierUp(colony)) {
    colony.tier++;
    tierUp = colony.tier;
    colony.hutGoal += 2;
    colony.gardenGoal += 3;
    colony.cisternGoal += 1;
    colony.plazaRadiusGoal += 4;
    colony.mineRadiusGoal += 5;
    expandHomePlan(colony, body, xCenter);
    expandHomePlan(colony, body, xCenter);
  }

  return { foodGrown, tierUp, seedsMilled, plotsSeeded, upgradesQueued };
}

function readyToTierUp(colony: ColonyState): boolean {
  const bedsGoal = Math.max(4, colony.gardenGoal);
  return (
    totalWorkLeft(colony) < 6 &&
    colony.huts.length >= colony.hutGoal &&
    colony.huts.every((h) => h.done) &&
    colony.cisterns.length >= colony.cisternGoal &&
    colony.plazaRadius >= colony.plazaRadiusGoal &&
    colony.mineRadius >= colony.mineRadiusGoal &&
    colony.bedsPlanted >= bedsGoal
  );
}

export function pourWaterIntoCisterns(colony: ColonyState, liters: number): number {
  let left = liters;
  for (const c of colony.cisterns) {
    if (left <= 0) break;
    const space = c.capacity - c.water;
    const take = Math.min(space, left);
    c.water += take;
    left -= take;
  }
  refreshWaterTotal(colony);
  return liters - left;
}

export function ensureCistern(
  colony: ColonyState,
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  xCenter: number,
): CisternSite | null {
  if (colony.cisterns.length >= colony.cisternGoal) return null;
  const site = digCisternAt(body, x, y, z, xCenter);
  colony.cisterns.push(site);
  refreshWaterTotal(colony);
  return site;
}

export function unfinishedHut(colony: ColonyState): HutSite | null {
  return colony.huts.find((h) => !h.done && h.queue.length > 0) ?? null;
}

export function totalWorkLeft(colony: ColonyState): number {
  const hutCells = colony.huts.reduce(
    (a, h) => a + (h.done ? 0 : h.queue.length),
    0,
  );
  return (
    colony.pathQueue.length +
    colony.plazaQueue.length +
    colony.gardenQueue.length +
    colony.mineQueue.length +
    hutCells +
    Math.max(0, colony.cisternGoal - colony.cisterns.length)
  );
}

export function colonyJobPressure(colony: ColonyState): {
  needFood: number;
  needPaths: number;
  needHuts: number;
  needCistern: number;
  needPlaza: number;
  needGarden: number;
  needMine: number;
  needGather: number;
  needWood: number;
  needUpgrade: number;
} {
  const unfinishedHuts = colony.huts.filter((h) => !h.done && h.queue.length > 0)
    .length;
  const hutWork = unfinishedHuts > 0 ? unfinishedHuts : 0;
  const upgradeSites = colony.huts.filter(
    (h) => h.upgrading || (!h.done && h.level >= 1 && h.queue.length > 0 && h.upgrading),
  ).length;
  const upgradable =
    colony.huts.filter((h) => h.done && !h.upgrading && h.level < 3).length > 0 &&
    colony.stockpile.wood >= 4
      ? 0.4
      : upgradeSites > 0
        ? 0.55
        : 0;
  return {
    needFood: Math.max(0, 28 - colony.stockpile.food) / 28,
    needPaths: colony.pathQueue.length > 0 ? Math.min(1, 0.2 + colony.pathQueue.length / 40) : 0,
    needHuts:
      hutWork > 0
        ? Math.min(1, 0.35 + hutWork / Math.max(1, colony.hutGoal))
        : colony.huts.filter((h) => !h.done).length > 0
          ? 0.25
          : 0,
    needCistern:
      colony.cisterns.length < colony.cisternGoal
        ? (colony.cisternGoal - colony.cisterns.length) / colony.cisternGoal
        : 0,
    needPlaza: colony.plazaQueue.length > 0 ? Math.min(1, 0.25 + colony.plazaQueue.length / 28) : 0,
    needGarden: colony.gardenQueue.length > 0 ? Math.min(1, 0.25 + colony.gardenQueue.length / 22) : 0,
    needMine: colony.mineQueue.length > 0 ? Math.min(1, 0.3 + colony.mineQueue.length / 30) : 0,
    needGather:
      colony.energy < 55 ? Math.min(1, (55 - colony.energy) / 55) : 0,
    needWood:
      colony.stockpile.wood < 8 && colony.mineQueue.length > 0
        ? Math.min(1, (8 - colony.stockpile.wood) / 8)
        : 0,
    needUpgrade: upgradable,
  };
}
