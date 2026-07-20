/**
 * Tribe utility AI — mine, pave, plaza, garden, build, forage, haul.
 *
 * Same physics as the player: cling on the tuft, swim in air, soft tree pull,
 * jump for gaps. Deliberately NOT an LLM — scored jobs convert the tip into home.
 */

import type { VoxelBodyStore } from '../world/chunkStore';
import { digBlock, harvestFoliage } from '../world/build';
import {
  applyGardenCell,
  completeHutCell,
  nextHutCell,
  pavePathCell,
  type GardenWorkCell,
} from '../world/blueprints';
import { Block, isHarvestable } from '../world/voxels';
import {
  createColonist,
  sampleDown,
  snapToGround,
  steerToward,
  stepColonist,
  type ColonistState,
} from './colonist';
import {
  colonyJobPressure,
  ensureCistern,
  expandHomePlan,
  totalWorkLeft,
  unfinishedHut,
  type ColonyState,
} from './colonyPlan';
import type { FireField } from './fire';
import type { Pond } from './ponds';
import { scoopWaterToInventory, tryCapturePond } from './ponds';
import { createRng, type Rng } from './rng';
import { nearestActiveMote, tryCollectMote, type EnergyMote } from './motes';
import {
  depositBark,
  depositFood,
  depositWood,
  takeBark,
  takeFood,
  takeWood,
} from './resources';

export type JobKind =
  | 'idle'
  | 'forage'
  | 'haul'
  | 'eat'
  | 'pave'
  | 'plaza'
  | 'garden'
  | 'build'
  | 'cistern'
  | 'firefight'
  | 'waterhaul'
  | 'mine'
  | 'gather';

export interface TribeContext {
  fire?: FireField;
  ponds?: Pond[];
  motes?: EnergyMote[];
  forageMul?: number;
  hungerMul?: number;
  /** Live job roster — used to balance labor across big queues. */
  jobCounts?: Partial<Record<JobKind, number>>;
}

export interface Tribesperson {
  id: number;
  name: string;
  role: string;
  body: ColonistState;
  hunger: number;
  carryingFood: number;
  carryingWater: number;
  job: JobKind;
  target: { x: number; y: number; z: number } | null;
  harvestCell: { x: number; y: number; z: number } | null;
  workCell: { x: number; y: number; z: number } | null;
  gardenCell: GardenWorkCell | null;
  /** Short flavor line for HUD. */
  intent: string;
  color: number;
  stuckTimer: number;
  jumpCooldown: number;
  lastX: number;
  lastY: number;
  lastZ: number;
  /** Prefer chaining the same craft for a bit (faster home conversion). */
  streak: number;
  lastCraft: JobKind | null;
  /** Cumulative craft mastery — biases future job picks. */
  mastery: Partial<Record<JobKind, number>>;
}

const NAMES = [
  'Marr', 'Ili', 'Saff', 'Torun', 'Nela', 'Vesk', 'Orin', 'Kesh', 'Rill', 'Pava',
];
const ROLES = [
  'Hunter',
  'Builder',
  'Gardener',
  'Paver',
  'Miner',
  'Grad',
  'Builder',
  'Gardener',
  'Miner',
  'Paver',
];
const COLORS = [
  0x7ec8e3, 0xe39a7e, 0xa7e37e, 0xe3d27e, 0xc49be3, 0x7ee3c4, 0xe37e9a, 0x9ab0e3,
  0xe3a07e, 0x7eb0e3,
];

const ROLE_BIAS: Record<string, Partial<Record<JobKind, number>>> = {
  Hunter: { forage: 1.5, haul: 1.1, firefight: 1.1, mine: 0.9 },
  Builder: { build: 1.8, cistern: 1.2, plaza: 1.15, pave: 1.0, firefight: 1.3, mine: 1.0 },
  Paver: { pave: 1.7, plaza: 1.65, garden: 0.9, firefight: 1.2, mine: 1.1 },
  Gardener: { garden: 1.9, forage: 1.1, plaza: 1.0, waterhaul: 1.2, mine: 0.85, gather: 1.15 },
  Miner: { mine: 2.0, plaza: 1.2, pave: 1.1, forage: 1.0, build: 0.9, gather: 0.85 },
  Cook: { haul: 1.3, eat: 1.2, forage: 1.1, garden: 1.05, waterhaul: 1.15 },
  Grad: {
    build: 1.3,
    cistern: 1.25,
    plaza: 1.2,
    garden: 1.15,
    mine: 1.25,
    gather: 1.2,
    firefight: 1.4,
    waterhaul: 1.3,
  },
};

function shouldYieldCraft(
  p: Tribesperson,
  colony: ColonyState,
  ctx: TribeContext,
): boolean {
  if (p.streak < 3) return false;
  const mineQ = colony.mineQueue.length;
  const pathQ = colony.pathQueue.length;
  const plazaQ = colony.plazaQueue.length;
  const gardenQ = colony.gardenQueue.length;
  const hutQ = colony.huts.reduce(
    (a, h) => a + (h.done ? 0 : h.queue.length),
    0,
  );
  const myQ =
    p.job === 'mine'
      ? mineQ
      : p.job === 'pave'
        ? pathQ
        : p.job === 'plaza'
          ? plazaQ
          : p.job === 'garden'
            ? gardenQ
            : p.job === 'build'
              ? hutQ
              : 9999;
  const biggest = Math.max(mineQ, pathQ, plazaQ, gardenQ, hutQ);
  if (biggest < 20) return false;
  // Yield if another backlog is 2.5× yours and you already have company on this job
  if (biggest < myQ * 2.5) return false;
  const peers = ctx.jobCounts?.[p.job] ?? 1;
  return peers >= 2;
}

function laborPenalty(job: JobKind, ctx: TribeContext): number {
  const n = ctx.jobCounts?.[job] ?? 0;
  // Each peer already on this job softens its appeal — spreads the crew
  return 1 / (1 + n * 0.85);
}

function backlogBoost(queueLen: number): number {
  // Big queues shout louder so plaza/path aren't starved by mining
  return Math.min(1.6, 0.25 + queueLen / 50);
}

function bumpMastery(p: Tribesperson, job: JobKind): void {
  p.mastery[job] = Math.min(20, (p.mastery[job] ?? 0) + 1);
}

function craftStreakCap(colony: ColonyState, base: number): number {
  return base + (colony.energy > 25 ? 4 : colony.energy > 12 ? 2 : 0);
}

function spendCraftBoost(colony: ColonyState, rng: Rng): boolean {
  if (colony.energy < 6 || rng() > 0.42) return false;
  colony.energy -= 0.8;
  return true;
}

export function createTribe(
  spawn: { x: number; y: number; z: number },
  count: number,
  seed: string,
): Tribesperson[] {
  const rng = createRng(seed + '-tribe');
  const tribe: Tribesperson[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const rad = 1.5 + rng() * 2;
    tribe.push({
      id: i + 1,
      name: NAMES[i % NAMES.length]!,
      role: ROLES[i % ROLES.length]!,
      body: createColonist(
        spawn.x,
        spawn.y + Math.cos(angle) * rad,
        spawn.z + Math.sin(angle) * rad,
      ),
      hunger: 60 + rng() * 30,
      carryingFood: 0,
      carryingWater: 0,
      job: 'idle',
      target: null,
      harvestCell: null,
      workCell: null,
      gardenCell: null,
      intent: 'watching the sky',
      color: COLORS[i % COLORS.length]!,
      stuckTimer: 0,
      jumpCooldown: 0,
      lastX: spawn.x,
      lastY: spawn.y,
      lastZ: spawn.z,
      streak: 0,
      lastCraft: null,
      mastery: {},
    });
  }
  return tribe;
}

export function kickstartTribeJobs(
  tribe: Tribesperson[],
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
): void {
  for (let i = 0; i < tribe.length; i++) {
    const p = tribe[i]!;
    pickJob(p, body, colony, xCenter, createRng(`kick-${i}`));
  }
}

/** Two beds per finished hut level, plus a founding crew of twelve. */
export function tribeCapacity(colony: ColonyState): number {
  const beds = colony.huts.reduce(
    (a, h) => a + (h.done ? 2 * h.level : h.queue.length > 0 ? 1 : 0),
    0,
  );
  return 12 + beds;
}

/** Deterministic member factory — name/role/color derive from id. */
export function createTribespersonAt(
  id: number,
  x: number,
  y: number,
  z: number,
): Tribesperson {
  return {
    id,
    name:
      NAMES[id % NAMES.length]! +
      (id >= NAMES.length ? `-${Math.floor(id / NAMES.length)}` : ''),
    role: ROLES[id % ROLES.length]!,
    body: createColonist(x, y, z),
    hunger: 80,
    carryingFood: 0,
    carryingWater: 0,
    job: 'idle',
    target: null,
    harvestCell: null,
    workCell: null,
    gardenCell: null,
    intent: 'a newcomer, fresh off the trunk',
    color: COLORS[id % COLORS.length]!,
    stuckTimer: 0,
    jumpCooldown: 0,
    lastX: x,
    lastY: y,
    lastZ: z,
    streak: 0,
    lastCraft: null,
    mastery: {},
  };
}

/**
 * Idle-game growth: food surplus + finished huts attract newcomers.
 * Returns the new tribesperson (caller adds a mesh), or null.
 */
export function tryGrowTribe(
  tribe: Tribesperson[],
  colony: ColonyState,
  body: VoxelBodyStore,
  xCenter: number,
  rng: Rng,
): Tribesperson | null {
  if (tribe.length >= tribeCapacity(colony)) return null;
  if (colony.stockpile.food < 30) return null;
  const homes = colony.huts.filter((h) => h.done);
  if (homes.length === 0) return null;

  colony.stockpile.food -= 12;
  const home = homes[Math.floor(rng() * homes.length)]!;
  const id = tribe.reduce((a, t) => Math.max(a, t.id), 0) + 1;
  const p = createTribespersonAt(
    id,
    home.cx,
    home.cy + (rng() - 0.5) * 3,
    home.cz + (rng() - 0.5) * 3,
  );
  snapToGround(p.body, body, xCenter, 5);
  tribe.push(p);
  return p;
}

export function stepTribesperson(
  p: Tribesperson,
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  dt: number,
  rng: Rng,
  ctx: TribeContext = {},
): void {
  // Soft land only — same physics layer as player (no hard yank while swimming)
  if (
    !p.body.onGround &&
    p.body.jumpLock <= 0 &&
    p.body.mode === 'freefall'
  ) {
    const down = sampleDown(p.body.x, xCenter);
    const falling =
      p.body.vx * down.dx + p.body.vy * down.dy + p.body.vz * down.dz > 0.35;
    if (falling) snapToGround(p.body, body, xCenter, 1.6);
  }

  const hungerMul = ctx.hungerMul ?? 1;
  p.hunger = Math.max(0, p.hunger - dt * 0.95 * hungerMul);
  if (p.jumpCooldown > 0) p.jumpCooldown = Math.max(0, p.jumpCooldown - dt);

  // Stuck → warp to the work stand, then re-cling (don't abandon craft so easily)
  const moved = Math.hypot(
    p.body.x - p.lastX,
    p.body.y - p.lastY,
    p.body.z - p.lastZ,
  );
  if (p.target && moved < 0.04) {
    p.stuckTimer += dt;
    if (p.stuckTimer > 1.1) {
      const craft =
        p.job === 'mine' ||
        p.job === 'pave' ||
        p.job === 'plaza' ||
        p.job === 'garden' ||
        p.job === 'build';
      if (craft && p.target) {
        p.body.x = p.target.x;
        p.body.y = p.target.y;
        p.body.z = p.target.z;
        p.body.vx = 0;
        p.body.vy = 0;
        p.body.vz = 0;
        snapToGround(p.body, body, xCenter, 3);
        p.stuckTimer = 0;
      } else {
        clearJob(p, colony, body, true);
        p.stuckTimer = 0;
        p.body.y += (rng() - 0.5) * 0.8;
        p.body.z += (rng() - 0.5) * 0.8;
        snapToGround(p.body, body, xCenter, 2);
      }
    }
  } else {
    p.stuckTimer = 0;
  }
  p.lastX = p.body.x;
  p.lastY = p.body.y;
  p.lastZ = p.body.z;

  // Keep feeding conversion work — tip never goes quiet
  if (totalWorkLeft(colony) < 40) {
    expandHomePlan(colony, body, xCenter);
  }

  // Spectate evolution: abandon a craft streak when another queue is starving
  if (
    p.job !== 'idle' &&
    p.job !== 'eat' &&
    p.job !== 'haul' &&
    p.job !== 'firefight' &&
    shouldYieldCraft(p, colony, ctx)
  ) {
    clearJob(p, colony, body, true);
  }

  // Urgent eat
  if (p.hunger < 28) {
    if (p.carryingFood > 0) {
      p.carryingFood -= 1;
      p.hunger = Math.min(100, p.hunger + 30);
      clearJob(p, colony, body);
    } else if (colony.stockpile.food > 0) {
      if (dist(p, colony.stockpile) < 2.2) {
        if (takeFood(colony.stockpile, 1) > 0) {
          p.hunger = Math.min(100, p.hunger + 30);
          clearJob(p, colony, body);
        }
      } else {
        p.job = 'eat';
        p.intent = 'heading to the stockpile to eat';
        p.target = standNear(
          colony.stockpile.x,
          colony.stockpile.y,
          colony.stockpile.z,
          body,
          xCenter,
        );
      }
    }
  }

  // Idle stroll is not a job — cancel it if real work exists
  if (
    p.job === 'idle' &&
    p.target &&
    totalWorkLeft(colony) > 0 &&
    p.intent.includes('stroll')
  ) {
    p.target = null;
  }

  if (p.job === 'idle') {
    pickJob(p, body, colony, xCenter, rng, ctx);
  }

  const arriveR =
    p.job === 'mine' ||
    p.job === 'pave' ||
    p.job === 'plaza' ||
    p.job === 'garden' ||
    p.job === 'build'
      ? 2.35
      : 1.55;
  if (p.target && dist(p, p.target) < arriveR) {
    actAtTarget(p, body, colony, xCenter, rng, ctx);
  }

  if (p.target) {
    const wantJump = shouldJump(p, xCenter);
    if (wantJump) p.jumpCooldown = 0.55;
    const busy =
      p.job === 'mine' ||
      p.job === 'pave' ||
      p.job === 'plaza' ||
      p.job === 'garden' ||
      p.job === 'build' ||
      p.job === 'gather';
    steerToward(p.body, body, p.target, xCenter, dt, {
      speedMul: busy ? 1.2 : 1.0,
      jump: wantJump,
    });
  } else {
    stepColonist(
      p.body,
      body,
      { moveX: 0, moveY: 0, jump: false },
      xCenter,
      dt,
      undefined,
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
    );
  }
}

function shouldJump(p: Tribesperson, xCenter: number): boolean {
  if (!p.target || p.jumpCooldown > 0) return false;
  if (p.stuckTimer > 0.55) return true;
  if (!p.body.onGround && p.body.mode === 'freefall') return false;

  const down = sampleDown(p.body.x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const alongUp =
    (p.target.x - p.body.x) * up.x +
    (p.target.y - p.body.y) * up.y +
    (p.target.z - p.body.z) * up.z;
  if (alongUp > 1.05) return true;

  const planar = Math.hypot(
    p.target.x - p.body.x - alongUp * up.x,
    p.target.y - p.body.y - alongUp * up.y,
    p.target.z - p.body.z - alongUp * up.z,
  );
  // Occasional hop across messy foliage gaps
  if (planar > 2.8 && planar < 7 && p.body.onGround && p.stuckTimer > 0.25) {
    return true;
  }
  return false;
}

function pickJob(
  p: Tribesperson,
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  rng: Rng,
  ctx: TribeContext = {},
): void {
  if (p.carryingFood > 0) {
    p.job = 'haul';
    p.intent = 'hauling leaf-food home';
    p.target = standNear(
      colony.stockpile.x,
      colony.stockpile.y,
      colony.stockpile.z,
      body,
      xCenter,
    );
    return;
  }

  if (p.carryingWater > 0) {
    p.job = 'waterhaul';
    p.intent = 'pouring pond-water into a cistern';
    const c = colony.cisterns[0] ?? colony.stockpile;
    p.target = standNear(c.x, c.y, c.z, body, xCenter);
    return;
  }

  const pressure = colonyJobPressure(colony);
  const bias = ROLE_BIAS[p.role] ?? {};
  const fire = ctx.fire;
  const forageMul = ctx.forageMul ?? 1;
  const masteryOf = (job: JobKind) => 1 + Math.min(0.55, (p.mastery[job] ?? 0) * 0.04);

  type Cand = { job: JobKind; score: number };
  const cands: Cand[] = [];

  // Fire overrides almost everything
  if (fire && fire.size > 0) {
    cands.push({
      job: 'firefight',
      score: (1.2 + fire.size * 0.15) * (bias.firefight ?? 1.1),
    });
  }

  if (pressure.needMine > 0 || pressure.needWood > 0.2) {
    cands.push({
      job: 'mine',
      score:
        (0.35 + backlogBoost(colony.mineQueue.length) + pressure.needWood * 0.4) *
          (bias.mine ?? 1) *
          masteryOf('mine') *
          laborPenalty('mine', ctx),
    });
  }
  // Forage only when stores are actually lean — don't stall the tip conversion
  if (pressure.needFood > 0.35 || p.hunger < 48) {
    cands.push({
      job: 'forage',
      score:
        (0.2 + pressure.needFood * 0.7) *
        (bias.forage ?? 1) *
        forageMul *
        masteryOf('forage') *
        laborPenalty('forage', ctx),
    });
  }
  if (pressure.needPaths > 0) {
    cands.push({
      job: 'pave',
      score:
        (0.55 + backlogBoost(colony.pathQueue.length)) *
          (bias.pave ?? 1) *
          masteryOf('pave') *
          laborPenalty('pave', ctx) +
        0.15,
    });
  }
  if (pressure.needPlaza > 0) {
    cands.push({
      job: 'plaza',
      score:
        (0.6 + backlogBoost(colony.plazaQueue.length)) *
          (bias.plaza ?? 1) *
          masteryOf('plaza') *
          laborPenalty('plaza', ctx) +
        0.2,
    });
  }
  if (pressure.needGarden > 0) {
    cands.push({
      job: 'garden',
      score:
        (0.65 + backlogBoost(colony.gardenQueue.length) + (colony.bedsPlanted < 8 ? 0.4 : 0)) *
          (bias.garden ?? 1) *
          masteryOf('garden') *
          laborPenalty('garden', ctx) +
        0.2,
    });
  }
  if (pressure.needHuts > 0 || pressure.needUpgrade > 0) {
    cands.push({
      job: 'build',
      score:
        (0.7 + pressure.needHuts + pressure.needUpgrade * 0.6) *
          (bias.build ?? 1) *
          masteryOf('build') *
          laborPenalty('build', ctx) +
        0.35,
    });
  }
  if (pressure.needGather > 0.15 && ctx.motes?.some((m) => m.alive)) {
    cands.push({
      job: 'gather',
      score:
        (0.35 + pressure.needGather) *
        (bias.gather ?? 1) *
        masteryOf('gather') *
        laborPenalty('gather', ctx),
    });
  }
  if (pressure.needCistern > 0 && colony.stockpile.food > 4) {
    cands.push({
      job: 'cistern',
      score:
        (0.22 + pressure.needCistern) *
        (bias.cistern ?? 1) *
        laborPenalty('cistern', ctx),
    });
  }
  // Haul water from tethered ponds when cisterns thirsty
  if (
    ctx.ponds &&
    colony.cisterns.length > 0 &&
    colony.waterTotal < colony.cisterns.reduce((a, c) => a + c.capacity, 0) * 0.5
  ) {
    const tethered = ctx.ponds.some((pond) => pond.alive && pond.tethered);
    if (tethered) {
      cands.push({
        job: 'waterhaul',
        score: (0.45 + (1 - colony.waterTotal / 40)) * (bias.waterhaul ?? 1),
      });
    }
  }

  // Streak: keep converting — but break early if labor is unbalanced
  if (p.lastCraft && p.streak > 0 && p.streak < 10 && !(fire && fire.size > 3)) {
    if (
      !shouldYieldCraft({ ...p, job: p.lastCraft, streak: p.streak }, colony, ctx) &&
      cands.some((c) => c.job === p.lastCraft)
    ) {
      if (tryAssignJob(p, p.lastCraft, body, colony, xCenter, rng, ctx)) return;
    }
    p.streak = 0;
    p.lastCraft = null;
  }

  if (cands.length === 0) {
    // Idle hands still earn: forage a little, chase motes, or stroll.
    if (
      colony.stockpile.food < 220 &&
      tryAssignJob(p, 'forage', body, colony, xCenter, rng, ctx)
    ) {
      p.intent = 'gathering leaf-food (no queue work)';
      return;
    }
    if (
      ctx.motes?.some((m) => m.alive) &&
      tryAssignJob(p, 'gather', body, colony, xCenter, rng, ctx)
    ) {
      return;
    }
    // Rare idle stroll only when there is truly nothing to do
    if (totalWorkLeft(colony) === 0 && rng() < 0.15) {
      const ang = rng() * Math.PI * 2;
      const rad = 2 + rng() * 5;
      p.job = 'idle';
      p.intent = 'strolling the home pad';
      p.target = standNear(
        colony.stockpile.x,
        colony.stockpile.y + Math.cos(ang) * rad,
        colony.stockpile.z + Math.sin(ang) * rad,
        body,
        xCenter,
      );
    }
    return;
  }

  cands.sort((a, b) => b.score - a.score);
  for (let i = 0; i < cands.length; i++) {
    const choice = cands[i]!;
    // Small chance to take 2nd pick for variety — but never skip firefight #1
    if (i === 0 && cands.length > 1 && rng() < 0.18 && choice.job !== 'firefight') {
      if (tryAssignJob(p, cands[1]!.job, body, colony, xCenter, rng, ctx)) return;
    }
    if (tryAssignJob(p, choice.job, body, colony, xCenter, rng, ctx)) return;
  }
}

function tryAssignJob(
  p: Tribesperson,
  job: JobKind,
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  rng: Rng,
  ctx: TribeContext = {},
): boolean {
  assignJob(p, job, body, colony, xCenter, rng, ctx);
  return p.job === job && p.target !== null;
}

function assignJob(
  p: Tribesperson,
  job: JobKind,
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  rng: Rng,
  ctx: TribeContext = {},
): void {
  p.harvestCell = null;
  p.workCell = null;
  p.gardenCell = null;

  if (job === 'firefight' && ctx.fire) {
    const cell = ctx.fire.nearest(p.body.x, p.body.y, p.body.z);
    if (!cell) return;
    p.job = 'firefight';
    p.intent = 'fighting the tuft fire';
    p.workCell = cell;
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    p.streak = 0;
    p.lastCraft = null;
    return;
  }

  if (job === 'waterhaul' && ctx.ponds) {
    const pond = ctx.ponds.find((q) => q.alive && q.tethered);
    if (!pond) return;
    p.job = 'waterhaul';
    p.intent = 'scooping tethered pond water';
    p.target = standNear(pond.state.x, pond.state.y, pond.state.z, body, xCenter);
    p.streak = 0;
    p.lastCraft = null;
    return;
  }

  if (job === 'forage') {
    const leaf = findForageSpot(
      body,
      p.body.x,
      p.body.y,
      p.body.z,
      xCenter,
      40,
      colony,
    );
    if (!leaf) return;
    p.job = 'forage';
    p.intent = 'gathering leaf-food';
    p.harvestCell = leaf.cell;
    p.target = leaf.stand;
    p.streak = 0;
    p.lastCraft = null;
    return;
  }

  if (job === 'gather' && ctx.motes) {
    const m = nearestActiveMote(ctx.motes, p.body.x, p.body.y, p.body.z, 32);
    if (!m) return;
    p.job = 'gather';
    p.lastCraft = 'gather';
    p.intent = m.lodged ? 'harvesting lodged sky-motes' : 'chasing branch energy';
    p.target = standNear(m.state.x, m.state.y, m.state.z, body, xCenter);
    return;
  }

  if (job === 'mine') {
    pruneDeadMineCells(colony, body);
    const cell = nearestQueued(colony.mineQueue, p);
    if (!cell) return;
    popQueued(colony.mineQueue, cell); // claim — others won't pile on
    p.job = 'mine';
    p.lastCraft = 'mine';
    p.intent = 'clearing wild canopy';
    p.workCell = cell;
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    return;
  }

  if (job === 'pave') {
    const cell = nearestQueued(colony.pathQueue, p);
    if (!cell) return;
    popQueued(colony.pathQueue, cell);
    p.job = 'pave';
    p.lastCraft = 'pave';
    p.intent = 'laying a bark path';
    p.workCell = cell;
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    return;
  }

  if (job === 'plaza') {
    const cell = nearestQueued(colony.plazaQueue, p);
    if (!cell) return;
    popQueued(colony.plazaQueue, cell);
    p.job = 'plaza';
    p.lastCraft = 'plaza';
    p.intent = 'smoothing the home plaza';
    p.workCell = cell;
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    return;
  }

  if (job === 'garden') {
    const cell = nearestGarden(colony.gardenQueue, p);
    if (!cell) return;
    popGarden(colony.gardenQueue, cell);
    p.job = 'garden';
    p.lastCraft = 'garden';
    p.intent =
      cell.kind === 'bed'
        ? 'tending a leaf bed'
        : cell.kind === 'post'
          ? 'setting a garden post'
          : 'edging a garden plot';
    p.gardenCell = cell;
    p.workCell = { x: cell.x, y: cell.y, z: cell.z };
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    return;
  }

  if (job === 'build') {
    const hut = unfinishedHut(colony);
    const cell = hut ? nextHutCell(hut) : null;
    if (!hut || !cell) return;
    p.job = 'build';
    p.lastCraft = 'build';
    p.intent = 'raising a hut wall';
    p.workCell = cell;
    p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
    return;
  }

  if (job === 'cistern') {
    const ang = rng() * Math.PI * 2;
    const rad = 7 + rng() * 5;
    const ty = colony.stockpile.y + Math.cos(ang) * rad;
    const tz = colony.stockpile.z + Math.sin(ang) * rad;
    p.job = 'cistern';
    p.intent = 'digging a cistern for sky-water';
    p.workCell = {
      x: Math.floor(colony.stockpile.x),
      y: Math.floor(ty),
      z: Math.floor(tz),
    };
    p.target = standNear(colony.stockpile.x, ty, tz, body, xCenter);
    p.streak = 0;
    p.lastCraft = null;
    return;
  }
}

function actAtTarget(
  p: Tribesperson,
  body: VoxelBodyStore,
  colony: ColonyState,
  xCenter: number,
  rng: Rng,
  ctx: TribeContext = {},
): void {
  if (p.job === 'firefight' && ctx.fire && p.workCell) {
    const ok = ctx.fire.extinguish(body, p.workCell.x, p.workCell.y, p.workCell.z);
    if (ok) {
      p.intent = 'dousing flames';
      p.streak++;
    }
    const next = ctx.fire.nearest(p.body.x, p.body.y, p.body.z);
    if (next && p.streak < 12) {
      p.workCell = next;
      p.target = standNear(next.x, next.y, next.z, body, xCenter);
      return;
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'waterhaul') {
    if (p.carryingWater > 0) {
      let left = p.carryingWater;
      for (const c of colony.cisterns) {
        if (left <= 0) break;
        const space = c.capacity - c.water;
        const take = Math.min(space, left);
        c.water += take;
        left -= take;
      }
      p.carryingWater = left;
      colony.waterTotal = colony.cisterns.reduce((a, c) => a + c.water, 0);
      clearJob(p, colony, body);
      return;
    }
    if (ctx.ponds) {
      const bag = scoopWaterToInventory(
        ctx.ponds,
        p.body.x,
        p.body.y,
        p.body.z,
        8,
        16,
      );
      if (bag.taken > 0) {
        p.carryingWater += bag.taken;
        p.intent = 'pouring pond-water into a cistern';
        const c = colony.cisterns[0] ?? colony.stockpile;
        p.target = standNear(c.x, c.y, c.z, body, xCenter);
        return;
      }
      // tryCapture also works for cistern pour directly
      const poured = tryCapturePond(ctx.ponds, colony, p.body.x, p.body.y, p.body.z);
      if (poured.liters > 0) {
        clearJob(p, colony, body);
        return;
      }
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'forage' && p.harvestCell) {
    const r = harvestFoliage(
      body,
      p.harvestCell.x,
      p.harvestCell.y,
      p.harvestCell.z,
    );
    if (r.ok) {
      const mul = ctx.forageMul ?? 1;
      const gained = (r.foodGained ?? 1) * (mul >= 0.7 || rng() < mul ? 1 : 0);
      p.carryingFood += gained > 0 ? gained : 0;
      if (gained === 0) p.intent = 'lean pickings in thin air';
    }
    p.job = 'haul';
    p.intent = 'hauling leaf-food home';
    p.harvestCell = null;
    p.target = standNear(
      colony.stockpile.x,
      colony.stockpile.y,
      colony.stockpile.z,
      body,
      xCenter,
    );
    return;
  }

  if (p.job === 'haul') {
    if (p.carryingFood > 0) {
      depositFood(colony.stockpile, p.carryingFood);
      p.carryingFood = 0;
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'eat') {
    if (takeFood(colony.stockpile, 1) > 0) {
      p.hunger = Math.min(100, p.hunger + 30);
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'gather' && ctx.motes) {
    const got = tryCollectMote(ctx.motes, p.body.x, p.body.y, p.body.z, 6);
    if (got.energy > 0) {
      colony.energy += got.energy;
      p.intent = 'banked sky-mote energy';
      bumpMastery(p, 'gather');
    }
    p.streak++;
    const next = nearestActiveMote(ctx.motes, p.body.x, p.body.y, p.body.z, 24);
    if (next && p.streak < 10) {
      p.target = standNear(next.state.x, next.state.y, next.state.z, body, xCenter);
      p.intent = next.lodged ? 'harvesting lodged sky-motes' : 'chasing branch energy';
      return;
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'mine' && p.workCell) {
    // Batch clear — watching should show the canopy peel back
    let mined = 0;
    let cell = p.workCell;
    while (cell && mined < 3) {
      const dug = digBlock(body, cell.x, cell.y, cell.z);
      if (dug.ok && (dug.foodGained ?? 0) > 0) {
        p.carryingFood += dug.foodGained ?? 0;
      }
      if (dug.ok && dug.block === Block.Bark) depositBark(colony.stockpile, 1);
      if (dug.ok && dug.block === Block.Wood) depositWood(colony.stockpile, 1);
      if (dug.ok && dug.block === Block.Foliage) {
        depositBark(colony.stockpile, 1);
        if (rng() < 0.22) depositWood(colony.stockpile, 1);
      }
      mined++;
      p.streak++;
      pruneDeadMineCells(colony, body);
      const next = nearestQueued(colony.mineQueue, p);
      if (!next || dist(p, next) >= 5) break;
      popQueued(colony.mineQueue, next);
      cell = next;
      p.workCell = next;
    }
    if (spendCraftBoost(colony, rng)) {
      const extra = nearestQueued(colony.mineQueue, p);
      if (extra && dist(p, extra) < 5) {
        popQueued(colony.mineQueue, extra);
        digBlock(body, extra.x, extra.y, extra.z);
      }
    }
    bumpMastery(p, 'mine');
    // Haul leaf-food once arms are full — then back to clearing
    if (p.carryingFood >= 4) {
      p.job = 'haul';
      p.intent = 'hauling mined leaf-food home';
      p.workCell = null;
      p.target = standNear(
        colony.stockpile.x,
        colony.stockpile.y,
        colony.stockpile.z,
        body,
        xCenter,
      );
      return;
    }
    const next = nearestQueued(colony.mineQueue, p);
    if (next && dist(p, next) < 8 && p.streak < craftStreakCap(colony, 14)) {
      popQueued(colony.mineQueue, next);
      p.workCell = next;
      p.target = standNear(next.x, next.y, next.z, body, xCenter);
      p.intent = 'clearing wild canopy';
      return;
    }
    p.workCell = null;
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'pave' && p.workCell) {
    let cell = p.workCell;
    let n = 0;
    while (cell && n < 4) {
      if (colony.stockpile.bark > 0) takeBark(colony.stockpile, 1);
      pavePathCell(body, cell.x, cell.y, cell.z);
      n++;
      p.streak++;
      const next = nearestQueued(colony.pathQueue, p);
      if (!next || dist(p, next) >= 4.5) break;
      popQueued(colony.pathQueue, next);
      cell = next;
      p.workCell = next;
    }
    bumpMastery(p, 'pave');
    const next = nearestQueued(colony.pathQueue, p);
    if (next && dist(p, next) < 7 && p.streak < 16) {
      popQueued(colony.pathQueue, next);
      p.workCell = next;
      p.target = standNear(next.x, next.y, next.z, body, xCenter);
      p.intent = 'laying a bark path';
      return;
    }
    p.workCell = null;
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'plaza' && p.workCell) {
    let cell = p.workCell;
    let n = 0;
    while (cell && n < 4) {
      if (colony.stockpile.bark > 0) takeBark(colony.stockpile, 1);
      pavePathCell(body, cell.x, cell.y, cell.z);
      n++;
      p.streak++;
      const next = nearestQueued(colony.plazaQueue, p);
      if (!next || dist(p, next) >= 4.5) break;
      popQueued(colony.plazaQueue, next);
      cell = next;
      p.workCell = next;
    }
    bumpMastery(p, 'plaza');
    const next = nearestQueued(colony.plazaQueue, p);
    if (next && dist(p, next) < 7 && p.streak < 18) {
      popQueued(colony.plazaQueue, next);
      p.workCell = next;
      p.target = standNear(next.x, next.y, next.z, body, xCenter);
      p.intent = 'smoothing the home plaza';
      return;
    }
    p.workCell = null;
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'garden' && p.gardenCell) {
    let cell = p.gardenCell;
    let n = 0;
    while (cell && n < 3) {
      const applied = applyGardenCell(body, cell);
      if (applied && cell.kind === 'bed') colony.bedsPlanted++;
      if (applied && cell.kind === 'post') depositWood(colony.stockpile, 1);
      n++;
      p.streak++;
      const next = nearestGarden(colony.gardenQueue, p);
      if (!next || dist(p, next) >= 4.5) break;
      popGarden(colony.gardenQueue, next);
      cell = next;
      p.gardenCell = next;
      p.workCell = { x: next.x, y: next.y, z: next.z };
    }
    bumpMastery(p, 'garden');
    const next = nearestGarden(colony.gardenQueue, p);
    if (next && dist(p, next) < 7 && p.streak < 16) {
      popGarden(colony.gardenQueue, next);
      p.gardenCell = next;
      p.workCell = { x: next.x, y: next.y, z: next.z };
      p.target = standNear(next.x, next.y, next.z, body, xCenter);
      p.intent =
        next.kind === 'bed' ? 'tending a leaf bed' : 'edging a garden plot';
      return;
    }
    p.gardenCell = null;
    p.workCell = null;
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'build') {
    const hut = unfinishedHut(colony);
    if (hut) {
      const wasUpgrading = hut.upgrading;
      const prevLevel = hut.level;
      // Batch a few wall cells per arrival so huts rise while you watch
      for (let i = 0; i < 3 && hut.queue.length > 0; i++) {
        if (colony.stockpile.wood > 0) takeWood(colony.stockpile, 1);
        completeHutCell(hut, body);
        p.streak++;
      }
      bumpMastery(p, 'build');
      if (hut.done && wasUpgrading && hut.level > prevLevel) {
        p.intent = `finished a level-${hut.level} hut loft`;
        clearJob(p, colony, body);
        return;
      }
      const cell = nextHutCell(hut);
      if (cell && p.streak < 20) {
        p.workCell = cell;
        p.target = standNear(cell.x, cell.y, cell.z, body, xCenter);
        p.intent = hut.upgrading ? 'raising a hut loft' : 'raising a hut wall';
        return;
      }
    }
    clearJob(p, colony, body);
    return;
  }

  if (p.job === 'cistern' && p.workCell) {
    ensureCistern(
      colony,
      body,
      p.workCell.x,
      p.workCell.y,
      p.workCell.z,
      xCenter,
    );
    clearJob(p, colony, body);
    return;
  }

  clearJob(p, colony, body);
  void rng;
}

function clearJob(
  p: Tribesperson,
  colony: ColonyState,
  body?: VoxelBodyStore,
  resetCraft = false,
): void {
  // Return abandoned claimed cells only if the work is still unfinished
  if (p.job === 'mine' && p.workCell) {
    if (!body || body.get(p.workCell.x, p.workCell.y, p.workCell.z) === Block.Foliage) {
      colony.mineQueue.push(p.workCell);
    }
  } else if ((p.job === 'pave' || p.job === 'plaza') && p.workCell) {
    // If still foliage/air-that-needs-bark — pavePathCell is idempotent; only return if not bark yet
    if (!body || body.get(p.workCell.x, p.workCell.y, p.workCell.z) !== Block.Bark) {
      if (p.job === 'pave') colony.pathQueue.push(p.workCell);
      else colony.plazaQueue.push(p.workCell);
    }
  } else if (p.job === 'garden' && p.gardenCell) {
    colony.gardenQueue.push(p.gardenCell);
  }
  p.job = 'idle';
  p.target = null;
  p.harvestCell = null;
  p.workCell = null;
  p.gardenCell = null;
  p.intent = 'watching the sky';
  if (resetCraft) {
    p.streak = 0;
    p.lastCraft = null;
  }
}

function dist(p: Tribesperson, t: { x: number; y: number; z: number }): number {
  return Math.hypot(p.body.x - t.x, p.body.y - t.y, p.body.z - t.z);
}

function nearestQueued(
  queue: Array<{ x: number; y: number; z: number }>,
  p: Tribesperson,
): { x: number; y: number; z: number } | null {
  if (queue.length === 0) return null;
  let best = queue[0]!;
  let bestD = dist(p, best);
  for (let i = 1; i < queue.length; i++) {
    const c = queue[i]!;
    const d = dist(p, c);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

function nearestGarden(
  queue: GardenWorkCell[],
  p: Tribesperson,
): GardenWorkCell | null {
  if (queue.length === 0) return null;
  // Prefer crop beds so passive food starts while you watch
  let best: GardenWorkCell | null = null;
  let bestScore = Infinity;
  for (const c of queue) {
    const d = dist(p, c);
    const score = d - (c.kind === 'bed' ? 3.5 : c.kind === 'post' ? 1 : 0);
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

function popQueued(
  queue: Array<{ x: number; y: number; z: number }>,
  cell: { x: number; y: number; z: number },
): void {
  const idx = queue.findIndex(
    (c) => c.x === cell.x && c.y === cell.y && c.z === cell.z,
  );
  if (idx >= 0) queue.splice(idx, 1);
}

function pruneDeadMineCells(
  colony: ColonyState,
  body: VoxelBodyStore,
): void {
  if (colony.mineQueue.length === 0) return;
  colony.mineQueue = colony.mineQueue.filter(
    (c) => body.get(c.x, c.y, c.z) === Block.Foliage,
  );
}

function popGarden(queue: GardenWorkCell[], cell: GardenWorkCell): void {
  const idx = queue.findIndex(
    (c) =>
      c.x === cell.x &&
      c.y === cell.y &&
      c.z === cell.z &&
      c.kind === cell.kind,
  );
  if (idx >= 0) queue.splice(idx, 1);
  else queue.shift();
}

function findForageSpot(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  xCenter: number,
  radius: number,
  colony: ColonyState,
): {
  cell: { x: number; y: number; z: number };
  stand: { x: number; y: number; z: number };
} | null {
  const down = sampleDown(x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  const r = Math.ceil(radius);
  let best: {
    cell: { x: number; y: number; z: number };
    stand: { x: number; y: number; z: number };
    d: number;
  } | null = null;

  // Prefer foliage away from the organized plaza (don't eat the gardens)
  const homeY = colony.stockpile.y;
  const homeZ = colony.stockpile.z;

  for (let dy = -r; dy <= r; dy += 2) {
    for (let dz = -r; dz <= r; dz += 2) {
      for (let dx = -4; dx <= 4; dx++) {
        const cx = Math.floor(x) + dx;
        const cy = Math.floor(y) + dy;
        const cz = Math.floor(z) + dz;
        if (!isHarvestable(body.get(cx, cy, cz))) continue;
        const fromHome = Math.hypot(cy - homeY, cz - homeZ);
        if (fromHome < 5) continue; // leave tended beds near pad
        const sx = cx + 0.5 + up.x * 1.1;
        const sy = cy + 0.5 + up.y * 1.1;
        const sz = cz + 0.5 + up.z * 1.1;
        if (body.isSolid(Math.floor(sx), Math.floor(sy), Math.floor(sz))) {
          continue;
        }
        const d = (sx - x) ** 2 + (sy - y) ** 2 + (sz - z) ** 2;
        const score = d < 4 ? d + 40 : d;
        if (!best || score < best.d) {
          best = {
            cell: { x: cx, y: cy, z: cz },
            stand: { x: sx, y: sy, z: sz },
            d: score,
          };
        }
      }
    }
  }
  return best ? { cell: best.cell, stand: best.stand } : null;
}

function standNear(
  x: number,
  y: number,
  z: number,
  body: VoxelBodyStore,
  xCenter: number,
): { x: number; y: number; z: number } {
  const down = sampleDown(x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  let gx = x;
  let gy = y;
  let gz = z;
  for (let i = 0; i < 20; i++) {
    if (
      body.isSolid(
        Math.floor(gx + down.dx),
        Math.floor(gy + down.dy),
        Math.floor(gz + down.dz),
      )
    ) {
      break;
    }
    gx += down.dx * 0.5;
    gy += down.dy * 0.5;
    gz += down.dz * 0.5;
  }
  return {
    x: gx + up.x * 1.0,
    y: gy + up.y * 1.0,
    z: gz + up.z * 1.0,
  };
}

export function tribeStats(tribe: Tribesperson[]): {
  count: number;
  avgHunger: number;
  starving: number;
  foraging: number;
  hauling: number;
  paving: number;
  plaza: number;
  gardening: number;
  building: number;
  cistern: number;
  firefight: number;
  waterhaul: number;
  mining: number;
  gathering: number;
} {
  const counts = {
    count: tribe.length,
    avgHunger: 0,
    starving: 0,
    foraging: 0,
    hauling: 0,
    paving: 0,
    plaza: 0,
    gardening: 0,
    building: 0,
    cistern: 0,
    firefight: 0,
    waterhaul: 0,
    mining: 0,
    gathering: 0,
  };
  let hunger = 0;
  for (const p of tribe) {
    hunger += p.hunger;
    if (p.hunger < 20) counts.starving++;
    if (p.job === 'forage') counts.foraging++;
    if (p.job === 'haul') counts.hauling++;
    if (p.job === 'pave') counts.paving++;
    if (p.job === 'plaza') counts.plaza++;
    if (p.job === 'garden') counts.gardening++;
    if (p.job === 'build') counts.building++;
    if (p.job === 'cistern') counts.cistern++;
    if (p.job === 'firefight') counts.firefight++;
    if (p.job === 'waterhaul') counts.waterhaul++;
    if (p.job === 'mine') counts.mining++;
    if (p.job === 'gather') counts.gathering++;
  }
  counts.avgHunger = tribe.length ? hunger / tribe.length : 0;
  return counts;
}
