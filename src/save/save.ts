/**
 * Versioned save envelope + lightweight game snapshot (IndexedDB later).
 */

export const SAVE_VERSION = 3;
export const SAVE_SLOT_KEY = 'smoke-ring-save-v3';

export interface SaveEnvelope {
  version: number;
  seed: string;
  tick: number;
  data: GameSnapshot;
}

export interface GameSnapshot {
  player: {
    x: number;
    y: number;
    z: number;
    hunger: number;
    food: number;
  };
  inventory: {
    bark: number;
    wood: number;
    foliage: number;
    water: number;
    hut: number;
    fire: number;
  };
  stockpileFood: number;
  colonyEnergy?: number;
  colonyTier?: number;
  bedsPlanted?: number;
  stockpileBark?: number;
  stockpileWood?: number;
  stockpileSeeds?: number;
  cisternWater: number[];
  vitals: {
    health: number;
    hydration: number;
    integrity: number;
    orbitOffset: number;
  };
  wing: {
    fuel: number;
    dockX: number;
    dockY: number;
    dockZ: number;
    mounted: boolean;
    state?: {
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      vz: number;
    };
  };
  fireCells: string[];
  tribe: Array<{
    id: number;
    x: number;
    y: number;
    z: number;
    hunger: number;
    food: number;
  }>;
  ponds: Array<{
    id: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    tethered: boolean;
    alive: boolean;
  }>;
  timeSpeed: number;
}

export function createEmptySave(seed: string, tick = 0): SaveEnvelope {
  return {
    version: SAVE_VERSION,
    seed,
    tick,
    data: {
      player: { x: 0, y: 0, z: 0, hunger: 80, food: 0 },
      inventory: { bark: 8, wood: 4, foliage: 0, water: 0, hut: 6, fire: 2 },
      stockpileFood: 12,
      cisternWater: [],
      vitals: { health: 88, hydration: 55, integrity: 92, orbitOffset: 0 },
      wing: { fuel: 40, dockX: 0, dockY: 0, dockZ: 0, mounted: false },
      fireCells: [],
      tribe: [],
      ponds: [],
      timeSpeed: 1,
    },
  };
}

export function serializeSave(save: SaveEnvelope): string {
  return JSON.stringify(save);
}

export function deserializeSave(json: string): SaveEnvelope {
  const parsed = JSON.parse(json) as SaveEnvelope;
  if (typeof parsed.version !== 'number') {
    throw new Error('Invalid save: missing version');
  }
  return migrate(parsed);
}

export function migrate(save: SaveEnvelope): SaveEnvelope {
  if (save.version > SAVE_VERSION) {
    throw new Error(
      `Save version ${save.version} is newer than supported ${SAVE_VERSION}`,
    );
  }
  if (save.version < 2) {
    const next = createEmptySave(save.seed, save.tick);
    next.version = SAVE_VERSION;
    return next;
  }
  if (save.version < 3) {
    const d = save.data as GameSnapshot;
    d.fireCells = d.fireCells ?? [];
    d.tribe = d.tribe ?? [];
    d.ponds = d.ponds ?? [];
    save.version = 3;
  }
  return save;
}

export function saveToLocalStorage(save: SaveEnvelope): void {
  localStorage.setItem(SAVE_SLOT_KEY, serializeSave(save));
}

export function loadFromLocalStorage(): SaveEnvelope | null {
  const raw = localStorage.getItem(SAVE_SLOT_KEY);
  if (!raw) return null;
  try {
    return deserializeSave(raw);
  } catch {
    return null;
  }
}

/** Simple RLE for Uint8 voxel diffs. */
export function rleEncode(data: Uint8Array): number[] {
  const out: number[] = [];
  if (data.length === 0) return out;
  let value = data[0]!;
  let run = 1;
  for (let i = 1; i < data.length; i++) {
    const v = data[i]!;
    if (v === value && run < 255) {
      run++;
    } else {
      out.push(run, value);
      value = v;
      run = 1;
    }
  }
  out.push(run, value);
  return out;
}

export function rleDecode(encoded: number[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let i = 0;
  for (let e = 0; e < encoded.length; e += 2) {
    const run = encoded[e]!;
    const value = encoded[e + 1]!;
    for (let r = 0; r < run; r++) {
      out[i++] = value;
    }
  }
  return out;
}
