/**
 * Fixed-tick simulation clock.
 * Design: 20 tps; time speeds change dt fed to physics.
 */

export const TICKS_PER_SECOND = 20;
export const BASE_DT = 1 / TICKS_PER_SECOND;

export type TimeSpeed = 0 | 1 | 3 | 10;

export class SimClock {
  /** Accumulated wall time waiting to be consumed as ticks. */
  private accumulator = 0;
  private tickIndex = 0;
  private speed: TimeSpeed = 1;
  private paused = false;

  get tick(): number {
    return this.tickIndex;
  }

  /** Restore tick index from a save. */
  setTick(n: number): void {
    this.tickIndex = Math.max(0, Math.floor(n));
  }

  get timeSpeed(): TimeSpeed {
    return this.paused ? 0 : this.speed;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setSpeed(speed: TimeSpeed): void {
    if (speed === 0) {
      this.paused = true;
    } else {
      this.paused = false;
      this.speed = speed;
    }
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  /**
   * Consume wall-clock dt (seconds). Returns how many sim ticks to run,
   * and the physics dt for each (BASE_DT * speed).
   */
  advance(wallDt: number): { ticks: number; physicsDt: number } {
    if (this.paused || this.speed === 0) {
      return { ticks: 0, physicsDt: 0 };
    }

    // Cap to avoid spiral-of-death after tab backgrounding
    const clamped = Math.min(wallDt, 0.25);
    this.accumulator += clamped * this.speed;

    const ticks = Math.floor(this.accumulator / BASE_DT);
    this.accumulator -= ticks * BASE_DT;
    this.tickIndex += ticks;

    return { ticks, physicsDt: BASE_DT };
  }

  reset(): void {
    this.accumulator = 0;
    this.tickIndex = 0;
  }
}
