// Episodic sounds (P4, R45, R46, R53): a voice, then a pause of a changing
// length. Birds and the owl are recorded calls; the far thunder is synthesised,
// so no two rolls are the same. Everything runs on the audio thread, where a
// pause keeps its length even while iOS throttles the locked page.

import { RATE, seeded, smoothstep } from './nature.ts';

export const EPISODIC = ['birds', 'owl', 'thunder'] as const;
export type EpisodicId = (typeof EPISODIC)[number];
export const isEpisodic = (id: string): id is EpisodicId => (EPISODIC as readonly string[]).includes(id);

/** Shortest and longest pause, seconds. */
export type Gap = readonly [number, number];
export type Gaps = Record<EpisodicId, Gap>;

/** How often: absent = automatic, 0…3 = very rarely … often, or bounds set by hand. */
export type Every = 0 | 1 | 2 | 3 | Gap;

const RARE: readonly Gap[] = [[600, 1200], [300, 600], [120, 300], [30, 120]];
/** R45 fixes the owl's four steps; a blackbird sings more often. */
export const EVERY_STEPS: Record<EpisodicId, readonly Gap[]> = {
  birds: [[300, 600], [120, 300], [45, 120], [10, 45]],
  owl: RARE,
  thunder: RARE,
};
export const EVERY_AUTO: Gaps = { birds: [20, 60], owl: [120, 300], thunder: [120, 300] };
/** Choices for the bounds set by hand, seconds. */
export const GAP_CHOICES = [5, 10, 20, 30, 45, 60, 120, 180, 300, 600, 900, 1200, 1800] as const;

export function gapOf(id: EpisodicId, every?: Every): Gap {
  if (every === undefined) return EVERY_AUTO[id];
  return typeof every === 'number' ? EVERY_STEPS[id][every] : every;
}

/** A stored value; reversed or impossible bounds fall back to automatic. */
export function cleanEvery(x: unknown): Every | undefined {
  if (x === 0 || x === 1 || x === 2 || x === 3) return x;
  if (!Array.isArray(x) || x.length !== 2) return undefined;
  const [a, b] = x as unknown[];
  const ok = (v: unknown): v is number => typeof v === 'number' && v >= GAP_CHOICES[0] && v <= GAP_CHOICES[GAP_CHOICES.length - 1];
  return ok(a) && ok(b) && a <= b ? [a, b] : undefined;
}

/** Range of an episode's loudness (dB) and side; set by the dynamics (R42). */
export interface Variety { up: number; down: number; side: number }

abstract class Episodes {
  left = 0;
  right = 0;
  protected readonly r: () => number;
  private gap: Gap;
  private wait = 0;
  private active = false;
  /** Falling asleep (R47): pauses grow, and at last nothing new begins. */
  stretch = 1;
  open = true;
  variety: Variety = { up: 1.5, down: 2, side: 0.2 };

  constructor(seed: number, gap: Gap) {
    this.r = seeded(seed);
    this.gap = gap;
    this.wait = this.draw();
  }

  get loaded(): boolean { return true; }
  get sounding(): boolean { return this.active; }

  private draw(gap = this.gap): number {
    return Math.round((gap[0] + (gap[1] - gap[0]) * this.r()) * RATE);
  }

  /** New bounds count at once: a long wait is cut, a short one stays. */
  setGap(gap: Gap): void {
    if (gap[0] === this.gap[0] && gap[1] === this.gap[1]) return;
    this.gap = gap;
    if (!this.active) this.wait = Math.min(this.wait, this.draw());
  }

  /** Just turned on: the first voice comes within seconds, so one hears what was added. */
  wake(silent = true): void {
    // A voice cut off long ago does not go on from its middle.
    if (silent) { this.active = false; this.left = this.right = 0; }
    if (!this.active) this.wait = this.draw([2, 5]);
  }

  /** A new session: nothing left over from the last one; the first voice comes after the fade-in. */
  restart(): void {
    this.active = false;
    this.left = this.right = 0;
    this.wait = this.draw([10, 18]);
  }

  next(): void {
    if (this.active) {
      if (this.play()) return;
      this.active = false;
      this.left = this.right = 0;
      this.wait = Math.round(this.draw() * this.stretch);
    } else if (this.open && --this.wait <= 0) {
      this.active = true;
      this.begin();
    }
  }

  /** Gain of one episode: anywhere between the quietest and the loudest. */
  protected loudness(): number {
    const { up, down } = this.variety;
    return Math.pow(10, (this.r() * (up + down) - down) / 20);
  }

  /** Angle of one episode for equal-power panning. */
  protected angle(): number {
    return (0.5 + (this.r() * 2 - 1) * this.variety.side) * Math.PI / 2;
  }

  protected abstract begin(): void;
  /** One frame into left / right; false when the voice is over. */
  protected abstract play(): boolean;
}

/** Start and length of each call in the prepared recording, frames (docs/ASSETS.md). */
export const CALLS = {
  birds: {
    frames: 689067,
    cues: [[0, 88862], [89965, 74529], [165597, 48069], [214769, 69016], [284888, 80042], [366033, 67914], [435050, 61299], [497452, 55786], [554341, 56889], [612333, 75631]],
  },
  owl: {
    frames: 505391,
    cues: [[0, 53581], [54684, 82247], [138034, 52479], [191616, 52479], [245198, 63504], [309805, 45864], [356772, 50274], [408149, 44762], [454014, 50274]],
  },
} as const;
export type CallsId = keyof typeof CALLS;

/** Recorded calls (R46): never the same twice in a row, each a little different. */
export class CallVoice extends Episodes {
  /** The call that sounds now or sounded last. */
  current = -1;
  private pcm: Int16Array | null = null;
  private readonly cues: readonly (readonly [number, number])[];
  private at = 0;
  private from = 0;
  private length = 0;
  private rate = 1;
  private gl = 0;
  private gr = 0;

  constructor(seed: number, private readonly id: CallsId) {
    super(seed, EVERY_AUTO[id]);
    this.cues = CALLS[id].cues;
  }

  override get loaded(): boolean { return this.pcm !== null; }

  load(pcm: Int16Array): void {
    if (pcm.length !== CALLS[this.id].frames) throw new Error('Invalid length: ' + this.id);
    this.pcm = pcm;
  }

  protected begin(): void {
    const n = this.cues.length;
    this.current = this.current < 0 ? Math.floor(this.r() * n) : (this.current + 1 + Math.floor(this.r() * (n - 1))) % n;
    [this.from, this.length] = this.cues[this.current];
    this.at = 0;
    // Within what one bird does by itself: ±3 % of pitch and speed, another branch.
    this.rate = 0.97 + 0.06 * this.r();
    const g = this.loudness() * Math.SQRT2 / 32768, pan = this.angle();
    this.gl = g * Math.cos(pan);
    this.gr = g * Math.sin(pan);
  }

  protected play(): boolean {
    const pcm = this.pcm, i = Math.floor(this.at);
    if (!pcm || i + 1 >= this.length) return false;
    const a = pcm[this.from + i], x = a + (pcm[this.from + i + 1] - a) * (this.at - i);
    this.left = x * this.gl;
    this.right = x * this.gr;
    this.at += this.rate;
    return true;
  }
}

const THUNDER_SECONDS = 13;
const coef = (freq: number) => 1 - Math.exp(-2 * Math.PI * freq / RATE);

/**
 * Far thunder: slow overlapping rolls of dark noise (chosen by ear on the
 * iPhone, 21.12.2026). No roll rises faster than 1.2 s: nothing may startle a
 * sleeper (R53).
 */
export class ThunderVoice extends Episodes {
  // Fixed pools: nothing is allocated on the audio thread while playing (T17).
  private readonly rolls = Array.from({ length: 5 }, () => ({ at: 0, up: 1, down: 1, l: 0, r: 0, freq: 0, k: 0, a0: 0, a1: 0, b0: 0, b1: 0, swell: 0, to: 0, hold: 0 }));
  private readonly dark = [330, 330, 380, 380].map(coef);
  private readonly low = [new Float64Array(4), new Float64Array(4)];
  // What a phone speaker cannot play only eats the headroom.
  private readonly keep = 1 - coef(110);
  private readonly high = [new Float64Array(4), new Float64Array(4)];
  private i = 0;
  private gain = 0;

  constructor(seed: number) { super(seed, EVERY_AUTO.thunder); }

  protected begin(): void {
    const { r } = this;
    this.i = 0;
    let power = 0;
    for (let q = 0; q < this.rolls.length; q++) {
      const o = this.rolls[q], amp = q ? 0.35 + 0.65 * r() : 0.7, pan = this.angle();
      o.at = q ? 0.6 + r() * THUNDER_SECONDS * 0.45 : 0;
      o.up = 1.2 + 1.2 * r();
      o.down = 1.6 + 2.6 * r();
      o.l = amp * Math.cos(pan);
      o.r = amp * Math.sin(pan);
      o.freq = 170 + 140 * r();
      o.k = o.a0 = o.a1 = o.b0 = o.b1 = o.hold = 0;
      o.swell = o.to = 0.5;
      power += amp * amp;
    }
    for (const s of [...this.low, ...this.high]) s.fill(0);
    // Near or far.
    this.gain = THUNDER_GAIN / Math.sqrt(power) * this.loudness();
  }

  private finish(c: 0 | 1, x: number): number {
    const low = this.low[c], h = this.high[c], a = this.keep;
    for (let k = 0; k < 4; k++) x = low[k] += (x - low[k]) * this.dark[k];
    const y = h[0] = a * (h[0] + x - h[1]);
    h[1] = x;
    const z = h[2] = a * (h[2] + y - h[3]);
    h[3] = y;
    return z;
  }

  protected play(): boolean {
    const t = this.i++ / RATE;
    if (t >= THUNDER_SECONDS) return false;
    const { r } = this;
    const both = (r() * 2 - 1) * 0.7, nl = both + (r() * 2 - 1) * 0.6, nr = both + (r() * 2 - 1) * 0.6;
    let l = 0, rr = 0;
    for (const o of this.rolls) {
      const x = t - o.at;
      if (x <= 0) continue;
      // Farther air takes the top away as the roll dies.
      if (o.k === 0 || (this.i & 63) === 0) o.k = coef(o.freq * (0.55 + 0.45 * Math.exp(-x / 3)));
      if (--o.hold <= 0) { o.to = r(); o.hold = Math.round(RATE * (0.12 + 0.25 * r())); }
      o.swell += (o.to - o.swell) * 0.00025;
      o.a0 += (nl - o.a0) * o.k; o.b0 += (o.a0 - o.b0) * o.k;
      o.a1 += (nr - o.a1) * o.k; o.b1 += (o.a1 - o.b1) * o.k;
      const e = (x < o.up ? smoothstep(x / o.up) : Math.exp((o.up - x) / o.down)) * (0.6 + 0.6 * o.swell);
      l += o.b0 * e * o.l;
      rr += o.b1 * e * o.r;
    }
    const edge = this.gain * smoothstep(Math.min(1, t / 0.5, (THUNDER_SECONDS - t) / 3));
    this.left = this.finish(0, l) * edge;
    this.right = this.finish(1, rr) * edge;
    return true;
  }
}

/** At 50 % beside rain at 50 %: as loud as on the page where it was chosen. */
const THUNDER_GAIN = 16;
