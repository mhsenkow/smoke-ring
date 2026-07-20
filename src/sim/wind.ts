/**
 * Sector wind — East→West relative to trees (design §4.4).
 * Spawns drift from upwind (East / +y).
 */

/** Wind velocity in body/tactical frame (m/s game-scale). */
export const WIND = {
  x: 0,
  y: -0.55, // East → West
  z: 0,
} as const;

/** Upwind spawn band: positive East so things blow past the home tree. */
export function upwindSpawnY(rng: () => number, near = 70, far = 140): number {
  return near + rng() * (far - near);
}
