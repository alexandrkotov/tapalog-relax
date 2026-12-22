// T09 · R47, R48 «Nature falls asleep»; T15 · R42 dynamics.
import { describe, expect, test } from 'vitest';
import { EngineCore } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import type { CallVoice } from '../src/audio/episodes.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type MixLevels } from '../src/audio/protocol.ts';
import { DYNAMICS, forestHush, keeperOf, mayBegin, sleepGain, sleepStretch, type Dynamics } from '../src/audio/sleep.ts';
import { SOURCE_IDS, type SourceId } from '../src/audio/sources.ts';
import { cleanRecipe, defaultTimer } from '../src/model/recipe.ts';
import { planFor } from '../src/session/session.ts';
import { calls, fan, forest } from './helpers.ts';
import { band, spectrum } from './spectrum.ts';

const mixOf = (m: Partial<MixLevels>): MixLevels => ({ ...silentMix(), ...m });
const at = (id: SourceId, minute: number) => sleepGain(id, minute / 60, null);
interface Inside { scale: Float64Array; episodes(id: string): CallVoice; progress: number }
const scaleOf = (c: EngineCore, id: SourceId) => (c as unknown as Inside).scale[SOURCE_IDS.indexOf(id)];

function engine(mix: Partial<MixLevels>, o: { minutes?: number; speed?: number; nature?: boolean; dynamics?: Dynamics } = {}): EngineCore {
  const c = new EngineCore(seeded(3), forest(), 11);
  c.setLoop('fan', fan());
  for (const id of ['birds', 'owl'] as const) c.setCalls(id, calls(id));
  c.setDynamics(o.dynamics ?? 'natural');
  c.start(1, makePlan((o.minutes ?? 60) * 60, { nature: o.nature ?? true }), mixOf(mix), 1, o.speed ?? 1);
  return c;
}
function render(c: EngineCore, seconds: number): Float32Array {
  const n = Math.round(RATE * seconds), l = new Float32Array(n), r = new Float32Array(n);
  c.render(l, r, n);
  return l;
}
/** Levels in dB, one a second. */
const levels = (x: Float32Array) => Array.from({ length: Math.floor(x.length / RATE) }, (_, s) => {
  let p = 0;
  for (let i = s * RATE; i < (s + 1) * RATE; i++) p += x[i] * x[i];
  return 10 * Math.log10(p / RATE + 1e-12);
});
const spread = (v: number[]) => { const m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); };

describe('T09 · nature falls asleep in 60 minutes (R47)', () => {
  test('15: everything sounds', () => {
    for (const id of SOURCE_IDS) expect(at(id, 15)).toBe(1);
    expect(forestHush(15 / 60)).toBe(0);
    expect(sleepStretch('birds', 15 / 60)).toBe(1);
  });
  test('30: birds are rare and quieter, the wind is still there', () => {
    expect(at('birds', 30)).toBeCloseTo(0.6, 5);
    expect(sleepStretch('birds', 0.5)).toBe(4);
    expect(at('wind', 30)).toBe(1);
  });
  test('40: no wind, no episodes; 50: no crickets; the ground stays whole', () => {
    for (const id of ['birds', 'owl', 'thunder', 'wind'] as const) {
      expect(at(id, 40)).toBeCloseTo(0, 6);
      expect(mayBegin(at(id, 39))).toBe(false);
    }
    expect(at('crickets', 40)).toBe(1);
    expect(at('crickets', 50)).toBeCloseTo(0, 6);
    for (const id of ['rain', 'ocean', 'stream', 'forest', 'fire', 'fan', 'white', 'pink', 'brown', 'green'] as const) expect(at(id, 59)).toBe(1);
  });
  test('never louder on the way, no steps', () => {
    for (const id of SOURCE_IDS) for (let k = 1; k <= 3600; k++) {
      const a = sleepGain(id, (k - 1) / 3600, null), b = sleepGain(id, k / 3600, null);
      expect(b).toBeLessThanOrEqual(a);
      expect(a - b).toBeLessThan(0.004);
    }
  });
  test('without steady ground the steadiest sound stays until the end', () => {
    expect(keeperOf(mixOf({ crickets: 0.5, wind: 0.2, owl: 0.5 }))).toBe('wind');
    expect(keeperOf(mixOf({ crickets: 0.5, owl: 0.5 }))).toBe('crickets');
    expect(keeperOf(mixOf({ wind: 0.5, rain: 0.5 }))).toBeNull();
    expect(keeperOf(mixOf({ owl: 0.5 }))).toBeNull();
    expect(sleepGain('wind', 0.9, 'wind')).toBe(1);
  });
});

describe('T09 · in the engine, clock ×60', () => {
  test('the marks come at the right time; the other sounds do not get louder', () => {
    const c = engine({ rain: 0.5, wind: 0.5, crickets: 0.5 }, { speed: 60 });
    render(c, 15);
    expect(scaleOf(c, 'wind')).toBe(1);
    render(c, 27); // 42 min: the engine follows the marks within a few seconds
    expect(scaleOf(c, 'wind')).toBeLessThan(0.15);
    expect(scaleOf(c, 'rain')).toBe(1);
    expect(c.status().sleep).toBeCloseTo(0.7, 2);
    render(c, 13);
    expect(scaleOf(c, 'crickets')).toBeLessThan(0.1);
    render(c, 6);
    expect(c.currentState).toBe('ended');
  });
  test('+15 min, twice: what fell asleep does not come back (R48)', () => {
    const c = engine({ rain: 0.5, wind: 0.5, owl: 0.5 }, { speed: 60 });
    render(c, 46);
    const asleep = scaleOf(c, 'wind');
    expect(asleep).toBeLessThan(0.05);
    c.extend();
    render(c, 3);
    c.extend();
    for (let k = 0; k < 10; k++) {
      render(c, 3);
      expect(scaleOf(c, 'wind')).toBeLessThanOrEqual(asleep);
      expect((c as unknown as Inside).episodes('owl').open).toBe(false);
    }
  });
  test('+15 min before anything sleeps moves all the marks', () => {
    const c = engine({ rain: 0.5, birds: 0.5 }, { speed: 60 });
    render(c, 5);
    c.extend();
    render(c, 13); // 18 of 75 minutes: 24 %
    expect(scaleOf(c, 'birds')).toBe(1);
  });
  test('a new session starts awake', () => {
    const c = engine({ rain: 0.5, wind: 0.5 }, { speed: 60 });
    render(c, 50);
    c.start(2, makePlan(3600, { nature: true }), mixOf({ rain: 0.5, wind: 0.5 }), 1, 60);
    expect(scaleOf(c, 'wind')).toBe(1);
    expect(c.status().sleep).toBe(0);
  });
  test('off: nothing changes to the end', () => {
    const c = engine({ rain: 0.5, wind: 0.5, birds: 0.5 }, { speed: 60, nature: false });
    render(c, 55);
    for (const id of SOURCE_IDS) expect(scaleOf(c, id)).toBe(1);
    expect(c.status().sleep).toBe(0);
  });
  test('the first quarter is bit for bit the sound without it', () => {
    const mix = { forest: 1, rain: 0.5, wind: 0.4 };
    expect(render(engine(mix), 20)).toEqual(render(engine(mix, { nature: false }), 20));
  });
  test('forest: its birds go quiet, the leaves stay', () => {
    const c = engine({ forest: 1 }, { minutes: 600 }), nature = c.nature;
    render(c, 11);
    const a = spectrum(render(c, 42));
    nature.hush = forestHush(1);
    // The core sets it every 64 frames: hold it for the comparison.
    Object.defineProperty(nature, 'hush', { get: () => forestHush(1), set: () => {} });
    const b = spectrum(render(c, 42));
    expect(band(b, 2000, 8000) - band(a, 2000, 8000)).toBeLessThan(-7);
    expect(band(b, 125, 500) - band(a, 125, 500)).toBeGreaterThan(-2);
  });
});

describe('T15 · three kinds of dynamics (R42)', () => {
  test('wind: static is evener than natural', () => {
    const [s, n] = (['static', 'natural'] as const).map(d => spread(levels(render(engine({ wind: 0.6 }, { dynamics: d, nature: false }), 72)).slice(12)));
    expect(s).toBeLessThan(n * 0.6);
  });
  test('rain: static and natural are the approved sound itself, dynamic swells slowly', () => {
    const [s, n, d] = DYNAMICS.map(k => render(engine({ rain: 0.5 }, { dynamics: k, nature: false }), 90));
    expect(s).toEqual(n);
    const a = levels(n).slice(12), b = levels(d).slice(12), diff = b.map((x, i) => x - a[i]);
    expect(Math.max(...diff) - Math.min(...diff)).toBeGreaterThan(2);
    expect(Math.max(...diff)).toBeLessThan(3.5);
    expect(Math.min(...diff)).toBeGreaterThan(-6);
    // From one second to the next hardly anything: no surprise for a sleeper.
    for (let i = 1; i < diff.length; i++) expect(Math.abs(diff[i] - diff[i - 1])).toBeLessThan(1.5);
  });
  test('fan and noises stay even in every kind', () => {
    for (const id of ['fan', 'brown'] as const) expect(render(engine({ [id]: 0.5 }, { dynamics: 'dynamic', nature: false }), 20)).toEqual(render(engine({ [id]: 0.5 }, { nature: false }), 20));
  });
  test('changed while playing: no jump, no new sources', () => {
    const c = engine({ rain: 0.5, wind: 0.3 }, { nature: false });
    const before = levels(render(c, 16)).slice(12);
    c.setDynamics('dynamic');
    const after = levels(render(c, 4));
    expect(Math.abs(after[0] - before[before.length - 1])).toBeLessThan(3);
    const silent = engine({}, { dynamics: 'dynamic', nature: false });
    expect(render(silent, 15).every(x => x === 0)).toBe(true);
  });
  test('episodes: dynamic ones may be far quieter, never much louder', () => {
    const range = (d: Dynamics) => {
      const v = (engine({ birds: 0.5 }, { dynamics: d }) as unknown as Inside).episodes('birds') as unknown as { loudness(): number };
      const x = Array.from({ length: 500 }, () => 20 * Math.log10(v.loudness()));
      return [Math.min(...x), Math.max(...x)];
    };
    const [s, n, d] = DYNAMICS.map(range);
    expect(s[1] - s[0]).toBeLessThan(1.01);
    expect(n[1] - n[0]).toBeGreaterThan(3);
    expect(d[0]).toBeLessThan(-6);
    expect(d[1]).toBeLessThanOrEqual(2);
  });
});

describe('recipes', () => {
  test('older compositions get both defaults; choices are kept; the length does not touch them (T20)', () => {
    const old = cleanRecipe({ scene: 'lake', layers: [], timer: { minutes: 30 } });
    expect(old.timer.nature).toBe(true);
    expect(old.dynamics).toBe('natural');
    const r = cleanRecipe({ scene: 'lake', layers: [], timer: { minutes: 90, nature: false }, dynamics: 'dynamic' });
    expect([r.timer.nature, r.dynamics]).toEqual([false, 'dynamic']);
    expect(cleanRecipe({ dynamics: 'wild' }).dynamics).toBe('natural');
    expect(planFor(defaultTimer()).nature).toBe(true);
    expect(planFor({ ...defaultTimer(), nature: false }).nature).toBeUndefined();
  });
});
