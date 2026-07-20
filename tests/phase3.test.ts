import { describe, expect, it } from 'vitest';
import {
  closestApproach,
  impulseToReach,
  sampleTrajectory,
  solveCoastVelocity,
} from '../src/sim/ballistics';
import { createState, propagate, DEFAULT_N } from '../src/sim/cw';
import { spawnPreyField, tickPrey, tryHuntPrey } from '../src/sim/prey';
import { createWingPod, mountWingPod, tickWingPod } from '../src/sim/wingPod';
import {
  createEmptySave,
  deserializeSave,
  serializeSave,
  SAVE_VERSION,
} from '../src/save/save';

describe('ballistics', () => {
  it('samples a coasting CW arc', () => {
    const s = createState({ x: 10, y: 0, z: 0, vx: 0, vy: 1, vz: 0 });
    const samples = sampleTrajectory(s, 20, 20);
    expect(samples.length).toBe(21);
    expect(samples[0]!.y).toBe(0);
    expect(samples.at(-1)!.y).not.toBe(0);
  });

  it('solves coast velocity to a target (rhyme-friendly)', () => {
    const from = createState({ x: 0, y: 0, z: 0 });
    const T = 15;
    const target = { x: 8, y: -20, z: 3 };
    const v = solveCoastVelocity(from, target.x, target.y, target.z, T);
    expect(v).not.toBeNull();
    const coast = createState({
      ...from,
      vx: v!.vx,
      vy: v!.vy,
      vz: v!.vz,
    });
    const arrived = propagate(coast, T, DEFAULT_N);
    expect(arrived.x).toBeCloseTo(target.x, 5);
    expect(arrived.y).toBeCloseTo(target.y, 5);
    expect(arrived.z).toBeCloseTo(target.z, 5);
  });

  it('impulseToReach matches solve', () => {
    const from = createState({ x: 2, y: 1, z: 0, vx: 0.1, vy: 0, vz: 0 });
    const imp = impulseToReach(from, 5, -10, 0, 12);
    expect(imp).not.toBeNull();
    const near = closestApproach(
      createState({
        ...from,
        vx: from.vx + imp!.dvx,
        vy: from.vy + imp!.dvy,
        vz: from.vz + imp!.dvz,
      }),
      5,
      -10,
      0,
      12,
      30,
    );
    expect(near.dist).toBeLessThan(0.5);
  });
});

describe('prey', () => {
  it('spawns upwind and can be hunted', () => {
    const prey = spawnPreyField(5, 'prey-test', 80);
    expect(prey.some((p) => p.state.y > 50)).toBe(true);
    tickPrey(prey, 1);
    const p = prey[0]!;
    p.state.x = 0;
    p.state.y = 0;
    p.state.z = 0;
    const r = tryHuntPrey(prey, 0, 0, 0, 5);
    expect(r.food).toBeGreaterThan(0);
    expect(p.alive).toBe(false);
  });
});

describe('wing pod', () => {
  it('mounts and burns fuel under thrust', () => {
    const pod = createWingPod({ x: 0, y: 0, z: 0 });
    expect(mountWingPod(pod, 1, 0, 0)).toBe(true);
    const fuel0 = pod.fuel;
    tickWingPod(pod, { thrustX: 0, thrustY: 1, thrustZ: 0 }, 0.5);
    expect(pod.fuel).toBeLessThan(fuel0);
    expect(pod.state.y).not.toBe(0);
  });
});

describe('save v2', () => {
  it('roundtrips snapshot envelope', () => {
    const save = createEmptySave('ring', 99);
    save.data.player.food = 4;
    const again = deserializeSave(serializeSave(save));
    expect(again.version).toBe(SAVE_VERSION);
    expect(again.data.player.food).toBe(4);
  });
});
