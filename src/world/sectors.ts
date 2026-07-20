/**
 * Sector streaming stub (Phase 6).
 * Strategic layer: 360 sectors on a circle.
 */

export const SECTOR_COUNT = 360;

export interface SectorRecord {
  index: number;
  gasDensity: number;
  waterAbundance: number;
  floraRichness: number;
  faunaRichness: number;
  factionId: number | null;
}

export function createEmptySector(index: number): SectorRecord {
  return {
    index: ((index % SECTOR_COUNT) + SECTOR_COUNT) % SECTOR_COUNT,
    gasDensity: 1,
    waterAbundance: 0.5,
    floraRichness: 0.5,
    faunaRichness: 0.5,
    factionId: null,
  };
}
