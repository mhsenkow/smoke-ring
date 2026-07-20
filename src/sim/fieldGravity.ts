/**
 * Smoke Ring local gravity field.
 *
 * Three layers (design §4.3 + play feel):
 *  1. Tidal "down" on a tree — away from CoM at each tuft; ~0 at midtrunk.
 *  2. Soft mass pull — the tree is heavy enough to tug you when close (cling / swim-home).
 *  3. Free air — mostly swim; CW drift is for sky objects, not every footstep.
 *
 * People are never in Earth gravity. They walk when clinging to a surface with a
 * clear tidal down; otherwise they swim with strong air control.
 */

import { tidalGravity, DEFAULT_N } from './cw';

export interface FieldSample {
  /** Preferred "down" for standing (unit or zero). */
  downX: number;
  downY: number;
  downZ: number;
  /** Tidal magnitude (raw). */
  tidalMag: number;
  /** Soft pull toward tree mass (acceleration). */
  pullX: number;
  pullY: number;
  pullZ: number;
  /** How "grounded" the field feels 0..1 (high at tufts, low midtrunk / open sky). */
  surfaceWeight: number;
}

/**
 * @param x,y,z body-local position
 * @param xCenter tree tidal center (usually 0)
 * @param treeMassReach distance scale for soft pull (voxels)
 */
export function sampleField(
  x: number,
  y: number,
  z: number,
  xCenter = 0,
  n = DEFAULT_N,
  treeMassReach = 90,
): FieldSample {
  const g = tidalGravity(x, xCenter, n);
  const tidalMag = Math.abs(g);
  const downX = tidalMag < 1e-12 ? 0 : Math.sign(g);
  const downY = 0;
  const downZ = 0;

  // Soft pull toward the bole (spine ≈ y=0,z=0), stronger when near the trunk
  const toSpineY = -y;
  const toSpineZ = -z;
  const radial = Math.hypot(y, z);
  const along = x - xCenter;
  // Prefer pulling toward midtrunk slightly as well when far from spine
  const toMidX = -along * 0.15;
  const dist = Math.hypot(radial, along * 0.35) + 0.001;
  const pullStrength =
    2.8 * Math.exp(-dist / treeMassReach) * (0.4 + 0.6 * Math.min(1, radial / 25));

  const inv = dist > 0.01 ? pullStrength / dist : 0;
  const pullX = toMidX * inv;
  const pullY = toSpineY * inv;
  const pullZ = toSpineZ * inv;

  // Surface weight: can you meaningfully "walk"? Strong at |x| large (tufts)
  const surfaceWeight = Math.min(1, tidalMag * 12000);

  return {
    downX,
    downY,
    downZ,
    tidalMag,
    pullX,
    pullY,
    pullZ,
    surfaceWeight,
  };
}

/** Game-feel surface gravity (m/s²) — softer than before; tufts aren't Earth. */
export function feelSurfaceG(field: FieldSample): number {
  // Cap low so walking feels light; midtrunk → almost none
  return Math.min(7.5, field.tidalMag * 550 + field.surfaceWeight * 1.5);
}
