// Sound sources beyond the P0 trio. All are synthesised block by block on the
// audio thread from their own random generators, so adding them never changes
// the approved P0 rain / surf / forest samples (tests/nature.test.ts).
//
// Stream, wind, fire and crickets (P2) are placeholders written for this
// project: recorded material may replace them once its rights are confirmed;
// the ids and the mixer stay the same. The coloured noises and the fan (P4,
// R52, R53) are meant to stay synthetic: no file, no loop, no seam.

import { RATE } from './nature.ts';

export const SOURCE_IDS = ['forest', 'rain', 'ocean', 'stream', 'wind', 'fire', 'crickets', 'fan', 'white', 'pink', 'brown', 'green'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];
/** Sources rendered by the P0 code, in P0's own order. */
export const P0_SOURCES: readonly SourceId[] = ['forest', 'rain', 'ocean'];
// New voices go to the end: the position picks each voice's random seed.
export const EXTRA_SOURCES = ['stream', 'wind', 'fire', 'crickets', 'fan', 'white', 'pink', 'brown', 'green'] as const;
export type ExtraId = (typeof EXTRA_SOURCES)[number];

export type Category = 'water' | 'forest' | 'cozy' | 'noise';
export const CATEGORIES: readonly Category[] = ['water', 'forest', 'cozy', 'noise'];

export interface SourceInfo {
  id: SourceId;
  categories: Category[];
  /** Level given when the sound is added from the library (R11), 0…100. */
  start: number;
}

export const SOURCES: Record<SourceId, SourceInfo> = {
  forest: { id: 'forest', categories: ['forest'], start: 100 },
  rain: { id: 'rain', categories: ['water', 'cozy'], start: 50 },
  ocean: { id: 'ocean', categories: ['water'], start: 50 },
  stream: { id: 'stream', categories: ['water', 'forest'], start: 60 },
  wind: { id: 'wind', categories: ['forest'], start: 35 },
  fire: { id: 'fire', categories: ['cozy'], start: 70 },
  crickets: { id: 'crickets', categories: ['forest'], start: 45 },
  fan: { id: 'fan', categories: ['cozy'], start: 50 },
  white: { id: 'white', categories: ['noise'], start: 50 },
  pink: { id: 'pink', categories: ['noise'], start: 50 },
  brown: { id: 'brown', categories: ['noise'], start: 50 },
  green: { id: 'green', categories: ['noise'], start: 50 },
};

export function isSourceId(x: unknown): x is SourceId {
  return typeof x === 'string' && (SOURCE_IDS as readonly string[]).includes(x);
}

/** Park–Miller, independent from the P0 generator. */
function rng(seed: number): () => number {
  let s = Math.floor(Math.abs(seed)) % 2147483647 || 1;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
}

/** Zavalishin TPT state-variable filter. */
class Svf {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  low = 0;
  band = 0;
  high = 0;
  constructor(freq: number, q: number) { this.set(freq, q); }
  set(freq: number, q: number): void {
    const g = Math.tan(Math.PI * Math.min(freq, RATE * 0.45) / RATE);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x: number): void {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
  }
}

/** Slow random walk in 0…1 with a time constant in seconds. */
class Drift {
  value: number;
  private target: number;
  private coef: number;
  private hold = 0;
  constructor(private readonly random: () => number, seconds: number, private readonly every: number) {
    this.value = this.target = random();
    this.coef = 1 - Math.exp(-1 / (seconds * RATE));
  }
  next(): number {
    if (--this.hold <= 0) {
      this.target = this.random();
      this.hold = Math.round(this.every * RATE * (0.5 + this.random()));
    }
    this.value += (this.target - this.value) * this.coef;
    return this.value;
  }
}

export interface Voice {
  left: number;
  right: number;
  next(): void;
}

/** Mountain stream: two gurgling noise bands and small bubbles. */
class Stream implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly lo = [new Svf(520, 1.4), new Svf(540, 1.4)];
  private readonly hi = [new Svf(1700, 1.1), new Svf(1850, 1.1)];
  private readonly air = [new Svf(3800, 0.7), new Svf(4000, 0.7)];
  private readonly d1: Drift;
  private readonly d2: Drift;
  // Fixed pool: nothing is allocated on the audio thread while playing (T17).
  private readonly bubbles = Array.from({ length: 6 }, () => ({ on: false, phase: 0, freq: 0, rise: 1, amp: 0, decay: 0, pan: 0 }));
  constructor(seed: number) {
    this.r = rng(seed);
    this.d1 = new Drift(this.r, 0.25, 0.6);
    this.d2 = new Drift(this.r, 0.18, 0.4);
  }
  next(): void {
    const r = this.r;
    const m1 = 0.55 + 0.9 * this.d1.next(), m2 = 0.45 + 1.1 * this.d2.next();
    let l = 0, rr = 0;
    for (let c = 0; c < 2; c++) {
      const n = r() * 2 - 1;
      this.lo[c].run(n);
      this.hi[c].run(n);
      this.air[c].run(n);
      const v = this.lo[c].band * 0.9 * m1 + this.hi[c].band * 0.55 * m2 + this.air[c].band * 0.12;
      if (c === 0) l = v; else rr = v;
    }
    if (r() < 9 / RATE) {
      const b = this.bubbles.find(x => !x.on);
      if (b) {
        b.on = true; b.phase = 0; b.freq = 380 + 900 * r(); b.rise = 1 + 2.5 / RATE * (20 + 40 * r());
        b.amp = 0.05 + 0.08 * r(); b.decay = Math.exp(-1 / (RATE * (0.012 + 0.03 * r()))); b.pan = r();
      }
    }
    for (const b of this.bubbles) {
      if (!b.on) continue;
      b.phase += 2 * Math.PI * b.freq / RATE;
      b.freq *= b.rise;
      const s = Math.sin(b.phase) * b.amp;
      l += s * (1 - b.pan);
      rr += s * b.pan;
      b.amp *= b.decay;
      if (b.amp < 1e-4) b.on = false;
    }
    this.left = l * 0.175;
    this.right = rr * 0.175;
  }
}

/** Wind: low noise with a moving filter and slow gusts. */
class Wind implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly f = [new Svf(400, 0.8), new Svf(420, 0.8)];
  private readonly gust: Drift;
  private readonly tone: Drift;
  private n = 0;
  private brown = [0, 0];
  constructor(seed: number) {
    this.r = rng(seed);
    this.gust = new Drift(this.r, 2.2, 5);
    this.tone = new Drift(this.r, 1.5, 4);
  }
  next(): void {
    const g = this.gust.next(), t = this.tone.next();
    if ((this.n++ & 31) === 0) {
      const freq = 180 + 700 * t * (0.6 + 0.4 * g);
      this.f[0].set(freq, 0.9);
      this.f[1].set(freq * 1.06, 0.9);
    }
    const amp = 0.25 + 0.95 * g * g;
    for (let c = 0; c < 2; c++) {
      this.brown[c] = this.brown[c] * 0.985 + (this.r() * 2 - 1) * 0.15;
      this.f[c].run(this.brown[c] + (this.r() * 2 - 1) * 0.25);
    }
    this.left = this.f[0].band * amp * 0.7;
    this.right = this.f[1].band * amp * 0.7;
  }
}

/**
 * Fireplace: a flickering body, a thin hiss, crackles and an occasional pop.
 * The body sits at 300–600 Hz: the first version lived below 200 Hz, where a
 * phone speaker is silent, and nobody heard it (Saša, 21.12.2026).
 */
class Fire implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly roar = new Svf(130, 0.7);
  private readonly body = new Svf(420, 0.6);
  private readonly hiss = new Svf(3000, 0.6);
  private readonly flick: Drift;
  private readonly glow: Drift;
  /** Until when crackles come thick, frames; wood burns in bursts. */
  private burst = 0;
  private readonly sparks = Array.from({ length: 12 }, () => ({ on: false, amp: 0, rise: 0, decay: 0, pan: 0, f: new Svf(2000, 2) }));
  constructor(seed: number) {
    this.r = rng(seed);
    this.flick = new Drift(this.r, 0.09, 0.16);
    this.glow = new Drift(this.r, 1.2, 3);
  }
  next(): void {
    const r = this.r;
    const n = r() * 2 - 1;
    this.roar.run(n);
    this.body.run(n);
    this.hiss.run(r() * 2 - 1);
    const flame = (0.35 + 1.1 * this.flick.next()) * (0.7 + 0.6 * this.glow.next());
    const base = (this.roar.low * 0.4 + this.body.band * 0.8) * flame + this.hiss.band * 0.05;
    let l = base, rr = base;
    if (this.burst > 0) this.burst--;
    else if (r() < 0.5 / RATE) this.burst = Math.round(RATE * (0.15 + 0.5 * r()));
    if (r() < (this.burst > 0 ? 30 : 5) / RATE) {
      const s = this.sparks.find(x => !x.on);
      if (s) {
        const pop = r() < 0.05;
        s.on = true;
        s.f.set(pop ? 650 + 450 * r() : 1500 + 3000 * r(), pop ? 1.5 : 2.2);
        // Capped, with a soft edge: a crackle must never startle a sleeper.
        s.amp = pop ? 0.7 : 0.25 + 0.6 * r() * r();
        s.rise = 0;
        s.decay = Math.exp(-1 / (RATE * (pop ? 0.016 : 0.003 + 0.007 * r())));
        s.pan = 0.25 + 0.5 * r();
      }
    }
    for (const s of this.sparks) {
      if (!s.on) continue;
      s.rise += (1 - s.rise) * 0.06;
      s.f.run((r() * 2 - 1) * s.amp * s.rise);
      const v = s.f.band * 0.7;
      l += v * (1 - s.pan) * 2;
      rr += v * s.pan * 2;
      s.amp *= s.decay;
      if (s.amp < 2e-4) s.on = false;
    }
    this.left = l * FIRE_GAIN;
    this.right = rr * FIRE_GAIN;
  }
}
const FIRE_GAIN = 0.42;

/** Night meadow: a few crickets chirping in their own rhythm. */
class Crickets implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly bugs: { freq: number; phase: number; pan: number; amp: number; wait: number; pulse: number; pulses: number; t: number; period: number }[] = [];
  private readonly bed = [new Svf(4400, 3), new Svf(4600, 3)];
  private readonly shimmer: Drift;
  private n = 0;
  constructor(seed: number) {
    this.r = rng(seed);
    for (let k = 0; k < 3; k++) {
      this.bugs.push({ freq: 4100 + 900 * this.r(), phase: 0, pan: 0.15 + 0.7 * this.r(), amp: 0.05 + 0.05 * this.r(), wait: Math.round(RATE * this.r()), pulse: 0, pulses: 0, t: 0, period: 0.55 + 0.6 * this.r() });
    }
    this.shimmer = new Drift(this.r, 0.8, 2);
  }
  next(): void {
    const r = this.r;
    let l = 0, rr = 0;
    for (const b of this.bugs) {
      if (b.wait > 0) { b.wait--; continue; }
      if (b.pulses === 0) { b.pulses = 3 + Math.floor(r() * 2); b.t = 0; }
      // One pulse: 14 ms of tone, 16 ms gap.
      const len = 0.014 * RATE, gap = 0.016 * RATE;
      if (b.t < len) {
        const x = b.t / len;
        b.phase += 2 * Math.PI * b.freq / RATE;
        const s = Math.sin(b.phase) * Math.sin(Math.PI * x) * b.amp;
        l += s * (1 - b.pan);
        rr += s * b.pan;
      }
      if (++b.t >= len + gap) {
        b.t = 0;
        if (--b.pulses === 0) b.wait = Math.round(RATE * b.period * (0.85 + 0.3 * r()));
      }
    }
    // Distant crickets: a faint, slowly breathing band of noise.
    const sh = this.shimmer.next();
    const am = 0.5 + 0.5 * Math.sin(2 * Math.PI * 28 * (this.n++) / RATE);
    for (let c = 0; c < 2; c++) this.bed[c].run(r() * 2 - 1);
    this.left = (l + this.bed[0].band * 0.03 * am * sh) * 3.5;
    this.right = (rr + this.bed[1].band * 0.03 * am * sh) * 3.5;
  }
}

/** One-pole coefficient: the pole or zero that sits at freq. */
const pole = (freq: number) => Math.exp(-2 * Math.PI * freq / RATE);

/** −3 dB per octave: poles two octaves apart with a zero between each pair. */
class PinkFilter {
  private readonly p = [20, 80, 320, 1280, 5120].map(pole);
  private readonly z = [40, 160, 640, 2560, 10240].map(pole);
  private readonly x = [0, 0, 0, 0, 0];
  private readonly y = [0, 0, 0, 0, 0];
  run(v: number): number {
    const { p, z, x, y } = this;
    for (let k = 0; k < p.length; k++) {
      const out = v - z[k] * x[k] + p[k] * y[k];
      x[k] = v;
      v = y[k] = out;
    }
    return v;
  }
}

/** White noise: equal power at every frequency, the channels independent. */
class WhiteNoise implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  constructor(seed: number) { this.r = rng(seed); }
  next(): void {
    this.left = (this.r() * 2 - 1) * GAIN.white;
    this.right = (this.r() * 2 - 1) * GAIN.white;
  }
}

/** Pink noise: softer on top, like steady rain far away. */
class PinkNoise implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly f = [new PinkFilter(), new PinkFilter()];
  constructor(seed: number) { this.r = rng(seed); }
  next(): void {
    this.left = this.f[0].run(this.r() * 2 - 1) * GAIN.pink;
    this.right = this.f[1].run(this.r() * 2 - 1) * GAIN.pink;
  }
}

/**
 * Brown noise: −6 dB per octave above 60 Hz. Below that it is held back: no
 * phone or earphone plays it, and it would only eat the headroom.
 */
class BrownNoise implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly p = pole(60);
  private readonly h = 1 - pole(25);
  private readonly y = [0, 0];
  private readonly dc = [0, 0];
  constructor(seed: number) { this.r = rng(seed); }
  private run(c: number): number {
    const y = this.y[c] = this.y[c] * this.p + (this.r() * 2 - 1);
    this.dc[c] += (y - this.dc[c]) * this.h;
    return (y - this.dc[c]) * GAIN.brown;
  }
  next(): void {
    this.left = this.run(0);
    this.right = this.run(1);
  }
}

/** Green noise: a broad band around 500 Hz, like a waterfall behind trees. */
class GreenNoise implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly f = [new Svf(500, 0.6), new Svf(500, 0.6)];
  constructor(seed: number) { this.r = rng(seed); }
  next(): void {
    this.f[0].run(this.r() * 2 - 1);
    this.f[1].run(this.r() * 2 - 1);
    this.left = this.f[0].band * GAIN.green;
    this.right = this.f[1].band * GAIN.green;
  }
}

/**
 * Room fan: an even motor hum with the blades beating through the air. The
 * hum has harmonics up to 1 kHz, so a phone speaker plays it too; filtered
 * noise alone was taken for the surf (Saša, 21.12.2026). Nothing drifts:
 * slow swells are what makes surf.
 */
class Fan implements Voice {
  left = 0;
  right = 0;
  private readonly r: () => number;
  private readonly body = new Svf(520, 0.6);
  private readonly side = [new Svf(900, 0.6), new Svf(900, 0.6)];
  /** One turn of the shaft; four blades pass per turn. */
  private turn = 0;
  constructor(seed: number) { this.r = rng(seed); }
  next(): void {
    const r = this.r;
    this.body.run(r() * 2 - 1);
    this.side[0].run(r() * 2 - 1);
    this.side[1].run(r() * 2 - 1);
    this.turn += 27 / RATE;
    if (this.turn >= 1) this.turn -= 1;
    const w = 2 * Math.PI * this.turn;
    let hum = 0;
    for (let k = 0; k < FAN_HUM.length; k++) hum += FAN_HUM[k] * Math.sin(4 * (k + 1) * w + k * k);
    // Each blade pushes a puff of air; one blade is slightly heavier.
    const puff = (1 + 0.45 * Math.sin(4 * w)) * (1 + 0.12 * Math.sin(w));
    const mid = this.body.low * 0.8 * puff + hum * (1 + 0.1 * Math.sin(w));
    this.left = (mid + this.side[0].low * 0.22 * puff) * GAIN.fan;
    this.right = (mid + this.side[1].low * 0.22 * puff) * GAIN.fan;
  }
}
/** 108 Hz and its harmonics. */
const FAN_HUM = [0.09, 0.11, 0.09, 0.075, 0.055, 0.038, 0.025, 0.015, 0.009];

/**
 * Loudness of the P4 voices. Matched by A-weighted level, not by plain power:
 * equal power would make white noise shout and brown noise vanish
 * (tests/noise.test.ts).
 */
const GAIN = { white: 0.085, pink: 0.085, brown: 0.055, green: 0.5, fan: 0.6 };

// Output gains of the P2 voices are calibrated so that each voice at its library start
// level sits near P0 rain at 50 % (tests/sources.test.ts). Final levels need
// listening (R03, spec §09).

export function createVoice(id: ExtraId, seed: number): Voice {
  switch (id) {
    case 'stream': return new Stream(seed);
    case 'wind': return new Wind(seed);
    case 'fire': return new Fire(seed);
    case 'crickets': return new Crickets(seed);
    case 'fan': return new Fan(seed);
    case 'white': return new WhiteNoise(seed);
    case 'pink': return new PinkNoise(seed);
    case 'brown': return new BrownNoise(seed);
    case 'green': return new GreenNoise(seed);
  }
}
