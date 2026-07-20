/**
 * Tactical-frame floating origin.
 * When the camera/player crosses a sector boundary, rebase so all
 * Float32 positions stay near the origin (no precision loss).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export class FloatingOrigin {
  /** Current origin of the tactical frame, in strategic doubles. */
  origin: Vec3 = { x: 0, y: 0, z: 0 };

  /**
   * If |local| exceeds threshold, shift origin so local returns near zero.
   * Returns the delta applied (to shift all bodies/camera by -delta).
   */
  maybeRebase(localPosition: Vec3, threshold = 500): Vec3 | null {
    const { x, y, z } = localPosition;
    if (
      Math.abs(x) < threshold &&
      Math.abs(y) < threshold &&
      Math.abs(z) < threshold
    ) {
      return null;
    }

    const delta = { x, y, z };
    this.origin.x += x;
    this.origin.y += y;
    this.origin.z += z;
    return delta;
  }

  reset(): void {
    this.origin = { x: 0, y: 0, z: 0 };
  }
}
