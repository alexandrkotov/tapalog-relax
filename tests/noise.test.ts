// R52, R53: coloured noise (synthesised, no loop), the fan (a recording) and the fire.
import { describe, expect, test } from 'vitest';
import { EngineCore, PEAK_CEILING } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { isEpisodic } from '../src/audio/episodes.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type MixLevels } from '../src/audio/protocol.ts';
import { createVoice, LoopVoice, SOURCES, type ExtraId, type SourceId } from '../src/audio/sources.ts';
import { cleanRecipe, mixOf } from '../src/model/recipe.ts';
import { DICTS } from '../src/ui/i18n.ts';
import { fan, forest } from './helpers.ts';
import { band, loudness, spectrum } from './spectrum.ts';

const NOISES = ['white', 'pink', 'brown', 'green'] as const;
const NEW = ['fan', ...NOISES] as const;

function voice(id: ExtraId, seconds: number, seed = 42): [Float32Array, Float32Array] {
  const v = createVoice(id, seed), n = RATE * seconds;
  if (v instanceof LoopVoice) v.load(fan());
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { v.next(); l[i] = v.left; r[i] = v.right; }
  return [l, r];
}
const octaves = (id: ExtraId) => {
  const s = spectrum(voice(id, 40)[0]);
  return [125, 250, 500, 1000, 2000, 4000].map(f => band(s, f, 2 * f));
};
const play = (mix: Partial<MixLevels>, balance = true) => {
  const c = new EngineCore(seeded(3), forest(), 11);
  c.setLoop('fan', fan());
  c.start(1, makePlan(3600), { ...silentMix(), ...mix }, 1, 1, balance);
  const n = RATE * 30, l = new Float32Array(n), r = new Float32Array(n);
  c.render(l, r, RATE * 12);
  c.render(l, r, n);
  return { l, r };
};
const steps = (o: number[]) => o.slice(1).map((x, i) => x - o[i]);

describe('R52 · colour of the noise', () => {
  // Per octave the bandwidth doubles: white gains 3 dB, pink is flat, brown loses 3 dB.
  for (const [id, slope] of [['white', 3], ['pink', 0], ['brown', -3]] as const) {
    test(`${id}: ${slope} dB per octave band`, () => {
      const s = steps(octaves(id));
      const mean = s.reduce((a, b) => a + b) / s.length;
      expect(mean).toBeGreaterThan(slope - 0.5);
      expect(mean).toBeLessThan(slope + 0.5);
      for (const x of s) expect(Math.abs(x - slope)).toBeLessThan(1.5);
    });
  }
  test('green: strongest around 500 Hz, falls to both sides', () => {
    const s = spectrum(voice('green', 40)[0]);
    // Density, dB per hertz: the band's power without its width.
    const d = (f: number) => band(s, f * 0.8, f * 1.25) - 10 * Math.log10(f * 0.45);
    expect(d(500)).toBeGreaterThan(d(125) + 6);
    expect(d(500)).toBeGreaterThan(d(2000) + 6);
    expect(d(2000)).toBeGreaterThan(d(8000));
  });
  test('no loop: later stretches do not repeat the first one, and the level holds', () => {
    for (const id of NOISES) {
      const [l] = voice(id, 60);
      const n = RATE * 2;
      let power = 0;
      for (let i = 0; i < n; i++) power += l[i] * l[i];
      for (let at = RATE * 10; at + n <= l.length; at += RATE * 10) {
        let same = 0, p = 0;
        for (let i = 0; i < n; i++) { same += l[i] * l[at + i]; p += l[at + i] ** 2; }
        expect(Math.abs(same) / Math.sqrt(power * p), id).toBeLessThan(0.5);
        expect(Math.abs(10 * Math.log10(p / power)), id).toBeLessThan(2);
      }
    }
  });
});

describe('R53 · fan', () => {
  test('the loop has no seam: the wrap is as smooth as any other place', () => {
    const pcm = fan(), n = pcm.length / 2, w = RATE / 10;
    const power = (at: number) => { let p = 0; for (let i = 0; i < w; i++) p += (pcm[2 * ((at + i) % n)] / 32768) ** 2; return 10 * Math.log10(p / w); };
    expect(Math.abs(power(n - w / 2) - power(n / 2))).toBeLessThan(3);
    let step = 0;
    for (let i = 1; i < n; i++) step = Math.max(step, Math.abs(pcm[2 * i] - pcm[2 * i - 2]));
    expect(Math.abs(pcm[0] - pcm[2 * n - 2])).toBeLessThanOrEqual(step);
  });
  test('without the recording the channel is silent and leaves the rest alone', () => {
    const c = new EngineCore(seeded(3), null, 11);
    c.start(1, makePlan(600), { ...silentMix(), fan: 1 }, 1);
    const l = new Float32Array(RATE), r = new Float32Array(RATE);
    c.render(l, r, RATE);
    expect(l.every(x => x === 0)).toBe(true);
    expect(() => c.setLoop('fan', new Int16Array(10))).toThrow(/length/);
  });
});

describe('heard on a phone speaker (iPhone, 21.12.2026)', () => {
  test('fan: no swells, unlike the surf', () => {
    const [l] = voice('fan', 40);
    const half = RATE / 2, lv: number[] = [];
    for (let at = 0; at + half <= l.length; at += half) {
      let p = 0;
      for (let i = 0; i < half; i++) p += l[at + i] ** 2;
      lv.push(10 * Math.log10(p / half));
    }
    expect(Math.max(...lv) - Math.min(...lv)).toBeLessThan(2);
  });
  test('every sound at its library level, above 300 Hz: not more than 6 dB under rain', () => {
    const above = (id: SourceId) => band(spectrum(play({ [id]: SOURCES[id].start / 100 }).l), 300, 11000);
    const rain = above('rain');
    // Birds, owl and thunder come and go: tests/episodes.test.ts.
    for (const id of (Object.keys(SOURCES) as SourceId[]).filter(x => !isEpisodic(x))) {
      const x = above(id) - rain;
      expect(x, `${id} ${x.toFixed(1)} dB`).toBeGreaterThan(-6);
      expect(x, `${id} ${x.toFixed(1)} dB`).toBeLessThan(6);
    }
  });
  test('fire: crackles are heard but never startle', () => {
    const { l, r } = play({ fire: 1 });
    let peak = 0;
    for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    // The approved forest recording peaks at about 0.16 at its own level.
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThan(0.35);
  });
});

describe('levels', () => {
  test('noises and the fan at the library level are as loud as rain at 50 %, ±3 dB (A-weighted)', () => {
    const rain = loudness(spectrum(play({ rain: 0.5 }).l));
    for (const id of NEW) {
      const x = loudness(spectrum(play({ [id]: SOURCES[id].start / 100 }).l)) - rain;
      expect(Math.abs(x), `${id} ${x.toFixed(1)} dB`).toBeLessThan(3);
    }
  });
  test('all of them at 100 % with the balance off stay under −1 dBFS', () => {
    const { l, r } = play(Object.fromEntries(NEW.map(id => [id, 1])), false);
    let peak = 0;
    for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
  });
});

describe('recipes and texts', () => {
  test('a composition with noise is kept on load', () => {
    const r = cleanRecipe({ scene: 'cabin', layers: [{ source: 'rain', level: 70, on: true }, { source: 'brown', level: 45, on: true }] });
    expect(mixOf(r)).toMatchObject({ rain: 0.7, brown: 0.45, white: 0 });
  });
  test('every sound has a name and a note in four languages; the note is not a licence', () => {
    for (const [lang, d] of Object.entries(DICTS)) {
      for (const id of Object.keys(SOURCES) as SourceId[]) {
        expect(d[`src.${id}`], lang + id).toBeTruthy();
        expect(d[`note.${id}`], lang + id).toBeTruthy();
        expect(d[`note.${id}`]).not.toMatch(/CC0|Greenfield/);
      }
      expect(d['library.origin.forest']).toMatch(/CC0/);
      expect(d['library.origin.fan']).toMatch(/CC0/);
    }
  });
});
