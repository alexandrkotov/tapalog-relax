// T03 / R12 · The approved P0 sound is preserved sample for sample.
import { describe, expect, test } from 'vitest';
import { NatureMix, RATE, readForest, seeded } from '../src/audio/nature.ts';
import { forest, p0 } from './helpers.ts';

const loop = forest();

describe('P0 parity (approved sound)', () => {
  const mixes: [string, number[]][] = [
    ['forest 100 + rain 50 (P1 start)', [0.5, 0, 1]],
    ['rain only', [0.65, 0, 0]],
    ['surf only', [0, 1, 0]],
    ['all three', [0.65, 0.4, 0.25]],
    ['quiet rain 20 + forest 80', [0.2, 0, 0.8]],
  ];
  for (const [name, levels] of mixes) {
    test(name + ' matches p0/mix.mjs where the P0 envelope is flat', async () => {
      const P0 = await p0();
      const [rain, ocean, trees] = levels;
      const length = 30;
      const wav = new Int16Array(P0.render(length, levels, seeded(5), loop), 44);
      const stereo = trees > 0;
      const mix = new NatureMix(seeded(5), loop);
      // P0 envelope is exactly 1 from 2 s to length/2.
      const from = 2 * RATE, to = length / 2 * RATE;
      let compared = 0;
      for (let i = 0; i < to; i++) {
        mix.next(rain, ocean, trees);
        if (i < from) continue;
        const l = Math.round(32767 * Math.max(-1, Math.min(1, mix.left))) || 0; // Int16 has no -0
        const r = Math.round(32767 * Math.max(-1, Math.min(1, mix.right))) || 0;
        if (stereo) {
          expect(l).toBe(wav[i * 2]);
          expect(r).toBe(wav[i * 2 + 1]);
        } else {
          expect(l).toBe(wav[i]);
          expect(r).toBe(l);
        }
        compared++;
      }
      expect(compared).toBe(13 * RATE);
    });
  }

  test('greenfield.wav is validated like P0', () => {
    expect(loop.length).toBe(42 * RATE * 2);
    expect(() => readForest(new ArrayBuffer(10))).toThrow(/Invalid/);
  });

  test('forest muted: recording keeps running, rain and surf unchanged', () => {
    const a = new NatureMix(seeded(9), loop), b = new NatureMix(seeded(9), null);
    for (let i = 0; i < RATE * 3; i++) {
      a.next(0.5, 0.3, 0);
      b.next(0.5, 0.3, 0);
      expect(a.left).toBe(b.left);
    }
  });
});
