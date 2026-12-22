// P2 sound sources and the generalised mixer (R05, R11, R12, R34).
import { isEpisodic } from '../src/audio/episodes.ts';
import { describe, expect, test } from 'vitest';
import { EngineCore, PEAK_CEILING, SCENE_GLIDE_SECONDS } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { NatureMix, RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type MixLevels } from '../src/audio/protocol.ts';
import { createVoice, EXTRA_SOURCES, LoopVoice, SOURCE_IDS, SOURCES } from '../src/audio/sources.ts';
import { fan, forest } from './helpers.ts';

const loop = forest();
const mix = (m: Partial<MixLevels>): MixLevels => ({ ...silentMix(), ...m });

function rms(core: EngineCore, seconds: number): { rms: number; peak: number } {
  const n = 1024, l = new Float32Array(n), r = new Float32Array(n);
  let sum = 0, count = 0, peak = 0;
  for (let k = 0; k < Math.ceil(seconds * RATE / n); k++) {
    core.render(l, r, n);
    for (let i = 0; i < n; i++) { sum += l[i] * l[i] + r[i] * r[i]; count += 2; peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i])); }
  }
  return { rms: Math.sqrt(sum / count), peak };
}

// Birds, owl and thunder come and go: tests/episodes.test.ts.
const STEADY = EXTRA_SOURCES.filter(id => !isEpisodic(id));

describe('Synthesised voices', () => {
  for (const id of STEADY) {
    test(id + ': finite, bounded, centred and not silent', () => {
      const v = createVoice(id, 42);
      if (v instanceof LoopVoice) v.load(fan());
      let sum = 0, sq = 0, peak = 0;
      const n = RATE * 20;
      for (let i = 0; i < n; i++) {
        v.next();
        for (const x of [v.left, v.right]) {
          sum += x; sq += x * x; peak = Math.max(peak, Math.abs(x));
        }
      }
      expect(Number.isFinite(sq)).toBe(true); // one NaN or infinity would stay in the sum
      const rmsV = Math.sqrt(sq / (2 * n));
      expect(Math.abs(sum / (2 * n))).toBeLessThan(0.01);
      expect(rmsV).toBeGreaterThan(0.005);
      expect(peak).toBeLessThan(1.5);
    });
  }

  test('each source at its library level sits within 9 dB of P0 rain at 50 %', () => {
    const ref = new EngineCore(seeded(3), loop, 11);
    ref.start(1, makePlan(120), mix({ rain: 0.5 }), 1);
    const rain = rms(ref, 20).rms;
    for (const id of STEADY) {
      const c = new EngineCore(seeded(3), loop, 11);
      c.setLoop('fan', fan());
      c.start(1, makePlan(120), mix({ [id]: SOURCES[id].start / 100 }), 1);
      const db = 20 * Math.log10(rms(c, 20).rms / rain);
      expect(Math.abs(db), id + ' ' + db.toFixed(1) + ' dB').toBeLessThan(9);
    }
  });

  test('P2 voices never change the P0 samples (they have their own generators)', () => {
    const a = new NatureMix(seeded(5), loop), b = new EngineCore(seeded(5), loop, 99);
    b.start(1, makePlan(600), mix({ forest: 1, rain: 0.5 }), 1);
    const l = new Float32Array(1), r = new Float32Array(1);
    // Skip the 10 s fade-in of the plan: compare where the envelope is 1.
    for (let i = 0; i < RATE * 12; i++) {
      a.next(0.5, 0, 1);
      b.render(l, r, 1);
      if (i > RATE * 10.1) expect(l[0]).toBeCloseTo(a.left, 6);
    }
  });

  test('balance on: P0 headroom covers all layers; off: fixed 0.72 and the limiter holds −1 dBFS', () => {
    const on = new EngineCore(seeded(4), loop, 5), off = new EngineCore(seeded(4), loop, 5);
    const all = mix({ forest: 1, rain: 1, ocean: 1, stream: 1, wind: 1, fire: 1, crickets: 1 });
    on.start(1, makePlan(120), all, 1, 1, true);
    off.start(1, makePlan(120), all, 1, 1, false);
    const a = rms(on, 15), b = rms(off, 15);
    expect(b.rms).toBeGreaterThan(a.rms * 2);
    expect(b.peak).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
    expect(a.peak).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
  });
});

describe('R05 · scene change while playing', () => {
  test('equal-power glide over 4 s, no restart, no jump', () => {
    const c = new EngineCore(seeded(8), loop, 8);
    c.start(1, makePlan(600), mix({ forest: 1, ocean: 0.2 }), 1);
    const n = 256, l = new Float32Array(n), r = new Float32Array(n);
    for (let k = 0; k < RATE * 12 / n; k++) c.render(l, r, n);
    const t0 = c.time;
    c.setMix(mix({ fire: 0.8 }), SCENE_GLIDE_SECONDS);
    const raw = (c as unknown as { level: Float64Array }).level;
    const lv = Object.defineProperties({}, Object.fromEntries(SOURCE_IDS.map((id, k) => [id, { get: () => raw[k] }]))) as MixLevels;
    let worst = 0, prevForest = lv.forest;
    for (let k = 0; k < RATE * 5 / n; k++) {
      c.render(l, r, n);
      // Leaving and entering layers keep constant power; levels only move one way.
      worst = Math.max(worst, Math.abs(lv.forest ** 2 + (lv.fire / 0.8) ** 2 - 1));
      expect(lv.forest).toBeLessThanOrEqual(prevForest);
      prevForest = lv.forest;
    }
    expect(worst).toBeLessThan(0.01);
    expect(c.time - t0).toBeCloseTo(5, 1); // the session clock kept running
    expect(c.status().state).toBe('playing');
    // After the glide the forest is gone and the fire is at its level.
    expect(lv.forest).toBe(0);
    expect(lv.fire).toBeCloseTo(0.8, 6);
  });
  test('a second change mid-glide starts from the level reached', () => {
    const c = new EngineCore(seeded(8), loop, 8);
    c.start(1, makePlan(600), mix({ forest: 1 }), 1);
    const n = 256, l = new Float32Array(n), r = new Float32Array(n);
    c.setMix(mix({ fire: 1 }), 4);
    for (let k = 0; k < RATE * 2 / n; k++) c.render(l, r, n);
    const raw = (c as unknown as { level: Float64Array }).level;
    const lv = Object.defineProperties({}, Object.fromEntries(SOURCE_IDS.map((id, k) => [id, { get: () => raw[k] }]))) as MixLevels;
    const mid = lv.fire;
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    c.setMix(mix({ forest: 1 }), 4);
    c.render(l, r, 1);
    expect(Math.abs(lv.fire - mid)).toBeLessThan(0.01);
  });
});
