// Live port of the approved P0 sound (p0/mix.mjs at 193980f).
//
// P0 rendered a whole WAV before playback. Here the same per-sample
// algorithm runs block by block, so levels can change while playing and no
// hour-long buffer is ever allocated. With constant levels the output is
// sample-identical to P0 before its envelope (tests/nature.test.ts).

export const RATE = 22050;
/** Greenfield Park loop: 42 s, stereo, 16 bit, 22 050 Hz. */
export const FOREST_FRAMES = 42 * RATE;

/** Low-pass at 1.2 kHz: the birds of the recording sing above it. */
const HUSH = 1 - Math.exp(-2 * Math.PI * 1200 / RATE);

export function smoothstep(x: number): number {
  return x * x * (3 - 2 * x);
}

/** Validate the canonical 44-byte header used by p0/greenfield.wav. */
export function readForest(buffer: ArrayBuffer): Int16Array {
  return readLoop(buffer, FOREST_FRAMES, 'Greenfield');
}

/** A prepared loop: canonical header, stereo (calls: mono), 16 bit, 22 050 Hz, known length. */
export function readLoop(buffer: ArrayBuffer, frames: number, name: string, channels: 1 | 2 = 2): Int16Array {
  const h = new DataView(buffer);
  if (buffer.byteLength !== 44 + frames * 2 * channels ||
      h.getUint32(0) !== 0x52494646 || h.getUint32(8) !== 0x57415645 ||
      h.getUint16(20, true) !== 1 || h.getUint16(22, true) !== channels ||
      h.getUint32(24, true) !== RATE || h.getUint16(34, true) !== 16 ||
      h.getUint32(36) !== 0x64617461 || h.getUint32(40, true) !== buffer.byteLength - 44) {
    throw new Error('Invalid ' + name + ' recording');
  }
  return new Int16Array(buffer, 44);
}

/**
 * Rain, surf and forest at the internal rate, plus the P2 sources mixed in. Levels are 0…1 knob positions,
 * as in P0 (rain is squared inside, P0 headroom 0.72 / max(1, rain² + surf + forest)).
 */
export class NatureMix {
  /** Last rendered stereo frame. */
  left = 0;
  right = 0;

  private mist = 0;
  private swell = 0;
  private rising = false;
  private start = 0;
  private end = 0;
  private from = 0.28;
  private to = 0.28;
  private drop = 0;
  private attack = 0;
  private decay = 0;
  private cursor = 0;
  private i = 0;
  /** Share of the forest played through a low-pass (R47): its birds go quiet, the leaves stay. */
  hush = 0;
  private readonly soft = [0, 0, 0, 0];
  /**
   * Gains of rain, surf and forest on the map (R43), four each: left→left,
   * right→left, left→right, right→right. null = none was moved: P0 as it is.
   */
  space: Float64Array | null = null;

  constructor(
    private readonly random: () => number,
    private recording: Int16Array | null = null,
  ) {}

  setRecording(recording: Int16Array | null): void {
    if (recording && recording.length !== FOREST_FRAMES * 2) throw new Error('Invalid forest length');
    this.recording = recording;
    this.cursor = 0;
  }

  get hasForest(): boolean {
    return this.recording !== null;
  }

  /**
   * Render one frame. Draws exactly three random numbers, like P0.
   * P2: other sources arrive pre-rendered as extraL / extraR with their summed
   * level extraWeight. P0's headroom 0.72 / max(1, Σ levels) is applied to the
   * whole mix when balance is on (R34); with no extras the arithmetic is
   * exactly P0's. Balance off keeps the fixed 0.72 and relies on the limiter.
   */
  next(rain: number, ocean: number, forest: number, extraL = 0, extraR = 0, extraWeight = 0, balance = true): void {
    const random = this.random;
    const rainGain = rain * rain;
    const bedGain = 0.56 + 0.4 * rain;
    const tapGain = 1 - 0.65 * rain;
    const chance = (12 + 24 * rain) / RATE;

    const hiss = random() * 2 - 1;
    this.mist += 0.34 * (hiss - this.mist);
    this.swell += 0.047 * (random() * 2 - 1 - this.swell);
    const hit = random();
    const i = this.i;
    // Each crest is 12–16 s from the next (approved "surf v2").
    if (i === this.end) {
      this.rising = !this.rising;
      this.start = i;
      const seconds = this.rising ? 4.1 + 1.4 * hit : 7.9 + 2.6 * hit;
      this.end = i + Math.round(RATE * seconds);
      this.from = this.to;
      this.to = this.rising ? 0.89 + 0.05 * hiss : 0.28 + 0.03 * hiss;
    }
    const surf = this.from + (this.to - this.from) * smoothstep((i - this.start) / (this.end - this.start));
    // Short, softly attacked bursts on leaves instead of a steady wash.
    if (hit < chance) {
      const weight = hit / chance;
      this.drop = Math.max(this.drop, 0.15 + 0.65 * weight * weight);
      this.decay = 0.992 + 0.005 * weight;
    }
    this.attack += 0.045 * (this.drop - this.attack);
    this.drop *= this.decay;
    const rainfall = bedGain * (this.mist * 0.36 + hiss * 0.05) + tapGain * this.attack * (hiss - this.mist);
    const center = rainGain * rainfall + ocean * surf * this.swell * 1.8; // P0 operand order: keeps bit-exact output
    const gain = balance ? 0.72 / Math.max(1, rainGain + ocean + forest + extraWeight) : 0.72;

    const m = this.space;
    let l = center, r = center;
    if (m) {
      const wet = rainGain * rainfall, sea = ocean * surf * this.swell * 1.8;
      l = wet * (m[0] + m[1]) + sea * (m[4] + m[5]);
      r = wet * (m[2] + m[3]) + sea * (m[6] + m[7]);
    }
    const rec = this.recording;
    if (rec) {
      // The loop keeps running while the forest is muted, so toggling it
      // resumes the recording naturally instead of restarting it.
      if (forest && this.hush > 0) {
        const s = this.soft, x = rec[this.cursor] / 32768, y = rec[this.cursor + 1] / 32768, wet = this.hush;
        s[0] += (x - s[0]) * HUSH; s[1] += (s[0] - s[1]) * HUSH;
        s[2] += (y - s[2]) * HUSH; s[3] += (s[2] - s[3]) * HUSH;
        const a = forest * (x + (s[1] - x) * wet), b = forest * (y + (s[3] - y) * wet);
        if (m) { l += a * m[8] + b * m[9]; r += a * m[10] + b * m[11]; } else { l += a; r += b; }
      } else if (forest && m) {
        const a = forest * rec[this.cursor] / 32768, b = forest * rec[this.cursor + 1] / 32768;
        l += a * m[8] + b * m[9];
        r += a * m[10] + b * m[11];
      } else if (forest) {
        l += forest * rec[this.cursor] / 32768;
        r += forest * rec[this.cursor + 1] / 32768;
      }
      this.cursor += 2;
      if (this.cursor === rec.length) this.cursor = 0;
    }
    // Episodic sounds come without a weight: they ride on the gain of the rest.
    if (extraWeight || extraL || extraR) {
      l += extraL;
      r += extraR;
    }
    this.left = gain * l;
    this.right = gain * r;
    this.i = i + 1;
  }
}

/** Park–Miller generator used by P0 tests; also gives reproducible runs. */
export function seeded(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
}
