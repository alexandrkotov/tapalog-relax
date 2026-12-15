// Feeds an output of any rate from the 22 050 Hz core.
// When the AudioContext runs at 22 050 Hz (preferred: the browser then does
// high-quality resampling, as it did for the P0 WAV) frames pass through.
// Otherwise linear interpolation is used and logged as a fallback.

import type { EngineCore } from './core.ts';
import { RATE } from './nature.ts';

const BLOCK = 256;

export class Resampler {
  readonly ratio: number;
  private readonly l = new Float32Array(BLOCK + 1);
  private readonly r = new Float32Array(BLOCK + 1);
  /** Position in the internal buffer, frames. */
  private pos = 0;
  /** Valid internal frames in the buffer (index 0 holds the previous frame). */
  private filled = 1;

  constructor(private readonly core: EngineCore, readonly outputRate: number) {
    this.ratio = RATE / outputRate;
  }

  get passthrough(): boolean {
    return this.ratio === 1;
  }

  process(outL: Float32Array, outR: Float32Array): void {
    const n = outL.length;
    if (this.passthrough) {
      this.core.render(outL, outR, n);
      return;
    }
    for (let k = 0; k < n; k++) {
      while (this.pos + 1 >= this.filled) this.refill();
      const i = Math.floor(this.pos), f = this.pos - i;
      outL[k] = this.l[i] + (this.l[i + 1] - this.l[i]) * f;
      outR[k] = this.r[i] + (this.r[i + 1] - this.r[i]) * f;
      this.pos += this.ratio;
    }
  }

  private refill(): void {
    // Keep the last rendered frame as the left neighbour of the next block.
    const last = this.filled - 1;
    this.l[0] = this.l[last];
    this.r[0] = this.r[last];
    this.pos -= last;
    this.core.render(this.l, this.r, BLOCK, 1);
    this.filled = BLOCK + 1;
  }
}
