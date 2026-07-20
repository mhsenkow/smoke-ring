/**
 * Seeded RNG for single-machine determinism.
 * No Date.now() in sim — use this for all random rolls.
 */

import seedrandom from 'seedrandom';

export type Rng = () => number;

export function createRng(seed: string): Rng {
  return seedrandom(seed);
}

export function randRange(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

export function randInt(rng: Rng, min: number, maxExclusive: number): number {
  return Math.floor(randRange(rng, min, maxExclusive));
}
