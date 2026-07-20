/**
 * Tribe stockpile & simple resource ledger.
 */

export interface Stockpile {
  x: number;
  y: number;
  z: number;
  food: number;
  wood: number;
  bark: number;
  seeds: number;
}

export function createStockpile(
  x: number,
  y: number,
  z: number,
  food = 20,
): Stockpile {
  return { x, y, z, food, wood: 0, bark: 0, seeds: 0 };
}

export function depositFood(s: Stockpile, n: number): void {
  s.food += n;
}

export function takeFood(s: Stockpile, n: number): number {
  const got = Math.min(s.food, n);
  s.food -= got;
  return got;
}

export function depositWood(s: Stockpile, n: number): void {
  s.wood += n;
}

export function takeWood(s: Stockpile, n: number): number {
  const got = Math.min(s.wood, n);
  s.wood -= got;
  return got;
}

export function depositBark(s: Stockpile, n: number): void {
  s.bark += n;
}

export function takeBark(s: Stockpile, n: number): number {
  const got = Math.min(s.bark, n);
  s.bark -= got;
  return got;
}

export function depositSeeds(s: Stockpile, n: number): void {
  s.seeds += n;
}

export function takeSeeds(s: Stockpile, n: number): number {
  const got = Math.min(s.seeds, n);
  s.seeds -= got;
  return got;
}

/** Soft excess food → garden seeds (idle compounding). */
export function convertFoodToSeeds(s: Stockpile, foodCost = 8): number {
  if (s.food < foodCost + 40) return 0;
  s.food -= foodCost;
  s.seeds += 1;
  return 1;
}
