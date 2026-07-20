import { describe, expect, it } from 'vitest';
import {
  DIGEST_CHAR_BUDGET,
  digestGameState,
  type DigestInput,
} from '../src/ai/digest';
import {
  buildKendyFallbackReply,
  parseKendyStructured,
} from '../src/ai/kendy';
import { aiClient } from '../src/ai/aiClient';

function sampleDigest(over: Partial<DigestInput> = {}): DigestInput {
  return {
    seed: 'test',
    tick: 100,
    tree: {
      health: 80,
      hydration: 40,
      integrity: 70,
      orbitOffset: 1,
      snapped: false,
      crisis: null,
    },
    colony: {
      food: 12,
      water: 10,
      cisterns: 1,
      hutsDone: 1,
      hutsTotal: 3,
      mineQueue: 5,
      pathQueue: 4,
      plazaQueue: 3,
      gardenQueue: 2,
    },
    tribe: { count: 10, avgHunger: 70, mining: 2, building: 1, gardening: 1 },
    sky: { pondsAlive: 3, tethered: 1, preyAlive: 8, fire: 0 },
    player: { hunger: 75, food: 0, mode: 'walk' },
    ...over,
  };
}

describe('Kendy digest', () => {
  it('stays under the char budget', () => {
    const text = digestGameState(sampleDigest());
    expect(text.length).toBeLessThan(DIGEST_CHAR_BUDGET);
    expect(text).toContain('digest v1');
    expect(text).toContain('rhyme');
  });
});

describe('Kendy fallback counsel', () => {
  it('flags drought and returns structured suggestions', () => {
    const reply = buildKendyFallbackReply(
      sampleDigest({
        tree: {
          health: 70,
          hydration: 10,
          integrity: 80,
          orbitOffset: 0,
          snapped: false,
          crisis: 'Drought',
        },
      }),
    );
    expect(reply.text.toLowerCase()).toMatch(/hydrat|pond|cistern|drought/);
    const parsed = parseKendyStructured(reply.text);
    expect(parsed.suggestions.length).toBeGreaterThan(0);
  });

  it('answers through aiClient kendy channel', async () => {
    const d = sampleDigest({ tree: { ...sampleDigest().tree, snapped: true } });
    aiClient.configure({
      preferLive: false,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'llama3.2',
      apiKey: '',
    });
    aiClient.setKendyDigest(d);
    const res = await aiClient.request({
      channel: 'kendy',
      messages: [{ role: 'user', content: 'What should we do?' }],
    });
    expect(res.fromFallback).toBe(true);
    expect(res.text.toLowerCase()).toMatch(/snap/);
  });
});
