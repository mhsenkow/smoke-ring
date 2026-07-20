import { describe, expect, it } from 'vitest';
import {
  createEmptySave,
  deserializeSave,
  rleDecode,
  rleEncode,
  serializeSave,
  SAVE_VERSION,
} from '../src/save/save';

describe('save envelope', () => {
  it('roundtrips JSON', () => {
    const save = createEmptySave('test-seed', 42);
    save.data.player.food = 7;
    const again = deserializeSave(serializeSave(save));
    expect(again.seed).toBe('test-seed');
    expect(again.tick).toBe(42);
    expect(again.version).toBe(SAVE_VERSION);
    expect(again.data.player.food).toBe(7);
  });
});

describe('RLE voxel diffs', () => {
  it('encodes and decodes a flat buffer', () => {
    const src = new Uint8Array([0, 0, 0, 1, 1, 2, 2, 2, 2]);
    const encoded = rleEncode(src);
    expect(encoded).toEqual([3, 0, 2, 1, 4, 2]);
    const decoded = rleDecode(encoded, src.length);
    expect(Array.from(decoded)).toEqual(Array.from(src));
  });
});
