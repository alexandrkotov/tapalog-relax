// Audio-thread engine on the accelerated time scale (whole sessions rendered
// as fast as Node can). T03 channels, T06 timer, T09 extension, T17 memory.
// These confirm the math and the engine, NOT playback on a locked iPhone.
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { EngineCore, PEAK_CEILING, type CoreEvent } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import type { MixLevels } from '../src/audio/protocol.ts';
import { Resampler } from '../src/audio/resampler.ts';
import { mixOf, type Recipe } from '../src/model/recipe.ts';
import { defaultTimer } from '../src/model/recipe.ts';
import { forest, p0, sec } from './helpers.ts';
import { silentMix } from '../src/audio/protocol.ts';
const mixOf3 = (forest: number, rain: number, ocean: number): MixLevels => ({ ...silentMix(), forest, rain, ocean });

const loop = forest();
const BLOCK = 128;
const P1_START: MixLevels = mixOf3(1, 0.5, 0);

class Runner {
  readonly l = new Float32Array(BLOCK);
  readonly r = new Float32Array(BLOCK);
  events: CoreEvent[] = [];
  frames = 0;
  constructor(readonly core: EngineCore) {}
  /** Render s seconds; visit each block. */
  run(seconds: number, each?: (l: Float32Array, r: Float32Array, frame: number) => void): void {
    const total = sec(seconds);
    for (let done = 0; done < total; done += BLOCK) {
      this.core.render(this.l, this.r, BLOCK);
      this.frames += BLOCK;
      this.events.push(...this.core.takeEvents());
      each?.(this.l, this.r, this.frames);
    }
  }
  rms(seconds: number): number {
    let sum = 0, n = 0;
    this.run(seconds, (l, r) => { for (let i = 0; i < BLOCK; i++) { sum += l[i] * l[i] + r[i] * r[i]; n += 2; } });
    return Math.sqrt(sum / n);
  }
}

function engine(seed = 3): Runner {
  return new Runner(new EngineCore(seeded(seed), loop));
}

describe('T03 · channels, mute and levels (R09–R12, R34)', () => {
  test('P1 reference mix: forest 100, rain 50, surf muted', () => {
    const r: Recipe = { scene: 'lake', timer: defaultTimer(), dynamics: 'natural', layers: [
      { source: 'forest', level: 100, on: true }, { source: 'rain', level: 50, on: true }, { source: 'ocean', level: 40, on: false }] };
    expect(mixOf(r)).toEqual(P1_START);
  });
  test('mute keeps the level and restores it (R10)', () => {
    const r: Recipe = { scene: 'lake', timer: defaultTimer(), dynamics: 'natural', layers: [{ source: 'rain', level: 50, on: false }] };
    expect(mixOf(r).rain).toBe(0);
    expect(r.layers[0].level).toBe(50);
    r.layers[0].on = true;
    expect(mixOf(r).rain).toBe(0.5);
  });
  test('each channel is audible alone and silence at zero', () => {
    for (const mix of [mixOf3(1, 0, 0), mixOf3(0, 0.5, 0), mixOf3(0, 0, 0.6)]) {
      const e = engine();
      e.core.start(1, makePlan(120), mix, 1);
      e.run(12);
      expect(e.rms(5)).toBeGreaterThan(0.005);
    }
    const silent = engine();
    silent.core.start(1, makePlan(120), mixOf3(0, 0, 0), 1);
    silent.run(15, l => { for (const x of l) expect(Math.abs(x)).toBe(0); });
  });
  test('rain 50 % against forest 100 %: same balance as the approved P0 (R12)', async () => {
    const P0 = await p0();
    const window = [2 * RATE, 15 * RATE];
    const ratio = (mix: number[] | Float32Array[], trees: number[] | Float32Array[]) => {
      let d = 0, base = 0;
      for (let i = 0; i < mix.length; i++) { d += (Number(mix[i]) - Number(trees[i])) ** 2; base += Number(trees[i]) ** 2; }
      return 10 * Math.log10(d / base);
    };
    const pcm = (levels: number[]) => Array.from(new Int16Array(P0.render(30, levels, seeded(7), loop), 44).subarray(window[0] * 2, window[1] * 2));
    const p0db = ratio(pcm([0.5, 0, 1]), pcm([0, 0, 1]));
    const core = (mix: MixLevels) => {
      const c = new EngineCore(seeded(7), loop);
      c.start(1, makePlan(120, { attack: 0.0001 }), mix, 1);
      const l = new Float32Array(window[1]), r = new Float32Array(window[1]);
      c.render(l, r, window[1]);
      const out: number[] = [];
      for (let i = window[0]; i < window[1]; i++) out.push(l[i], r[i]);
      return out;
    };
    const ourDb = ratio(core(P1_START), core(mixOf3(1, 0, 0)));
    expect(Math.abs(ourDb - p0db)).toBeLessThan(0.1);
  });
  test('maximum levels never exceed the −1 dBFS ceiling', () => {
    const e = engine(11);
    e.core.start(1, makePlan(300), mixOf3(1, 1, 1), 1);
    let max = 0;
    e.run(90, (l, r) => { for (let i = 0; i < BLOCK; i++) max = Math.max(max, Math.abs(l[i]), Math.abs(r[i])); });
    expect(max).toBeLessThanOrEqual(PEAK_CEILING + 1e-7);
    expect(max).toBeGreaterThan(0.2);
  });
  test('live level and master changes are smoothed (no clicks)', () => {
    const e = engine(13);
    e.core.start(1, makePlan(300), P1_START, 1);
    e.run(12);
    let prevL = e.l[BLOCK - 1], worst = 0;
    const watch = (l: Float32Array) => { for (let i = 0; i < BLOCK; i++) { worst = Math.max(worst, Math.abs(l[i] - prevL)); prevL = l[i]; } };
    e.run(2, watch);
    const normal = worst;
    worst = 0;
    e.core.setMix(mixOf3(0, 1, 1)); // abrupt UI jump
    e.core.setMaster(0.2);
    e.run(2, watch);
    e.core.setMix(P1_START);
    e.core.setMaster(1);
    e.run(2, watch);
    expect(worst).toBeLessThan(Math.max(0.35, normal * 2));
  });
  test('turning a channel off and on returns to the same loudness', () => {
    const a = engine(17);
    a.core.start(1, makePlan(600), P1_START, 1);
    a.run(12);
    const before = a.rms(8);
    a.core.setMix({ ...P1_START, rain: 0 });
    a.run(2);
    a.core.setMix(P1_START);
    a.run(2);
    const after = a.rms(8);
    expect(Math.abs(20 * Math.log10(after / before))).toBeLessThan(1.5);
  });
});

describe('T06 · timer on the accelerated scale (R18–R21)', () => {
  test('5-minute session: fades, ends once at 5:00, silent afterwards', () => {
    const e = engine();
    e.core.start(7, makePlan(300), P1_START, 1);
    e.run(299);
    expect(e.events.filter(x => x.type === 'ended')).toHaveLength(0);
    expect(e.core.status().envelope).toBeLessThan(0.001);
    e.run(2);
    const ended = e.events.filter(x => x.type === 'ended');
    expect(ended).toHaveLength(1);
    expect(ended[0].status.runId).toBe(7);
    expect(ended[0].status.t).toBeGreaterThanOrEqual(300);
    expect(ended[0].status.t).toBeLessThan(300 + 1 / RATE * 2);
    e.run(30, (l, r) => { for (let i = 0; i < BLOCK; i++) { expect(l[i]).toBe(0); expect(r[i]).toBe(0); } });
    expect(e.events.filter(x => x.type === 'ended')).toHaveLength(1);
    expect(e.core.extend()).toBeNull();
  });
  test('lock test schedule: after 2:30 of audio about 2:30 remains', () => {
    const e = engine();
    e.core.start(1, makePlan(300), P1_START, 1);
    e.run(150);
    const st = e.core.status();
    expect(st.end - st.t).toBeCloseTo(150, 1);
  });
  test('pause freezes the remaining time; resume continues', () => {
    const e = engine();
    e.core.start(1, makePlan(300), P1_START, 1);
    e.run(60);
    e.core.pause();
    const t = e.core.status().t;
    e.run(1);
    expect(e.core.currentState).toBe('paused');
    e.run(120, l => { for (const x of l) expect(x).toBe(0); });
    expect(e.core.status().t).toBeCloseTo(t, 6);
    e.core.resume();
    e.run(10);
    expect(e.core.status().t).toBeCloseTo(t + 10, 2);
    e.core.stop();
    e.run(1);
    expect(e.core.currentState).toBe('idle');
    expect(e.events.some(x => x.type === 'stopped')).toBe(true);
  });
  test('stop fades out within 0.4 s and never restarts', () => {
    const e = engine();
    e.core.start(1, makePlan(300), P1_START, 1);
    e.run(20);
    e.core.stop();
    e.run(0.45);
    e.run(5, l => { for (const x of l) expect(x).toBe(0); });
    e.core.resume(); // ignored after stop
    e.run(1, l => { for (const x of l) expect(x).toBe(0); });
  });
  test('minute ticks carry session time for the journal', () => {
    const e = engine();
    e.core.start(1, makePlan(300), P1_START, 1);
    e.run(181);
    const ticks = e.events.filter(x => x.type === 'tick');
    expect(ticks.map(x => Math.round(x.status.t))).toEqual([60, 120, 180]);
  });
  test('all night (R54), clock ×480: a tick a minute, one end at 8:00:00, silence after', () => {
    const e = engine();
    e.core.start(1, makePlan(8 * 3600), P1_START, 1, 480);
    e.run(56);
    expect(e.core.status().envelope).toBe(1); // 7:28
    e.run(4.1);
    expect(e.events.filter(x => x.type === 'tick')).toHaveLength(479);
    const ended = e.events.filter(x => x.type === 'ended');
    expect(ended).toHaveLength(1);
    expect(ended[0].status.t).toBeCloseTo(28800, 1);
    e.run(2, l => { for (const x of l) expect(x).toBe(0); });
  });
});

describe('T09 · extension in the fade with real DSP (R48)', () => {
  test('60 min session, +15 at 45:00 → ends at 75:00, no level jump', () => {
    const e = engine(21);
    e.core.start(1, makePlan(3600), P1_START, 1);
    e.run(45 * 60);
    const before = e.core.status().envelope;
    expect(before).toBeCloseTo(0.5, 3);
    const plan = e.core.extend()!;
    expect(plan.end).toBe(4500);
    e.run(1 / RATE * BLOCK);
    expect(Math.abs(e.core.status().envelope - before)).toBeLessThan(0.001);
    e.run(45);
    expect(e.core.status().envelope).toBeCloseTo(0.625, 2);
    e.run(30 * 60 - 46);
    expect(e.events.filter(x => x.type === 'ended')).toHaveLength(0);
    e.run(3);
    const ended = e.events.filter(x => x.type === 'ended');
    expect(ended).toHaveLength(1);
    expect(ended[0].status.t).toBeCloseTo(4500, 1);
  }, 120_000);
});

describe('T17 · memory and peaks over a full hour', () => {
  test('heap does not grow with session length (5 / 30 / 60 min)', () => {
    v8.setFlagsFromString('--expose_gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const e = engine(23);
    e.core.start(1, makePlan(3600), mixOf3(1, 0.5, 0.4), 1);
    const heap: number[] = [];
    let mark = 0;
    for (const minute of [5, 30, 60]) {
      e.run((minute - mark) * 60);
      mark = minute;
      e.events = [];
      gc();
      heap.push(process.memoryUsage().heapUsed);
    }
    // A 1-hour WAV at 22 050 Hz stereo would need 317 MB (03-Architecture §01).
    expect(Math.abs(heap[2] - heap[0])).toBeLessThan(2 * 1024 * 1024);
    expect(Math.abs(heap[2] - heap[1])).toBeLessThan(2 * 1024 * 1024);
    const st = e.core.status();
    expect(st.peak).toBeLessThan(1.2);
    expect(e.core.currentState).toBe('ended');
  }, 120_000);
});

describe('Output-rate adapter', () => {
  test('48 kHz output consumes 22 050 internal frames per second and stays continuous', () => {
    const core = new EngineCore(seeded(31), loop);
    const rs = new Resampler(core, 48000);
    core.start(1, makePlan(120), P1_START, 1);
    const l = new Float32Array(128), r = new Float32Array(128);
    let prev = 0, worst = 0;
    for (let k = 0; k < 48000 * 20 / 128; k++) {
      rs.process(l, r);
      for (let i = 0; i < 128; i++) { if (k > 10) worst = Math.max(worst, Math.abs(l[i] - prev)); prev = l[i]; }
    }
    expect(core.status().t).toBeCloseTo(20, 1);
    expect(worst).toBeLessThan(0.5);
  });
  test('22 050 Hz output passes straight through', () => {
    const core = new EngineCore(seeded(31), loop);
    expect(new Resampler(core, 22050).passthrough).toBe(true);
  });
});
