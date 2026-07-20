/**
 * Compact game-state digest for Kendy (≤ ~2k tokens / ~8k chars).
 * Pure function — regenerated per call, never cached stale.
 */

export interface DigestInput {
  seed: string;
  tick: number;
  tree: {
    health: number;
    hydration: number;
    integrity: number;
    orbitOffset: number;
    snapped: boolean;
    crisis: string | null;
  };
  colony: {
    food: number;
    water: number;
    cisterns: number;
    hutsDone: number;
    hutsTotal: number;
    mineQueue: number;
    pathQueue: number;
    plazaQueue: number;
    gardenQueue: number;
    energy?: number;
  };
  tribe: {
    count: number;
    avgHunger: number;
    mining: number;
    building: number;
    gardening: number;
    gathering?: number;
  };
  sky: {
    pondsAlive: number;
    tethered: number;
    preyAlive: number;
    fire: number;
  };
  player: {
    hunger: number;
    food: number;
    mode: string;
  };
}

export const DIGEST_VERSION = 1;
/** Soft cap for unit tests (~2k tokens ≈ 8k chars). */
export const DIGEST_CHAR_BUDGET = 8000;

export function digestGameState(s: DigestInput): string {
  const lines = [
    `digest v${DIGEST_VERSION}`,
    `seed ${s.seed} tick ${s.tick}`,
    `tree hp ${s.tree.health.toFixed(0)} hyd ${s.tree.hydration.toFixed(0)} integ ${s.tree.integrity.toFixed(0)} orbit ${s.tree.orbitOffset.toFixed(1)}${s.tree.snapped ? ' SNAPPED' : ''}`,
    s.tree.crisis ? `crisis ${s.tree.crisis}` : 'crisis none',
    `colony food ${s.colony.food} water ${s.colony.water.toFixed(0)} energy ${(s.colony.energy ?? 0).toFixed(1)} cisterns ${s.colony.cisterns} huts ${s.colony.hutsDone}/${s.colony.hutsTotal}`,
    `queues mine ${s.colony.mineQueue} path ${s.colony.pathQueue} plaza ${s.colony.plazaQueue} garden ${s.colony.gardenQueue}`,
    `tribe ${s.tribe.count} hunger ${s.tribe.avgHunger.toFixed(0)} jobs mine ${s.tribe.mining} gather ${s.tribe.gathering ?? 0} build ${s.tribe.building} garden ${s.tribe.gardening}`,
    `sky ponds ${s.sky.pondsAlive} tethered ${s.sky.tethered} prey ${s.sky.preyAlive} fire ${s.sky.fire}`,
    `chairman hunger ${s.player.hunger.toFixed(0)} bag-food ${s.player.food} mode ${s.player.mode}`,
    'rhyme: East→Out, Out→West, West→In, In→East',
  ];
  const text = lines.join('\n');
  if (text.length <= DIGEST_CHAR_BUDGET) return text;
  return text.slice(0, DIGEST_CHAR_BUDGET - 1) + '…';
}
