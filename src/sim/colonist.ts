/**
 * Body-local colonist capsule controller.
 * Modes: walk (tuft cling) ↔ climb (trunk) ↔ swim (air — soft tree pull + strong thrust).
 *
 * Gravity is layered (see fieldGravity.ts): tidal "down" on the tree, soft mass pull
 * toward the bole when close, and almost-swim control once you leave a surface.
 */

import { tidalGravity, DEFAULT_N } from './cw';
import { feelSurfaceG, sampleField } from './fieldGravity';
import type { VoxelBodyStore } from '../world/chunkStore';
import { walkSpeedOn, type BlockId } from '../world/voxels';

export type LocomotionMode = 'walk' | 'climb' | 'freefall';

export interface ColonistState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  mode: LocomotionMode;
  upX: number;
  upY: number;
  upZ: number;
  onGround: boolean;
  groundBlock: BlockId;
  coyote: number;
  walkPhase: number;
  /** Ignore ground snaps briefly after a jump. */
  jumpLock: number;
}

export interface ColonistInput {
  moveX: number;
  moveY: number;
  jump: boolean;
}

const CAPSULE_RADIUS = 0.28;
/** Distance from voxel center to feet along -down (must be > 0.5 + radius). */
const STAND_FROM_CENTER = 0.5 + CAPSULE_RADIUS + 0.12; // ~0.90
const WALK_SPEED = 7;
const CLIMB_SPEED = 4;
const SWIM_SPEED = 8.5;
const JUMP_SPEED = 8;
const ZERO_G_THRESHOLD = 0.00012;
const ACCEL = 55;
const AIR_ACCEL = 32;
const MAX_FALL = 12;
const AIR_DRAG = 0.55;
const COYOTE_TIME = 0.14;
const GROUND_PROBE = STAND_FROM_CENTER - 0.5 + 0.08;
const JUMP_LOCK = 0.18;

export function createColonist(x: number, y: number, z: number): ColonistState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    mode: 'walk',
    upX: 1,
    upY: 0,
    upZ: 0,
    onGround: false,
    groundBlock: 0,
    coyote: 0,
    walkPhase: 0,
    jumpLock: 0,
  };
}

export function sampleDown(
  localX: number,
  xCenter: number,
  n: number = DEFAULT_N,
): { dx: number; dy: number; dz: number; mag: number; g: number } {
  const g = tidalGravity(localX, xCenter, n);
  const mag = Math.abs(g);
  if (mag < 1e-12) return { dx: 0, dy: 0, dz: 0, mag: 0, g: 0 };
  return { dx: Math.sign(g), dy: 0, dz: 0, mag, g };
}

/** Surface cling strength for HUD / tests (lighter than early Phase 1). */
export function feelGravity(localX: number, xCenter: number, n = DEFAULT_N): number {
  return feelSurfaceG(sampleField(localX, 0, 0, xCenter, n));
}

/**
 * Place feet on the up-face of the nearest solid along tidal down.
 * Clears enough that the capsule does not intersect the floor.
 */
export function snapToGround(
  c: ColonistState,
  body: VoxelBodyStore,
  xCenter: number,
  maxDist = 2.5,
): boolean {
  if (c.jumpLock > 0) return false;
  const down = sampleDown(c.x, xCenter);
  if (down.mag < ZERO_G_THRESHOLD) return false;

  for (let d = 0.15; d <= maxDist; d += 0.1) {
    const px = c.x + down.dx * d;
    const py = c.y + down.dy * d;
    const pz = c.z + down.dz * d;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const iz = Math.floor(pz);
    if (!body.isSolid(ix, iy, iz)) continue;

    c.x = ix + 0.5 - down.dx * STAND_FROM_CENTER;
    c.y = iy + 0.5 - down.dy * STAND_FROM_CENTER;
    c.z = iz + 0.5 - down.dz * STAND_FROM_CENTER;

    const into = c.vx * down.dx + c.vy * down.dy + c.vz * down.dz;
    if (into > 0) {
      c.vx -= into * down.dx;
      c.vy -= into * down.dy;
      c.vz -= into * down.dz;
    }

    c.onGround = true;
    c.coyote = COYOTE_TIME;
    c.groundBlock = body.get(ix, iy, iz);
    c.upX = -down.dx;
    c.upY = -down.dy;
    c.upZ = -down.dz;
    return true;
  }
  return false;
}

export function stepColonist(
  c: ColonistState,
  body: VoxelBodyStore,
  input: ColonistInput,
  xCenter: number,
  dt: number,
  n: number = DEFAULT_N,
  camRight: { x: number; y: number; z: number },
  camForward: { x: number; y: number; z: number },
): void {
  const field = sampleField(c.x, c.y, c.z, xCenter, n);
  const down = {
    dx: field.downX,
    dy: field.downY,
    dz: field.downZ,
    mag: field.tidalMag,
  };
  const zeroG = down.mag < ZERO_G_THRESHOLD;

  if (c.jumpLock > 0) c.jumpLock = Math.max(0, c.jumpLock - dt);

  if (!zeroG) {
    c.upX = -down.dx;
    c.upY = -down.dy;
    c.upZ = -down.dz;
  }

  c.onGround =
    c.jumpLock <= 0 &&
    !zeroG &&
    solidNear(
      body,
      c.x + down.dx * GROUND_PROBE,
      c.y + down.dy * GROUND_PROBE,
      c.z + down.dz * GROUND_PROBE,
      CAPSULE_RADIUS * 0.9,
    );

  if (c.onGround) {
    c.coyote = COYOTE_TIME;
    c.groundBlock = body.get(
      Math.floor(c.x + down.dx * GROUND_PROBE),
      Math.floor(c.y + down.dy * GROUND_PROBE),
      Math.floor(c.z + down.dz * GROUND_PROBE),
    );
  } else {
    c.coyote = Math.max(0, c.coyote - dt);
  }

  const wallNear = solidNear(body, c.x, c.y, c.z, CAPSULE_RADIUS + 0.45);
  const gFeel = feelSurfaceG(field);
  const canJump = (c.onGround || c.coyote > 0) && c.jumpLock <= 0;

  if (c.onGround) {
    c.mode = 'walk';
  } else if (wallNear && !zeroG && gFeel < 5.5 && c.jumpLock <= 0) {
    c.mode = 'climb';
  } else {
    c.mode = 'freefall';
  }

  const terrainMul = c.mode === 'walk' ? walkSpeedOn(c.groundBlock || 1) : 1;
  const speed =
    (c.mode === 'climb'
      ? CLIMB_SPEED
      : c.mode === 'freefall'
        ? SWIM_SPEED
        : WALK_SPEED) * terrainMul;

  let wishX = camRight.x * input.moveX + camForward.x * input.moveY;
  let wishY = camRight.y * input.moveX + camForward.y * input.moveY;
  let wishZ = camRight.z * input.moveX + camForward.z * input.moveY;

  // Ground / climb: stay on the local plane. Swim: full 3D thrust.
  if (c.mode !== 'freefall' && !zeroG) {
    const dup = wishX * c.upX + wishY * c.upY + wishZ * c.upZ;
    wishX -= dup * c.upX;
    wishY -= dup * c.upY;
    wishZ -= dup * c.upZ;
  }

  const wishLen = Math.hypot(wishX, wishY, wishZ);
  if (wishLen > 1e-6) {
    wishX = (wishX / wishLen) * speed;
    wishY = (wishY / wishLen) * speed;
    wishZ = (wishZ / wishLen) * speed;
    c.walkPhase += dt * (c.onGround ? 11 : 6);
  }

  const accel =
    c.onGround || c.mode === 'climb' ? ACCEL : AIR_ACCEL;

  if (c.mode === 'freefall') {
    // Swim: accelerate whole velocity toward wish; soft drag; tree tug
    if (wishLen > 1e-6) {
      c.vx += (wishX - c.vx) * Math.min(1, accel * dt);
      c.vy += (wishY - c.vy) * Math.min(1, accel * dt);
      c.vz += (wishZ - c.vz) * Math.min(1, accel * dt);
    }
    const drag = Math.min(1, AIR_DRAG * dt);
    c.vx *= 1 - drag;
    c.vy *= 1 - drag;
    c.vz *= 1 - drag;

    // Soft tree mass + weak tidal cling while airborne
    const tidalScale = zeroG ? 0.15 : 0.45;
    c.vx += (field.pullX + down.dx * gFeel * tidalScale) * dt;
    c.vy += (field.pullY + down.dy * gFeel * tidalScale) * dt;
    c.vz += (field.pullZ + down.dz * gFeel * tidalScale) * dt;
  } else {
    const vDown = c.vx * down.dx + c.vy * down.dy + c.vz * down.dz;
    let px = c.vx - vDown * down.dx;
    let py = c.vy - vDown * down.dy;
    let pz = c.vz - vDown * down.dz;

    if (wishLen > 1e-6) {
      px += (wishX - px) * Math.min(1, accel * dt);
      py += (wishY - py) * Math.min(1, accel * dt);
      pz += (wishZ - pz) * Math.min(1, accel * dt);
    } else if (c.onGround) {
      const fr = Math.min(1, 14 * dt);
      px *= 1 - fr;
      py *= 1 - fr;
      pz *= 1 - fr;
    }

    c.vx = px + vDown * down.dx;
    c.vy = py + vDown * down.dy;
    c.vz = pz + vDown * down.dz;
  }

  // Jump / push-off
  if (input.jump && (canJump || c.mode === 'climb')) {
    const into = c.vx * down.dx + c.vy * down.dy + c.vz * down.dz;
    if (into > 0) {
      c.vx -= into * down.dx;
      c.vy -= into * down.dy;
      c.vz -= into * down.dz;
    }
    c.vx += c.upX * JUMP_SPEED;
    c.vy += c.upY * JUMP_SPEED;
    c.vz += c.upZ * JUMP_SPEED;
    c.onGround = false;
    c.coyote = 0;
    c.jumpLock = JUMP_LOCK;
    c.mode = 'freefall';
  }

  // Surface gravity while leaving ground but not yet in swim integrate above
  if (!zeroG && c.mode !== 'climb' && !c.onGround && c.mode !== 'freefall') {
    c.vx += down.dx * gFeel * dt;
    c.vy += down.dy * gFeel * dt;
    c.vz += down.dz * gFeel * dt;
  } else if (c.onGround) {
    const into = c.vx * down.dx + c.vy * down.dy + c.vz * down.dz;
    if (into > 0) {
      c.vx -= into * down.dx;
      c.vy -= into * down.dy;
      c.vz -= into * down.dz;
    }
  }

  // Cap fall speed along tidal down
  if (!zeroG && down.mag > 0) {
    const along = c.vx * down.dx + c.vy * down.dy + c.vz * down.dz;
    if (along > MAX_FALL) {
      const excess = along - MAX_FALL;
      c.vx -= excess * down.dx;
      c.vy -= excess * down.dy;
      c.vz -= excess * down.dz;
    }
  }

  const steps = Math.max(1, Math.ceil(Math.hypot(c.vx, c.vy, c.vz) * dt / 0.22));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    tryMove(c, body, c.vx * h, 0, 0, down);
    tryMove(c, body, 0, c.vy * h, 0, down);
    tryMove(c, body, 0, 0, c.vz * h, down);
  }

  if (
    c.jumpLock <= 0 &&
    !zeroG &&
    !c.onGround &&
    c.vx * down.dx + c.vy * down.dy + c.vz * down.dz > 0.35
  ) {
    if (
      solidNear(
        body,
        c.x + down.dx * GROUND_PROBE,
        c.y + down.dy * GROUND_PROBE,
        c.z + down.dz * GROUND_PROBE,
        CAPSULE_RADIUS,
      )
    ) {
      snapToGround(c, body, xCenter, 1.4);
    }
  }
}

export interface SteerOpts {
  speedMul?: number;
  /** Push-off along local up (gaps / stuck / climb onto pad). */
  jump?: boolean;
}

/**
 * Move toward a world point with the same cling/swim physics as the player.
 * On ground: planar wish. Airborne: full 3D swim toward the target.
 */
export function steerToward(
  c: ColonistState,
  body: VoxelBodyStore,
  target: { x: number; y: number; z: number },
  xCenter: number,
  dt: number,
  speedMulOrOpts: number | SteerOpts = 1,
): void {
  const opts: SteerOpts =
    typeof speedMulOrOpts === 'number'
      ? { speedMul: speedMulOrOpts }
      : speedMulOrOpts;
  const speedMul = opts.speedMul ?? 1;
  const jump = opts.jump ?? false;

  const down = sampleDown(c.x, xCenter);
  const up = { x: -down.dx, y: -down.dy, z: -down.dz };
  let wx = target.x - c.x;
  let wy = target.y - c.y;
  let wz = target.z - c.z;

  // Cling: stay on canopy plane. Swim: aim straight at the point.
  if (c.onGround || c.mode === 'climb') {
    const dup = wx * up.x + wy * up.y + wz * up.z;
    wx -= dup * up.x;
    wy -= dup * up.y;
    wz -= dup * up.z;
  }

  const len = Math.hypot(wx, wy, wz);

  let forward = { x: 0, y: 1, z: 0 };
  let right = { x: 1, y: 0, z: 0 };
  let moveY = 0;

  if (len > 0.2) {
    forward = { x: wx / len, y: wy / len, z: wz / len };
    right = {
      x: forward.y * up.z - forward.z * up.y,
      y: forward.z * up.x - forward.x * up.z,
      z: forward.x * up.y - forward.y * up.x,
    };
    let rl = Math.hypot(right.x, right.y, right.z);
    if (rl < 1e-4) {
      right = { x: Math.abs(up.x) < 0.9 ? 1 : 0, y: Math.abs(up.x) < 0.9 ? 0 : 1, z: 0 };
      right = {
        x: right.y * up.z - right.z * up.y,
        y: right.z * up.x - right.x * up.z,
        z: right.x * up.y - right.y * up.x,
      };
      rl = Math.hypot(right.x, right.y, right.z) || 1;
    }
    right = { x: right.x / rl, y: right.y / rl, z: right.z / rl };
    moveY = speedMul;
  }

  stepColonist(
    c,
    body,
    { moveX: 0, moveY, jump },
    xCenter,
    dt,
    undefined,
    right,
    forward,
  );
}

function tryMove(
  c: ColonistState,
  body: VoxelBodyStore,
  dx: number,
  dy: number,
  dz: number,
  down: { dx: number; dy: number; dz: number },
): void {
  if (dx === 0 && dy === 0 && dz === 0) return;
  const nx = c.x + dx;
  const ny = c.y + dy;
  const nz = c.z + dz;
  if (bodyCollides(body, nx, ny, nz, c.upX, c.upY, c.upZ, down)) {
    if (dx !== 0) c.vx = 0;
    if (dy !== 0) c.vy = 0;
    if (dz !== 0) c.vz = 0;
    return;
  }
  c.x = nx;
  c.y = ny;
  c.z = nz;
}

/**
 * Body collision samples along UP from the chest — never into the floor.
 */
function bodyCollides(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  upX: number,
  upY: number,
  upZ: number,
  down: { dx: number; dy: number; dz: number },
): boolean {
  const r = CAPSULE_RADIUS * 0.85;
  for (const t of [0.35, 0.75, 1.15]) {
    const px = x + upX * t;
    const py = y + upY * t;
    const pz = z + upZ * t;
    if (solidNear(body, px, py, pz, r)) return true;
  }
  if (solidNear(body, x, y, z, r * 0.55)) {
    const fx = x + down.dx * 0.4;
    const fy = y + down.dy * 0.4;
    const fz = z + down.dz * 0.4;
    if (
      solidNear(body, fx, fy, fz, r * 0.5) &&
      !solidNear(body, x + upX * 0.4, y + upY * 0.4, z + upZ * 0.4, r)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function solidNear(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  radius: number,
): boolean {
  const minX = Math.floor(x - radius);
  const maxX = Math.floor(x + radius);
  const minY = Math.floor(y - radius);
  const maxY = Math.floor(y + radius);
  const minZ = Math.floor(z - radius);
  const maxZ = Math.floor(z + radius);
  for (let ix = minX; ix <= maxX; ix++) {
    for (let iy = minY; iy <= maxY; iy++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        if (!body.isSolid(ix, iy, iz)) continue;
        const cx = Math.max(ix, Math.min(x, ix + 1));
        const cy = Math.max(iy, Math.min(y, iy + 1));
        const cz = Math.max(iz, Math.min(z, iz + 1));
        const d2 = (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2;
        if (d2 < radius * radius) return true;
      }
    }
  }
  return false;
}
