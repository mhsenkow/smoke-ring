/**
 * Bio-organic ∫-tree generator.
 * Tidally locked along X (Out); tufts curl opposite ways in Y for the ∫ silhouette.
 * Shape is baked static — no runtime vertex sway. Playable canopy pads carved gently.
 */

import { createRng, type Rng } from '../sim/rng';
import { Block } from './voxels';
import { VoxelBodyStore } from './chunkStore';
import { identityTransform } from './voxels';

export interface TreeParams {
  trunkLength: number;
  trunkRadius: number;
  tuftRx: number;
  tuftRy: number;
  tuftRz: number;
  tuftBend: number;
  seed: string;
}

export const PHASE1_TREE: TreeParams = {
  trunkLength: 200,
  trunkRadius: 8,
  tuftRx: 28,
  tuftRy: 32,
  tuftRz: 24,
  tuftBend: 38,
  seed: 'smoke-ring-phase1',
};

export interface GeneratedTree {
  body: VoxelBodyStore;
  xCenter: number;
  outTuftSpawn: { x: number; y: number; z: number };
  inTuftSpawn: { x: number; y: number; z: number };
  params: TreeParams;
  tipAnchors: {
    out: { x: number; y: number; z: number };
    inn: { x: number; y: number; z: number };
  };
}

type Vec3 = { x: number; y: number; z: number };

export function generateIntegralTree(
  params: TreeParams = PHASE1_TREE,
  id = 1,
): GeneratedTree {
  const rng = createRng(params.seed);
  const body = new VoxelBodyStore(id, identityTransform());
  const half = Math.floor(params.trunkLength / 2);

  // Spine samples along a smooth S-curve (the ∫)
  const spine: Array<Vec3 & { r: number }> = [];
  const nSpine = params.trunkLength;
  for (let i = 0; i <= nSpine; i++) {
    const t = i / nSpine;
    const x = -half + i;
    // Stronger ∫ bend toward the tufts, calm midtrunk
    const bend = Math.sin((t - 0.5) * Math.PI) * params.tuftBend * 0.38;
    const slowWave = Math.sin(t * Math.PI * 2.2) * 1.8;
    const driftZ = Math.sin(t * Math.PI * 1.6 + 0.4) * 2.2;
    // Radius: thick mid, gently tapered ends (living bole)
    const flare = Math.sin(t * Math.PI);
    const r =
      params.trunkRadius * (0.55 + 0.55 * flare) +
      fbm1(rng, t * 4) * 1.4;
    spine.push({
      x,
      y: bend + slowWave,
      z: driftZ,
      r: Math.max(2.8, r),
    });
  }

  // Grow trunk with rough bark cross-sections
  for (let i = 0; i < spine.length; i++) {
    const p = spine[i]!;
    const prev = spine[Math.max(0, i - 1)]!;
    const next = spine[Math.min(spine.length - 1, i + 1)]!;
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tz = next.z - prev.z;
    paintRoughTrunkSlice(body, p, p.r, tx, ty, tz, rng);
  }

  // Primary limbs near each end — thick, flared into the tuft
  const outJoin = spine[Math.floor(spine.length * 0.88)]!;
  const inJoin = spine[Math.floor(spine.length * 0.12)]!;

  const outCrown = growCrown(
    body,
    outJoin,
    +1,
    params,
    rng,
  );
  const inCrown = growCrown(
    body,
    inJoin,
    -1,
    params,
    rng,
  );

  // A few mid-bole branches with small leaf clumps (not sticks at right angles)
  for (let b = 0; b < 6; b++) {
    const idx = Math.floor(spine.length * (0.28 + b * 0.08));
    const p = spine[idx]!;
    const ang = b * 1.7 + rng() * 0.8;
    const len = 10 + rng() * 14;
    const end = {
      x: p.x + (rng() - 0.5) * 5,
      y: p.y + Math.cos(ang) * len,
      z: p.z + Math.sin(ang) * len * 0.85,
    };
    growLimb(body, p, end, p.r * 0.45, 1.2, Block.Bark, rng, 0.35);
    // Leaf tuft at tip
    scatterLeaves(body, end, 7 + rng() * 4, 9, rng);
  }

  const outTuftSpawn = carveCanopyAndPad(
    body,
    outCrown.pad.x,
    outCrown.pad.y,
    outCrown.pad.z,
    +1,
    params,
  );
  const inTuftSpawn = carveCanopyAndPad(
    body,
    inCrown.pad.x,
    inCrown.pad.y,
    inCrown.pad.z,
    -1,
    params,
  );

  body.markAllDirty();

  return {
    body,
    xCenter: 0,
    outTuftSpawn,
    inTuftSpawn,
    params,
    tipAnchors: {
      out: outCrown.tip,
      inn: inCrown.tip,
    },
  };
}

/** One end of the ∫: forked limbs + layered leaf mass, statically wind-curled. */
function growCrown(
  body: VoxelBodyStore,
  join: Vec3 & { r: number },
  windSign: 1 | -1,
  params: TreeParams,
  rng: Rng,
): { pad: Vec3; tip: Vec3 } {
  const crownCore = {
    x: join.x + windSign * (params.tuftRx * 0.35),
    y: join.y + windSign * params.tuftBend * 0.85,
    z: join.z + (rng() - 0.5) * 3,
  };

  // Main scaffold limb (thick, curved into the wind)
  growLimb(
    body,
    join,
    crownCore,
    join.r * 0.75,
    2.5,
    Block.Bark,
    rng,
    0.55,
  );
  // Collar flare at join
  paintSphere(body, join.x, join.y, join.z, join.r * 1.15, Block.Bark, 0.7, rng);

  // Forked secondary limbs
  const forks = 5;
  const leafCenters: Vec3[] = [];
  for (let f = 0; f < forks; f++) {
    const u = (f / (forks - 1)) * 2 - 1;
    const forkEnd = {
      x: crownCore.x + windSign * (8 + rng() * 10),
      y: crownCore.y + windSign * (10 + rng() * 14) + u * 8,
      z: crownCore.z + u * 14 + (rng() - 0.5) * 6,
    };
    // Start from a point along main limb
    const start = {
      x: join.x + (crownCore.x - join.x) * (0.45 + rng() * 0.3),
      y: join.y + (crownCore.y - join.y) * (0.45 + rng() * 0.3),
      z: join.z + (crownCore.z - join.z) * (0.45 + rng() * 0.3),
    };
    growLimb(body, start, forkEnd, 3.2, 1.1, Block.Bark, rng, 0.5);
    leafCenters.push(forkEnd);

    // Tertiary twigs + leaves
    for (let tw = 0; tw < 3; tw++) {
      const twig = {
        x: forkEnd.x + windSign * (4 + rng() * 8),
        y: forkEnd.y + windSign * (5 + rng() * 9) + (rng() - 0.5) * 5,
        z: forkEnd.z + (rng() - 0.5) * 10,
      };
      growLimb(body, forkEnd, twig, 1.6, 0.7, Block.Bark, rng, 0.4);
      scatterLeaves(body, twig, 6 + rng() * 5, 8, rng);
      leafCenters.push(twig);
    }
  }

  // Dense foliage body — several overlapping soft blobs (not one flat ellipsoid)
  for (let i = 0; i < 8; i++) {
    const c = leafCenters[i % leafCenters.length]!;
    const ox = c.x + (rng() - 0.5) * 10 + windSign * 3;
    const oy = c.y + (rng() - 0.5) * 10 + windSign * 4;
    const oz = c.z + (rng() - 0.5) * 12;
    scatterLeaves(body, { x: ox, y: oy, z: oz }, 10 + rng() * 8, 14, rng);
  }
  // Under-canopy bulk so the tuft reads as a 3D mass, not a pancake
  scatterLeaves(
    body,
    {
      x: crownCore.x - windSign * 6,
      y: crownCore.y - windSign * 4,
      z: crownCore.z,
    },
    16,
    18,
    rng,
  );
  scatterLeaves(body, crownCore, 14, 16, rng);

  // Static tip curl (baked wind lean — no animation)
  const tip = {
    x: crownCore.x + windSign * (params.tuftRx * 0.55),
    y: crownCore.y + windSign * (params.tuftBend * 0.55),
    z: crownCore.z,
  };
  for (let s = 0; s < 5; s++) {
    const curl = {
      x: tip.x + windSign * (6 + s * 3),
      y: tip.y + windSign * (8 + s * 4) + (rng() - 0.5) * 4,
      z: tip.z + (rng() - 0.5) * 8,
    };
    growLimb(
      body,
      { x: tip.x, y: tip.y + (rng() - 0.5) * 6, z: tip.z + (rng() - 0.5) * 6 },
      curl,
      1.4,
      0.5,
      Block.Foliage,
      rng,
      0.65,
    );
    scatterLeaves(body, curl, 5, 7, rng);
  }

  // Village pad sits on the tidal-up face of the crown mass
  const pad = {
    x: crownCore.x - windSign * 4,
    y: crownCore.y,
    z: crownCore.z,
  };
  return { pad, tip };
}

/** Curved tapered limb via quadratic Bezier through a wind-biased mid control. */
function growLimb(
  body: VoxelBodyStore,
  a: Vec3,
  b: Vec3,
  rStart: number,
  rEnd: number,
  block: number,
  rng: Rng,
  curve: number,
): void {
  const mid = {
    x: (a.x + b.x) * 0.5 + (rng() - 0.5) * 3,
    y: (a.y + b.y) * 0.5 + (b.y - a.y) * curve * 0.35,
    z: (a.z + b.z) * 0.5 + (rng() - 0.5) * 3,
  };
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const steps = Math.max(4, Math.ceil(len));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const omt = 1 - t;
    const x = omt * omt * a.x + 2 * omt * t * mid.x + t * t * b.x;
    const y = omt * omt * a.y + 2 * omt * t * mid.y + t * t * b.y;
    const z = omt * omt * a.z + 2 * omt * t * mid.z + t * t * b.z;
    const r = rStart + (rEnd - rStart) * t;
    paintSphere(body, x, y, z, r, block, 0.85, rng);
  }
}

function scatterLeaves(
  body: VoxelBodyStore,
  c: Vec3,
  radius: number,
  countScale: number,
  rng: Rng,
): void {
  const n = Math.floor(countScale * 14);
  for (let i = 0; i < n; i++) {
    // Soft ball distribution
    let lx = 0;
    let ly = 0;
    let lz = 0;
    for (let k = 0; k < 3; k++) {
      lx += rng() - 0.5;
      ly += rng() - 0.5;
      lz += rng() - 0.5;
    }
    const d = Math.hypot(lx, ly, lz) || 1;
    const falloff = rng() ** 0.65;
    const dist = falloff * radius;
    const x = Math.round(c.x + (lx / d) * dist);
    const y = Math.round(c.y + (ly / d) * dist);
    const z = Math.round(c.z + (lz / d) * dist);
    // Small 2³ leaf clusters
    for (let dx = 0; dx <= 1; dx++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dz = 0; dz <= 1; dz++) {
          if (rng() > 0.35) body.set(x + dx, y + dy, z + dz, Block.Foliage);
        }
      }
    }
  }
}

function paintRoughTrunkSlice(
  body: VoxelBodyStore,
  p: Vec3 & { r: number },
  r: number,
  tx: number,
  ty: number,
  tz: number,
  rng: Rng,
): void {
  // Build a local frame so the slice is roughly perpendicular to the spine
  const tlen = Math.hypot(tx, ty, tz) || 1;
  const fx = tx / tlen;
  const fy = ty / tlen;
  const fz = tz / tlen;
  // Arbitrary perpendiculars
  let bx = 0;
  let by = 1;
  let bz = 0;
  if (Math.abs(fy) > 0.9) {
    by = 0;
    bx = 1;
  }
  // cross f × b
  let cx = fy * bz - fz * by;
  let cy = fz * bx - fx * bz;
  let cz = fx * by - fy * bx;
  let cl = Math.hypot(cx, cy, cz) || 1;
  cx /= cl;
  cy /= cl;
  cz /= cl;
  // b = c × f
  bx = cy * fz - cz * fx;
  by = cz * fx - cx * fz;
  bz = cx * fy - cy * fx;

  const ri = Math.ceil(r + 2);
  for (let u = -ri; u <= ri; u++) {
    for (let v = -ri; v <= ri; v++) {
      const dist = Math.hypot(u, v);
      // Irregular bark radius
      const notch = 0.85 + 0.25 * Math.sin(u * 0.9 + p.x * 0.15) * Math.cos(v * 0.7);
      const noise = 0.9 + fbm1(rng, (p.x + u * 3 + v * 5) * 0.05) * 0.25;
      const limit = r * notch * noise;
      if (dist > limit) continue;
      const wx = Math.round(p.x + cx * u + bx * v);
      const wy = Math.round(p.y + cy * u + by * v);
      const wz = Math.round(p.z + cz * u + bz * v);
      const core = dist < r * 0.35;
      body.set(wx, wy, wz, core ? Block.Wood : Block.Bark);
    }
  }
}

function paintSphere(
  body: VoxelBodyStore,
  x: number,
  y: number,
  z: number,
  r: number,
  block: number,
  density: number,
  rng: Rng,
): void {
  const ri = Math.ceil(r);
  const r2 = r * r;
  for (let dx = -ri; dx <= ri; dx++) {
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dz = -ri; dz <= ri; dz++) {
        if (dx * dx + dy * dy + dz * dz > r2 + rng() * r) continue;
        if (rng() > density) continue;
        body.set(Math.round(x + dx), Math.round(y + dy), Math.round(z + dz), block);
      }
    }
  }
}

/** Small irregular playable pad — soft edge, not a perfect disk. */
export function carveCanopyAndPad(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
  outSign: 1 | -1,
  params: TreeParams,
): { x: number; y: number; z: number } {
  const upDir = -outSign as 1 | -1;
  const canopyR = Math.floor(Math.min(params.tuftRy, params.tuftRz) * 0.48);
  const padR = 5;
  const rng = createRng(`pad-${cx}-${cy}-${params.seed}`);

  const scanStart = Math.round(cx) + upDir * 40;
  let canopyX: number | null = null;
  for (let i = 0; i < 80; i++) {
    const x = scanStart - upDir * i;
    if (body.isSolid(x, Math.round(cy), Math.round(cz))) {
      canopyX = x;
      break;
    }
  }
  if (canopyX === null) canopyX = Math.round(cx + upDir * 2);
  const floorX = canopyX - upDir * 2;

  for (let y = -canopyR - 2; y <= canopyR + 2; y++) {
    for (let z = -canopyR - 2; z <= canopyR + 2; z++) {
      const dist = Math.hypot(y, z);
      const edgeNoise = 1.5 * Math.sin(y * 0.4) * Math.cos(z * 0.35);
      if (dist > canopyR + edgeNoise) continue;

      // Clear modest headroom only
      for (let layer = 1; layer <= 5; layer++) {
        body.set(floorX + upDir * layer, Math.round(cy) + y, Math.round(cz) + z, Block.Air);
      }

      if (dist <= padR + rng() * 0.8) {
        body.set(floorX, Math.round(cy) + y, Math.round(cz) + z, Block.Bark);
        body.set(floorX - upDir, Math.round(cy) + y, Math.round(cz) + z, Block.Bark);
      } else {
        // Keep / reinforce foliage floor with gaps for organic edge
        if (rng() > 0.12) {
          body.set(floorX, Math.round(cy) + y, Math.round(cz) + z, Block.Foliage);
        }
      }
    }
  }

  for (let y = -1; y <= 1; y++) {
    for (let z = -1; z <= 1; z++) {
      body.set(floorX, Math.round(cy) + y, Math.round(cz) + z, Block.Stockpile);
    }
  }

  return {
    x: floorX + upDir * 1.0,
    y: Math.round(cy) + 0.5,
    z: Math.round(cz) + 0.5,
  };
}

export function carveLandingPad(
  body: VoxelBodyStore,
  cx: number,
  cy: number,
  cz: number,
  outSign: 1 | -1,
  padRadius = 7,
): { x: number; y: number; z: number } {
  return carveCanopyAndPad(body, cx, cy, cz, outSign, {
    trunkLength: 200,
    trunkRadius: 7,
    tuftRx: padRadius + 10,
    tuftRy: padRadius + 10,
    tuftRz: padRadius + 10,
    tuftBend: 0,
    seed: 'pad',
  });
}

/** Deterministic-ish 1D value from rng stream position (advance rng). */
function fbm1(rng: Rng, _t: number): number {
  return rng() * 2 - 1;
}
