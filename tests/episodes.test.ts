// T16 · R45, R46, R53: birds, owl and far thunder.
import { describe, expect, test } from 'vitest';
import { EngineCore } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { CALLS, CallVoice, cleanEvery, EPISODIC, EVERY_AUTO, EVERY_STEPS, gapOf, ThunderVoice, type Gap } from '../src/audio/episodes.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type MixLevels } from '../src/audio/protocol.ts';
import { cleanRecipe, cloneRecipe, gapsOf, sameRecipe } from '../src/model/recipe.ts';
import { DICTS } from '../src/ui/i18n.ts';
import { calls, forest } from './helpers.ts';
import { loudness, spectrum } from './spectrum.ts';

/** The parts of a voice the tests look into. */
interface Inside { draw(gap?: Gap): number; begin(): void; wait: number; gap: Gap; cues: readonly (readonly [number, number])[] }
const inside = (v: CallVoice | ThunderVoice) => v as unknown as Inside;
const make = (id: (typeof EPISODIC)[number], seed: number) => {
  if (id === 'thunder') return new ThunderVoice(seed);
  const v = new CallVoice(seed, id);
  v.load(calls(id));
  return v;
};
/** Frames until the voice starts / stops sounding. */
const until = (v: CallVoice | ThunderVoice, sounding: boolean, limit = 60 * RATE) => {
  let n = 0;
  while (v.sounding !== sounding && n < limit) { v.next(); n++; }
  return n / RATE;
};
const engine = (mix: Partial<MixLevels>, loaded = true) => {
  const c = new EngineCore(seeded(3), forest(), 11);
  if (loaded) for (const id of ['birds', 'owl'] as const) c.setCalls(id, calls(id));
  c.start(1, makePlan(3600), { ...silentMix(), ...mix }, 1);
  return c;
};
const render = (c: EngineCore, seconds: number) => {
  const n = Math.round(RATE * seconds), l = new Float32Array(n), r = new Float32Array(n);
  c.render(l, r, n);
  return l;
};
const peakOf = (x: Float32Array) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };

describe('T16 · pauses (R45)', () => {
  test('the owl: 10–20, 5–10, 2–5 minutes and 30–120 seconds', () => {
    expect(EVERY_STEPS.owl).toEqual([[600, 1200], [300, 600], [120, 300], [30, 120]]);
  });
  test('1000 pauses in every range stay inside it and use all of it', () => {
    for (const id of EPISODIC) for (const every of [undefined, 0, 1, 2, 3, [20, 45]] as const) {
      const v = make(id, 5), gap = gapOf(id, every);
      v.setGap(gap);
      let low = Infinity, high = 0;
      for (let k = 0; k < 1000; k++) {
        const s = inside(v).draw() / RATE;
        low = Math.min(low, s);
        high = Math.max(high, s);
      }
      const span = gap[1] - gap[0];
      expect(low).toBeGreaterThanOrEqual(gap[0] - 0.001);
      expect(high).toBeLessThanOrEqual(gap[1] + 0.001);
      expect(low).toBeLessThan(gap[0] + span * 0.05);
      expect(high).toBeGreaterThan(gap[1] - span * 0.05);
    }
  });
  test('rendered: a call, then a pause of the chosen length', () => {
    const v = make('birds', 9);
    v.setGap([5, 10]);
    v.wake();
    expect(until(v, true)).toBeLessThanOrEqual(5.01);
    for (let k = 0; k < 6; k++) {
      expect(until(v, false)).toBeLessThan(5);
      const pause = until(v, true);
      expect(pause).toBeGreaterThanOrEqual(4.99);
      expect(pause).toBeLessThanOrEqual(10.01);
    }
  });
  test('a shorter range cuts a long wait at once', () => {
    const v = make('owl', 3);
    v.setGap([600, 1200]);
    inside(v).wait = 1000 * RATE;
    v.setGap([30, 120]);
    expect(inside(v).wait / RATE).toBeLessThanOrEqual(120);
  });
  test('bounds: equal ones work, reversed and impossible ones are refused', () => {
    expect(cleanEvery([60, 60])).toEqual([60, 60]);
    for (const bad of [[120, 30], [0, 10], [5, 99999], [NaN, 10], [10], 4, -1, 'often', null]) expect(cleanEvery(bad)).toBeUndefined();
    const v = make('owl', 1);
    v.setGap([60, 60]);
    expect(inside(v).draw()).toBe(60 * RATE);
  });
  test('added while playing: heard within 5 s; a new session: after the fade-in', () => {
    const c = engine({ rain: 0.5 });
    render(c, 1);
    const owl = (c as unknown as { episodes(id: string): CallVoice }).episodes('owl');
    c.setMix({ ...silentMix(), rain: 0.5, owl: 0.5 });
    render(c, 5.2);
    expect(owl.current).toBeGreaterThanOrEqual(0);
    c.start(2, makePlan(3600), { ...silentMix(), owl: 0.5 }, 1);
    expect(owl.sounding).toBe(false);
    expect(inside(owl).wait / RATE).toBeGreaterThanOrEqual(10);
    expect(inside(owl).wait / RATE).toBeLessThanOrEqual(18);
  });
});

describe('T16 · variants (R46)', () => {
  for (const id of ['birds', 'owl'] as const) {
    test(id + ': 1000 calls, never the same twice in a row, every one is used', () => {
      const v = make(id, 21) as CallVoice, seen = new Set<number>();
      let last = -1;
      for (let k = 0; k < 1000; k++) {
        inside(v).begin();
        expect(v.current).not.toBe(last);
        seen.add(last = v.current);
      }
      expect(seen.size).toBe(CALLS[id].cues.length);
    });
    test(id + ': the calls fill the file, start and end in silence', () => {
      const pcm = calls(id);
      let end = 0;
      for (const [at, n] of CALLS[id].cues) {
        expect(at).toBeGreaterThanOrEqual(end);
        end = at + n;
        expect(Math.abs(pcm[at])).toBeLessThan(40);
        expect(Math.abs(pcm[end - 1])).toBeLessThan(40);
      }
      expect(end).toBeLessThanOrEqual(CALLS[id].frames);
    });
  }
  test('a single call does not hang the voice', () => {
    const v = make('owl', 4) as CallVoice;
    inside(v).cues = [CALLS.owl.cues[0]];
    v.setGap([5, 5]);
    for (let k = 0; k < 3; k++) { until(v, true); expect(v.current).toBe(0); until(v, false); }
    expect(v.sounding).toBe(false);
  });
});

describe('R53 · far thunder never startles', () => {
  test('40 rolls: soft, slow to rise, dark, back to silence', () => {
    for (let k = 0; k < 40; k++) {
      const v = new ThunderVoice(900 + k * 31);
      v.wake();
      until(v, true);
      const x = new Float32Array(13 * RATE);
      for (let i = 0; i < x.length; i++) { v.next(); x[i] = Math.max(Math.abs(v.left), Math.abs(v.right)) * 0.36; }
      // At the library level, no louder than half of full scale.
      expect(peakOf(x)).toBeLessThan(0.5);
      // The first half second stays far below the loudest place: no clap.
      expect(peakOf(x.subarray(0, RATE / 2))).toBeLessThan(peakOf(x) * 0.5);
      until(v, false);
      expect(v.left).toBe(0);
    }
  });
});

describe('episodes in the mix', () => {
  test('waiting for an owl costs the rest nothing, even where the balance is at work', () => {
    // Channel levels above 1 in sum: P0's headroom divides the whole mix.
    const a = render(engine({ forest: 1, rain: 0.5 }), 9.9), b = render(engine({ forest: 1, rain: 0.5, owl: 1, thunder: 1 }), 9.9);
    expect(peakOf(a)).toBeGreaterThan(0.01);
    expect(b).toEqual(a);
  });
  test('without the recording the channel is silent', () => {
    expect(peakOf(render(engine({ owl: 1, birds: 1 }, false), 20))).toBe(0);
    expect(() => new CallVoice(1, 'owl').load(new Int16Array(5))).toThrow(/length/);
  });
  test('at the library level: near rain at 50 %, never far above', () => {
    // The loudest 0.4 s, A-weighted.
    const loud = (x: Float32Array) => { let m = -200; for (let i = 0; i + 8192 <= x.length; i += 4096) m = Math.max(m, loudness(spectrum(x.subarray(i, i + 8192)))); return m; };
    const rain = loud(render(engine({ rain: 0.5 }), 20));
    for (const id of EPISODIC) {
      const x = loud(render(engine({ [id]: 0.5 }), 34)) - rain;
      expect(x, `${id} ${x.toFixed(1)} dB`).toBeGreaterThan(-9);
      expect(x, `${id} ${x.toFixed(1)} dB`).toBeLessThan(6);
    }
  });
});

describe('recipes and texts', () => {
  test('the choice is kept with the composition; a damaged one becomes automatic', () => {
    const r = cleanRecipe({ scene: 'lake', layers: [
      { source: 'owl', level: 50, on: true, every: 1 }, { source: 'birds', level: 40, on: true, every: [20, 45] },
      { source: 'thunder', level: 40, on: true, every: [90, 10] }, { source: 'rain', level: 40, on: true, every: 2 }] });
    expect(r.layers.map(l => l.every)).toEqual([1, [20, 45], undefined, undefined]);
    expect('every' in r.layers[2]).toBe(false);
    expect(gapsOf(r)).toEqual({ owl: [300, 600], birds: [20, 45], thunder: EVERY_AUTO.thunder });
    expect(sameRecipe(r, cleanRecipe(JSON.parse(JSON.stringify(cloneRecipe(r)))))).toBe(true);
  });
  test('the recordings are credited in four languages', () => {
    for (const d of Object.values(DICTS)) for (const id of ['birds', 'owl'] as const) expect(d[`library.origin.${id}`]).toMatch(/CC0/);
  });
});
