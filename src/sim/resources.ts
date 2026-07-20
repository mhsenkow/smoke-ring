/**
 * Tribe stockpile & simple resource ledger.
 */

export interface Stockpile {
  x: number;
  y: number;
  z: number;
  food: number;
  wood: number;
}

export function createStockpile(
  x: number,
  y: number,
  z: number,
  food = 20,
): Stockpile {
  return { x, y, z, food, wood: 0 };
}

export function depositFood(s: Stockpile, n: number): void {
  s.food += n;
}

export function takeFood(s: Stockpile, n: number): number {
  const got = Math.min(s.food, n);
  s.food -= got;
  return got;
}
