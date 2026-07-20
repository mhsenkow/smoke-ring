/**
 * Drifting prey flocks — spawn upwind, CW-drift past the tree, hunt for food.
 * Mobile fauna (like characters): cube clusters, not full chunk bodies.
 */

import { applyImpulse, createState, step, type CwState, DEFAULT_N } from './cw';
import { createRng, type Rng } from './rng';
import { WIND, upwindSpawnY } from './wind';

export type PreyKind = 'drifter' | 'leaf-ray' | 'tuft-moth';

export interface Prey {
  id: number;
  kind: PreyKind;
  state: CwState;
  hp: number;
  food: number;
  alive: boolean;
  /** Visual scale. */
  size: number;
  hue: number;
}

const KIND_FOOD: Record<PreyKind, number> = {
  drifter: 2,
  'leaf-ray': 3,
  'tuft-moth': 1,
};

export function spawnPreyField(
  count: number,
  seed: string,
  treeHalf = 100,
): Prey[] {
  const rng = createRng(seed + '-prey');
  const out: Prey[] = [];
  for (let i = 0; i < count; i++) {
    out.push(makePrey(i + 1, rng, treeHalf));
  }
  return out;
}

function makePrey(id: number, rng: Rng, treeHalf: number): Prey {
  const kinds: PreyKind[] = ['drifter', 'leaf-ray', 'tuft-moth'];
  const kind = kinds[Math.floor(rng() * kinds.length)]!;
  const y = upwindSpawnY(rng, 60, 160);
  return {
    id,
    kind,
    state: createState({
      x: (rng() - 0.5) * treeHalf * 0.9,
      y,
      z: (rng() - 0.5) * 40,
      vx: (rng() - 0.5) * 0.2,
      vy: WIND.y + (rng() - 0.5) * 0.15,
      vz: (rng() - 0.5) * 0.15,
    }),
    hp: 1,
    food: KIND_FOOD[kind],
    alive: true,
    size: 0.7 + rng() * 0.8,
    hue: 0.08 + rng() * 0.2,
  };
}

export function tickPrey(prey: Prey[], dt: number, n = DEFAULT_N): void {
  for (const p of prey) {
    if (!p.alive) continue;
    // Mild wind bias + CW
    p.state = step(
      p.state,
      dt,
      {
        thrustY: WIND.y * 0.08,
        drag: 0.01,
      },
      n,
    );
    // Despawn far downwind / too far Out-In
    if (p.state.y < -180 || Math.abs(p.state.x) > 160) {
      p.alive = false;
    }
  }
}

/** Respawn dead slots upwind so the sky stays alive. */
export function respawnPrey(
  prey: Prey[],
  rng: Rng,
  treeHalf: number,
  chance = 0.02,
): void {
  for (let i = 0; i < prey.length; i++) {
    const p = prey[i]!;
    if (p.alive) continue;
    if (rng() > chance) continue;
    prey[i] = makePrey(p.id, rng, treeHalf);
  }
}

/**
 * Hunt nearest prey in reach. Returns food gained.
 */
export function tryHuntPrey(
  prey: Prey[],
  px: number,
  py: number,
  pz: number,
  reach = 10,
): { food: number; kind: PreyKind | null } {
  let best: Prey | null = null;
  let bestD = Infinity;
  for (const p of prey) {
    if (!p.alive) continue;
    const d = Math.hypot(p.state.x - px, p.state.y - py, p.state.z - pz);
    if (d < reach + p.size && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (!best) return { food: 0, kind: null };
  best.alive = false;
  best.hp = 0;
  return { food: best.food, kind: best.kind };
}

/** Nudge prey when a wing-pod wakes the flock. */
export function scarePrey(prey: Prey[], px: number, py: number, pz: number): void {
  for (const p of prey) {
    if (!p.alive) continue;
    const d = Math.hypot(p.state.x - px, p.state.y - py, p.state.z - pz);
    if (d > 25) continue;
    const inv = 1 / (d + 0.5);
    p.state = applyImpulse(
      p.state,
      (p.state.x - px) * inv * 0.8,
      (p.state.y - py) * inv * 0.8,
      (p.state.z - pz) * inv * 0.8,
    );
  }
}
