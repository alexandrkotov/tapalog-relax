// Audio-thread engine: P0 sound + session clock + envelope + gate + limiter.
// Pure TypeScript with no Web API dependency, so the same code runs in the
// AudioWorklet and in accelerated Node tests.
//
// The session clock counts frames actually rendered while playing
// (03-Architecture §04). Timer, fade and the final silence are computed here,
// so the session ends on time even if iOS throttles the page's main thread
// while the phone is locked.

import { extendPlan, gainAt, makePlan, type Plan } from './envelope.ts';
import { EPISODIC, isEpisodic, type CallsId, type CallVoice, type Gaps, type ThunderVoice } from './episodes.ts';
import { NatureMix, RATE } from './nature.ts';
import { silentMix, type CoreState, type CoreStatus, type MixLevels } from './protocol.ts';
import { createVoice, EXTRA_SOURCES, LOOPS, LoopVoice, SOURCE_IDS, type LoopId, type Voice } from './sources.ts';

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

/** Scene change cross-fade (R05: 3–5 s). */
export const SCENE_GLIDE_SECONDS = 4;

interface Ramp { from: number; to: number; pos: number; len: number }

export class EngineCore {
  readonly nature: NatureMix;
  private readonly voices: Voice[];
  private readonly episodic = EXTRA_SOURCES.map(isEpisodic);
  private readonly ramps: (Ramp | null)[] = SOURCE_IDS.map(() => null);
  private balance = true;
  private state: CoreState = 'idle';
  private runId = 0;
  private plan: Plan = makePlan(1);
  private frames = 0;
  private speed = 1;
  private target: MixLevels = silentMix();
  private level: MixLevels = silentMix();
  private masterTarget = 1;
  private master = 1;
  private gatePos = 0;
  private gateDir = 0;
  /** Length of the current gate move: 0.4 s, or longer on request (R22, R50). */
  private gateSeconds = GATE_SECONDS;
  private limiter = 1;
  private peak = 0;
  private limited = 0;
  private rendered = 0;
  private nextTick = 60;
  private events: CoreEvent[] = [];

  constructor(random: () => number = Math.random, recording: Int16Array | null = null, seed = 1 + Math.floor(Math.random() * 1e9)) {
    // The P2 voices never draw from P0's generator: its sequence stays P0's.
    this.nature = new NatureMix(random, recording);
    this.voices = EXTRA_SOURCES.map((id, k) => createVoice(id, seed + 7919 * (k + 1)));
  }

  /** The recording of a looped source; its channel stays at zero without one. */
  setLoop(id: LoopId, pcm: Int16Array): void {
    if (pcm.length !== LOOPS[id] * 2) throw new Error('Invalid length: ' + id);
    (this.voices[EXTRA_SOURCES.indexOf(id)] as LoopVoice).load(pcm);
  }

  /** The recorded calls of an episodic source; silent without them. */
  setCalls(id: CallsId, pcm: Int16Array): void {
    (this.episodes(id) as CallVoice).load(pcm);
  }

  private episodes(id: (typeof EPISODIC)[number]): CallVoice | ThunderVoice {
    return this.voices[EXTRA_SOURCES.indexOf(id)] as CallVoice | ThunderVoice;
  }

  /** Bounds of the pauses between episodes (R45). */
  setGaps(gaps: Gaps): void {
    for (const id of EPISODIC) this.episodes(id).setGap(gaps[id]);
  }

  setBalance(on: boolean): void {
    this.balance = on;
  }

  start(runId: number, plan: Plan, mix: MixLevels, master: number, speed = 1, balance = this.balance): void {
    this.balance = balance;
    this.ramps.fill(null);
    this.runId = runId;
    this.plan = plan;
    this.frames = 0;
    this.speed = speed > 0 && Number.isFinite(speed) ? speed : 1;
    this.setMix(mix);
    for (const id of EPISODIC) this.episodes(id).restart();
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

  /**
   * New channel levels. Without glide they follow within ~60 ms (slider).
   * With glide (scene change, R05) each channel moves over that many seconds:
   * entering and leaving sources use equal-power sine/cosine curves, sources
   * present in both mixes move linearly. A new glide starts from the level
   * actually reached.
   */
  setMix(mix: MixLevels, glide = 0): void {
    const next = silentMix();
    for (const id of SOURCE_IDS) next[id] = clamp01(mix[id]);
    if (!this.nature.hasForest) next.forest = 0;
    this.voices.forEach((v, k) => { if (v instanceof LoopVoice && !v.loaded) next[EXTRA_SOURCES[k]] = 0; });
    for (const id of EPISODIC) {
      if (!this.episodes(id).loaded) next[id] = 0;
      else if (next[id] > 0 && this.target[id] === 0) this.episodes(id).wake(this.level[id] < 1e-3);
    }
    SOURCE_IDS.forEach((id, k) => {
      if (glide > 0 && this.state !== 'idle' && this.state !== 'ended') {
        const from = this.level[id];
        this.ramps[k] = from === next[id] ? null : { from, to: next[id], pos: 0, len: Math.max(1, Math.round(glide * RATE)) };
      } else {
        this.ramps[k] = null;
      }
    });
    this.target = next;
  }

  setMaster(master: number): void {
    this.masterTarget = clamp01(master);
  }

  /** Pause freezes the remaining time at once; sound fades out over 0.4 s. */
  pause(): void {
    if (this.state === 'playing') {
      this.state = 'pausing';
      this.gateDir = -1;
      this.gateSeconds = GATE_SECONDS;
    }
  }

  /** fade: seconds to come back; 5 s after a call (R22). */
  resume(fade = GATE_SECONDS): void {
    if (this.state === 'pausing' || this.state === 'paused') {
      this.state = 'playing';
      this.gateDir = 1;
      this.gateSeconds = Math.max(GATE_SECONDS, fade);
    }
  }

  /** fade: seconds to silence; longer for the hold gesture (R50). */
  stop(fade = GATE_SECONDS): void {
    if (this.state === 'playing' || this.state === 'pausing') {
      this.state = 'stopping';
      this.gateDir = -1;
      this.gateSeconds = Math.max(GATE_SECONDS, fade);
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
    const gateStep = 1 / (this.gateSeconds * RATE);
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

      const lv = this.level, tg = this.target, ramps = this.ramps;
      for (let c = 0; c < SOURCE_IDS.length; c++) {
        const id = SOURCE_IDS[c], ramp = ramps[c];
        if (ramp) {
          const x = ++ramp.pos / ramp.len;
          if (x >= 1) { lv[id] = ramp.to; ramps[c] = null; continue; }
          lv[id] = ramp.from === 0 ? ramp.to * Math.sin(x * Math.PI / 2)
            : ramp.to === 0 ? ramp.from * Math.cos(x * Math.PI / 2)
            : ramp.from + (ramp.to - ramp.from) * x;
        } else if (lv[id] !== tg[id]) {
          const d = tg[id] - lv[id];
          // Snap the last bit: no endless approach into denormal numbers.
          lv[id] = Math.abs(d) < 1e-7 ? tg[id] : lv[id] + d * LEVEL_COEF;
        }
      }
      this.master += (this.masterTarget - this.master) * LEVEL_COEF;

      // P2 sources: a silent voice is not computed at all; it continues from
      // its own state when it comes back.
      let xl = 0, xr = 0, xw = 0;
      const voices = this.voices;
      for (let v = 0; v < voices.length; v++) {
        const level = lv[EXTRA_SOURCES[v]];
        if (level <= 1e-6) continue;
        const voice = voices[v];
        voice.next();
        xl += voice.left * level;
        xr += voice.right * level;
        // An episode must not push the rain down each time it sounds.
        if (!this.episodic[v]) xw += level;
      }
      nature.next(lv.rain, lv.ocean, lv.forest, xl, xr, xw, this.balance);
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
