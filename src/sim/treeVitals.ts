/**
 * Living tree vitals — hydration, integrity, orbit drift with gameplay bite.
 */

import { Block } from '../world/voxels';
import type { VoxelBodyStore } from '../world/chunkStore';
import type { ColonyState } from './colonyPlan';
import { refreshWaterTotal } from './colonyPlan';
import type { Rng } from './rng';

export interface TreeVitals {
  health: number;
  hydration: number;
  integrity: number;
  /** Orbit offset from Ring median; |offset| high = thin air. */
  orbitOffset: number;
  /** Active crisis banner (null = calm). */
  crisis: string | null;
  /** True after the tree-snap event. */
  snapped: boolean;
}

export interface VitalsEffects {
  /** Multiply player/tribe hunger drain. */
  hungerMul: number;
  /** Multiply forage food yield chance / pressure. */
  forageMul: number;
  /** Walk/swim speed scale. */
  moveMul: number;
  droughtKills: number;
}

export function createTreeVitals(): TreeVitals {
  return {
    health: 88,
    hydration: 55,
    integrity: 92,
    orbitOffset: 0,
    crisis: null,
    snapped: false,
  };
}

export interface SectorClimate {
  gasDensity: number;
  waterAbundance: number;
  floraRichness: number;
  faunaRichness: number;
}

export function tickTreeVitals(
  vitals: TreeVitals,
  colony: ColonyState,
  body: VoxelBodyStore,
  dt: number,
  rng: Rng,
  fireCount = 0,
  climate?: SectorClimate,
): VitalsEffects {
  const gas = climate?.gasDensity ?? 1;
  const waterRich = climate?.waterAbundance ?? 0.5;
  const flora = climate?.floraRichness ?? 0.5;

  // Drink from cisterns (rich sectors drink slower — air holds moisture)
  let drinkWant = (1.2 - waterRich * 0.35) * dt;
  for (const c of colony.cisterns) {
    if (drinkWant <= 0) break;
    const take = Math.min(c.water, drinkWant);
    c.water -= take;
    drinkWant -= take;
    vitals.hydration = Math.min(100, vitals.hydration + take * 2.5);
  }
  refreshWaterTotal(colony);

  // Thirst scales with thin air (far from median) and lean gas
  const thin = Math.min(1, Math.abs(vitals.orbitOffset) / 12);
  const gasThin = Math.max(0, 1 - gas);
  vitals.hydration = Math.max(
    0,
    vitals.hydration - (0.35 + thin * 0.55 + gasThin * 0.25 - waterRich * 0.12) * dt,
  );

  if (fireCount > 0) {
    vitals.integrity = Math.max(0, vitals.integrity - fireCount * 0.055 * dt);
    vitals.health = Math.max(0, vitals.health - fireCount * 0.06 * dt);
  }

  if (vitals.hydration < 25) {
    vitals.health = Math.max(0, vitals.health - (0.8 + thin) * dt);
  } else if (vitals.hydration > 60 && fireCount === 0) {
    vitals.health = Math.min(100, vitals.health + 0.15 * dt);
    vitals.integrity = Math.min(100, vitals.integrity + 0.05 * dt);
  }

  // Branch energy → tree vigor (motes lodged in foliage feed the bole)
  if (colony.energy > 0) {
    const spend = Math.min(colony.energy, 0.12 * dt);
    colony.energy -= spend;
    vitals.health = Math.min(100, vitals.health + spend * 0.35);
    if (vitals.hydration < 70) {
      vitals.hydration = Math.min(100, vitals.hydration + spend * 0.25);
    }
  }

  let droughtKills = 0;
  const droughtRate = vitals.hydration < 15 ? 0.7 : vitals.hydration < 25 ? 0.4 : 0;
  if (droughtRate > 0 && rng() < droughtRate * dt) {
    droughtKills = killRandomFoliage(
      body,
      1 + Math.floor(rng() * (2 + thin * 3)),
      rng,
    );
  }

  // Orbit wander — lean gas sectors drift harder
  vitals.orbitOffset +=
    (rng() - 0.5) * (0.025 + thin * 0.02 + gasThin * 0.015) * dt;
  // Soft pull back toward median so it doesn't run away forever
  vitals.orbitOffset *= 1 - (0.01 + gas * 0.008) * dt;

  vitals.crisis = pickCrisis(vitals, fireCount, colony);

  return {
    hungerMul: 1 + thin * 0.85 + (vitals.hydration < 20 ? 0.35 : 0) + gasThin * 0.2,
    forageMul: Math.max(
      0.3,
      (1 - thin * 0.5 - (vitals.hydration < 25 ? 0.25 : 0)) * (0.7 + flora * 0.5),
    ),
    moveMul: Math.max(0.55, 1 - thin * 0.35 - gasThin * 0.1),
    droughtKills,
  };
}

function pickCrisis(
  v: TreeVitals,
  fireCount: number,
  colony: ColonyState,
): string | null {
  if (v.snapped && v.integrity < 40) {
    return 'TREE SNAPPED — cling to your half; the other drifts Out';
  }
  if (fireCount >= 8) return 'TUFT FIRE — dig it out or the tree dies';
  if (fireCount >= 3) return 'Fire on the tuft';
  if (!v.snapped && v.integrity < 25) return 'Trunk integrity critical — storm snap imminent';
  if (v.integrity < 35) return 'Trunk integrity critical';
  if (v.hydration < 12) return 'Drought — fill cisterns from ponds';
  if (Math.abs(v.orbitOffset) > 10) return 'Thin air — tree drifting from Ring median';
  if (colony.waterTotal < 2 && colony.cisterns.length > 0 && v.hydration < 40) {
    return 'Cisterns dry — harpoon a pond';
  }
  if (v.health < 30) return 'Tree failing — husbandry needed';
  return null;
}

function killRandomFoliage(
  body: VoxelBodyStore,
  count: number,
  rng: Rng,
): number {
  let killed = 0;
  const attempts = count * 40;
  for (let i = 0; i < attempts && killed < count; i++) {
    const x = Math.floor(
      body.minX + rng() * Math.max(1, body.maxX - body.minX),
    );
    const y = Math.floor(
      body.minY + rng() * Math.max(1, body.maxY - body.minY),
    );
    const z = Math.floor(
      body.minZ + rng() * Math.max(1, body.maxZ - body.minZ),
    );
    if (body.get(x, y, z) === Block.Foliage) {
      body.set(x, y, z, Block.Air);
      killed++;
    }
  }
  return killed;
}
