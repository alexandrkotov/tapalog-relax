// Audio-thread engine: P0 sound + session clock + envelope + gate + limiter.
// Pure TypeScript with no Web API dependency, so the same code runs in the
// AudioWorklet and in accelerated Node tests.
//
// The session clock counts frames actually rendered while playing
// (03-Architecture §04). Timer, fade and the final silence are computed here,
// so the session ends on time even if iOS throttles the page's main thread
// while the phone is locked.

import { extendPlan, gainAt, makePlan, type Plan } from './envelope.ts';
import { NatureMix, RATE } from './nature.ts';
import type { CoreState, CoreStatus, MixLevels } from './protocol.ts';

/** −1 dBFS sample peak ceiling (03-Architecture §03). */
export const PEAK_CEILING = Math.pow(10, -1 / 20);
export const GATE_SECONDS = 0.4;
const LEVEL_COEF = 1 - Math.exp(-1 / (0.06 * RATE));
const RELEASE_COEF = 1 - Math.exp(-1 / (0.25 * RATE));

export type CoreEvent =
  | { type: 'ended'; status: CoreStatus }
  | { type: 'stopped'; status: CoreStatus }
  | { type: 'tick'; status: CoreStatus }
  | { type: 'plan'; runId: number; plan: Plan; t: number };

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

export class EngineCore {
  readonly nature: NatureMix;
  private state: CoreState = 'idle';
  private runId = 0;
  private plan: Plan = makePlan(1);
  private frames = 0;
  private speed = 1;
  private target: MixLevels = { rain: 0, ocean: 0, forest: 0 };
  private level: MixLevels = { rain: 0, ocean: 0, forest: 0 };
  private masterTarget = 1;
  private master = 1;
  private gatePos = 0;
  private gateDir = 0;
  private limiter = 1;
  private peak = 0;
  private limited = 0;
  private rendered = 0;
  private nextTick = 60;
  private events: CoreEvent[] = [];

  constructor(random: () => number = Math.random, recording: Int16Array | null = null) {
    this.nature = new NatureMix(random, recording);
  }

  start(runId: number, plan: Plan, mix: MixLevels, master: number, speed = 1): void {
    this.runId = runId;
    this.plan = plan;
    this.frames = 0;
    this.speed = speed > 0 && Number.isFinite(speed) ? speed : 1;
    this.setMix(mix);
    this.level = { ...this.target };
    this.masterTarget = this.master = clamp01(master);
    // The plan's fade-in shapes the start; the gate is open at once.
    this.gatePos = 1;
    this.gateDir = 0;
    this.limiter = 1;
    this.peak = 0;
    this.limited = 0;
    this.nextTick = 60;
    this.state = plan.end > 0 ? 'playing' : 'ended';
  }

  setMix(mix: MixLevels): void {
    this.target = { rain: clamp01(mix.rain), ocean: clamp01(mix.ocean), forest: clamp01(mix.forest) };
    if (!this.nature.hasForest) this.target.forest = 0;
  }

  setMaster(master: number): void {
    this.masterTarget = clamp01(master);
  }

  /** Pause freezes the remaining time at once; sound fades out over 0.4 s. */
  pause(): void {
    if (this.state === 'playing') {
      this.state = 'pausing';
      this.gateDir = -1;
    }
  }

  resume(): void {
    if (this.state === 'pausing' || this.state === 'paused') {
      this.state = 'playing';
      this.gateDir = 1;
    }
  }

  stop(): void {
    if (this.state === 'playing' || this.state === 'pausing') {
      this.state = 'stopping';
      this.gateDir = -1;
    } else if (this.state === 'paused') {
      this.state = 'idle';
      this.events.push({ type: 'stopped', status: this.status() });
    }
  }

  extend(): Plan | null {
    if (this.state !== 'playing' && this.state !== 'pausing' && this.state !== 'paused') return null;
    const t = this.time;
    this.plan = extendPlan(this.plan, t);
    this.events.push({ type: 'plan', runId: this.runId, plan: this.plan, t });
    return this.plan;
  }

  get time(): number {
    return this.frames / RATE * this.speed;
  }

  get currentPlan(): Plan {
    return this.plan;
  }

  get currentState(): CoreState {
    return this.state;
  }

  status(): CoreStatus {
    const t = this.time;
    return {
      runId: this.runId,
      state: this.state,
      t,
      end: this.plan.end,
      envelope: this.state === 'idle' || this.state === 'ended' ? 0 : gainAt(this.plan, t),
      peak: this.peak,
      limited: this.limited,
      rendered: this.rendered,
    };
  }

  takeEvents(): CoreEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Render n frames at the internal rate into left/right from offset. */
  render(left: Float32Array, right: Float32Array, n: number, offset = 0): void {
    const nature = this.nature;
    const gateStep = 1 / (GATE_SECONDS * RATE);
    const frameTime = this.speed / RATE;
    for (let k = 0; k < n; k++) {
      const j = offset + k;
      const state = this.state;
      this.rendered++;
      if (state === 'idle' || state === 'paused' || state === 'ended') {
        left[j] = 0;
        right[j] = 0;
        continue;
      }
      if (this.gateDir !== 0) {
        this.gatePos += this.gateDir * gateStep;
        if (this.gatePos >= 1) { this.gatePos = 1; this.gateDir = 0; }
        if (this.gatePos <= 0) {
          this.gatePos = 0;
          this.gateDir = 0;
          left[j] = 0;
          right[j] = 0;
          if (state === 'pausing') this.state = 'paused';
          if (state === 'stopping') {
            this.state = 'idle';
            this.events.push({ type: 'stopped', status: this.status() });
          }
          continue;
        }
      }
      const t = this.frames * frameTime;
      if (state === 'playing') {
        if (t >= this.plan.end) {
          this.state = 'ended';
          left[j] = 0;
          right[j] = 0;
          this.events.push({ type: 'ended', status: this.status() });
          continue;
        }
        this.frames++;
        if (t >= this.nextTick) {
          this.nextTick += 60;
          this.events.push({ type: 'tick', status: this.status() });
        }
      }

      const lv = this.level, tg = this.target;
      lv.rain += (tg.rain - lv.rain) * LEVEL_COEF;
      lv.ocean += (tg.ocean - lv.ocean) * LEVEL_COEF;
      lv.forest += (tg.forest - lv.forest) * LEVEL_COEF;
      this.master += (this.masterTarget - this.master) * LEVEL_COEF;

      nature.next(lv.rain, lv.ocean, lv.forest);
      const gate = this.gatePos === 1 ? 1 : this.gatePos * this.gatePos * (3 - 2 * this.gatePos);
      const g = this.master * gainAt(this.plan, t) * gate;
      let l = nature.left * g, r = nature.right * g;

      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > this.peak) this.peak = a;
      if (a * this.limiter > PEAK_CEILING) {
        this.limiter = PEAK_CEILING / a;
        this.limited++;
      } else if (this.limiter < 1) {
        this.limiter += (1 - this.limiter) * RELEASE_COEF;
        if (a * this.limiter > PEAK_CEILING) this.limiter = PEAK_CEILING / a;
        this.limited++;
      }
      left[j] = l * this.limiter;
      right[j] = r * this.limiter;
    }
  }
}
