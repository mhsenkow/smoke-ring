/**
 * Strategic Ring — 360 sectors on a circle (Phase 6).
 * Cheap per-day tick: factions gather/expand; player sees a wheel map.
 */

import { createRng, type Rng } from '../sim/rng';
import { SECTOR_COUNT, createEmptySector, type SectorRecord } from '../world/sectors';

export type { SectorRecord };
export { SECTOR_COUNT };

export interface RingFaction {
  id: number;
  name: string;
  /** 0 = player kin, 1+ = AI tribes, 99 = jungle giants (no hold) */
  kind: 'player' | 'tribe' | 'giants' | 'navy';
  color: number;
  homeSector: number;
  strength: number;
}

export interface StrategicRing {
  sectors: SectorRecord[];
  factions: RingFaction[];
  /** Player tree's sector index on the wheel. */
  playerSector: number;
  day: number;
  /** Accumulator toward next strategic day. */
  dayAccum: number;
  secondsPerDay: number;
}

export function createStrategicRing(seed: string, playerSector = 0): StrategicRing {
  const rng = createRng(seed + '-ring');
  const sectors: SectorRecord[] = [];
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = createEmptySector(i);
    const wobble = Math.sin(i * 0.07) * 0.5 + 0.5;
    s.gasDensity = 0.55 + wobble * 0.45;
    s.waterAbundance = 0.2 + rng() * 0.7;
    s.floraRichness = 0.25 + rng() * 0.65;
    s.faunaRichness = 0.2 + rng() * 0.7;
    sectors.push(s);
  }

  const factions: RingFaction[] = [
    {
      id: 0,
      name: 'Your tuft',
      kind: 'player',
      color: 0x7ec8e3,
      homeSector: playerSector,
      strength: 12,
    },
    {
      id: 1,
      name: 'Quinn Tree',
      kind: 'tribe',
      color: 0xe3d27e,
      homeSector: (playerSector + 40) % SECTOR_COUNT,
      strength: 10,
    },
    {
      id: 2,
      name: 'Ash Spiral',
      kind: 'tribe',
      color: 0xe39a7e,
      homeSector: (playerSector + 120) % SECTOR_COUNT,
      strength: 11,
    },
    {
      id: 3,
      name: 'Greenwake',
      kind: 'tribe',
      color: 0xa7e37e,
      homeSector: (playerSector + 210) % SECTOR_COUNT,
      strength: 9,
    },
    {
      id: 99,
      name: 'Jungle giants',
      kind: 'giants',
      color: 0x88aa66,
      homeSector: (playerSector + 300) % SECTOR_COUNT,
      strength: 6,
    },
  ];

  for (const f of factions) {
    if (f.kind === 'giants') continue;
    claimAround(sectors, f.homeSector, f.id, f.kind === 'player' ? 2 : 3);
  }

  return {
    sectors,
    factions,
    playerSector,
    day: 0,
    dayAccum: 0,
    secondsPerDay: 90,
  };
}

function claimAround(
  sectors: SectorRecord[],
  center: number,
  factionId: number,
  radius: number,
): void {
  for (let d = -radius; d <= radius; d++) {
    const i = ((center + d) % SECTOR_COUNT + SECTOR_COUNT) % SECTOR_COUNT;
    sectors[i]!.factionId = factionId;
  }
}

/**
 * Advance strategic clock. Returns true when a day ticked.
 */
export function tickStrategicRing(
  ring: StrategicRing,
  dt: number,
  rng: Rng,
): boolean {
  ring.dayAccum += dt;
  if (ring.dayAccum < ring.secondsPerDay) return false;
  ring.dayAccum -= ring.secondsPerDay;
  ring.day += 1;
  runStrategicDay(ring, rng);
  return true;
}

function runStrategicDay(ring: StrategicRing, rng: Rng): void {
  // Mild resource drift
  for (const s of ring.sectors) {
    s.waterAbundance = clamp01(s.waterAbundance + (rng() - 0.5) * 0.02);
    s.faunaRichness = clamp01(s.faunaRichness + (rng() - 0.5) * 0.015);
  }

  // AI tribes try to expand into empty/weak neighbors
  for (const f of ring.factions) {
    if (f.kind !== 'tribe') continue;
    if (rng() > 0.55) continue;
    const owned = ownedSectors(ring, f.id);
    if (owned.length === 0) continue;
    const edge = owned[Math.floor(rng() * owned.length)]!;
    const dir = rng() < 0.5 ? 1 : -1;
    const next = ((edge + dir) % SECTOR_COUNT + SECTOR_COUNT) % SECTOR_COUNT;
    const cell = ring.sectors[next]!;
    if (cell.factionId === 0) continue; // don't eat player yet
    if (cell.factionId === f.id) continue;
    if (cell.factionId === null || rng() < 0.35) {
      cell.factionId = f.id;
      f.strength = Math.min(40, f.strength + 0.4);
    }
  }

  // Jungle giants raid a random occupied non-player sector (clear claim briefly)
  if (rng() < 0.4) {
    const giants = ring.factions.find((f) => f.kind === 'giants');
    if (giants) {
      const target = Math.floor(rng() * SECTOR_COUNT);
      const cell = ring.sectors[target]!;
      if (cell.factionId !== null && cell.factionId !== 0) {
        cell.factionId = null;
        giants.homeSector = target;
        giants.strength = Math.min(20, giants.strength + 0.2);
      }
    }
  }
}

function ownedSectors(ring: StrategicRing, factionId: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ring.sectors.length; i++) {
    if (ring.sectors[i]!.factionId === factionId) out.push(i);
  }
  return out;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function factionById(
  ring: StrategicRing,
  id: number | null,
): RingFaction | null {
  if (id === null) return null;
  return ring.factions.find((f) => f.id === id) ?? null;
}

export function sectorSummary(ring: StrategicRing, index: number): string {
  const s = ring.sectors[((index % SECTOR_COUNT) + SECTOR_COUNT) % SECTOR_COUNT]!;
  const f = factionById(ring, s.factionId);
  return `Sector ${s.index} · gas ${s.gasDensity.toFixed(2)} water ${s.waterAbundance.toFixed(2)} · ${f ? f.name : 'unclaimed'}`;
}
