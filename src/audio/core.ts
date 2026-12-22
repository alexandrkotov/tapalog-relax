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
import { NatureMix, RATE, seeded, smoothstep } from './nature.ts';
import { DYNAMICS_SPEC, forestHush, keeperOf, mayBegin, sleepGain, sleepStretch, SWINGING, type Dynamics } from './sleep.ts';
import { INNER, isAround, kindOf, periodOf, PHASE, placeAt, spread, type Place, type Places, type Point } from './space.ts';
import { silentMix, type CoreState, type CoreStatus, type MixLevels } from './protocol.ts';
import { createVoice, EXTRA_SOURCES, LOOPS, LoopVoice, OWN_SLOTS, OwnVoice, SOURCE_IDS, type LoopId, type OwnId, type SoundId, type SourceId, type Voice } from './sources.ts';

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

/** Sleep and swells change over minutes: they are worked out every 64 frames. */
const SLOW = 64;
const slowCoef = (seconds: number) => 1 - Math.exp(-SLOW / (seconds * RATE));

/** A slow swell of one sound (R42): from one random level to the next in 12–30 s. */
class Swell {
  private from = 0;
  private to = 0;
  private pos = 1;
  private len = 1;
  constructor(private readonly r: () => number) {}
  /** dB, −5…+3. */
  next(): number {
    if (++this.pos >= this.len) {
      this.from = this.to;
      this.to = this.r() * 8 - 5;
      this.pos = 0;
      this.len = Math.round((12 + 18 * this.r()) * RATE / SLOW);
    }
    return this.from + (this.to - this.from) * smoothstep(this.pos / this.len);
  }
}

interface Ramp { from: number; to: number; pos: number; len: number }

/** Own sounds come after the built-in ones in every array. */
const OWN_AT = SOURCE_IDS.length;
const COUNT = OWN_AT + OWN_SLOTS;
const NO_ID: SoundId = 'own-';

/** Position of each source in the level arrays. */
const AT = Object.fromEntries(SOURCE_IDS.map((id, k) => [id, k])) as Record<SourceId, number>;
const FOREST = AT.forest, RAIN = AT.rain, OCEAN = AT.ocean;
/** In the order of NatureMix.space. */
const BEDS = [RAIN, OCEAN, FOREST];

export class EngineCore {
  readonly nature: NatureMix;
  private readonly voices: Voice[];
  private readonly own = Array.from({ length: OWN_SLOTS }, () => new OwnVoice());
  /** What is at each position; own sounds come and go. */
  private readonly ids: SoundId[] = [...SOURCE_IDS, ...this.own.map(() => NO_ID)];
  private readonly episodic = [...EXTRA_SOURCES.map(isEpisodic), ...this.own.map(() => false)];
  private readonly ramps: (Ramp | null)[] = this.ids.map(() => null);
  private balance = true;
  /** Multiplier of each source: sleep × swell; exactly 1 with both off. */
  private readonly scale = new Float64Array(COUNT).fill(1);
  private readonly asleep = new Float64Array(COUNT).fill(1);
  private readonly swells: (Swell | null)[];
  private readonly at = [...EXTRA_SOURCES.map(id => SOURCE_IDS.indexOf(id)), ...this.own.map((_, k) => OWN_AT + k)];
  // The map (R43, R44), by position in SOURCE_IDS. A sound that was never given
  // a place is not in `spatial` and is computed exactly as before.
  private readonly places: (Place | null)[] = this.ids.map(() => null);
  private readonly held: (Point | null)[] = this.ids.map(() => null);
  private readonly phase = new Float64Array(COUNT).fill(PHASE);
  /** Phase added every 64 frames. */
  private readonly pace = new Float64Array(COUNT);
  /** Four gains a source (see spread), and where they are heading. */
  private readonly space = Float64Array.from({ length: 4 * COUNT }, (_, k) => (k % 4 === 0 || k % 4 === 3 ? 1 : 0));
  private readonly spaceTo = Float64Array.from(this.space);
  private readonly spatial = new Uint8Array(COUNT);
  private readonly bed = new Float64Array(12);
  private readonly spot = new Float64Array(2);
  /** Blocks left of a slower move to new places, with a change of the scene. */
  private moving = 0;
  private spec = DYNAMICS_SPEC.natural;
  /** Episodes with a place on the map have their side from it. */
  private onSpot = { ...DYNAMICS_SPEC.natural, side: 0 };
  private depth = 1;
  private swing = 0;
  /** Never goes back within a session: what fell asleep stays so after +15 (R48). */
  private progress = 0;
  private state: CoreState = 'idle';
  private runId = 0;
  private plan: Plan = makePlan(1);
  private frames = 0;
  private speed = 1;
  // By position in SOURCE_IDS: typed arrays, because every frame reads them.
  private readonly target = new Float64Array(COUNT);
  private readonly level = new Float64Array(COUNT);
  /** Every level has reached its target: nothing to move. */
  private settled = true;
  private keeper: SourceId | null = null;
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
    this.voices = [...EXTRA_SOURCES.map((id, k) => createVoice(id, seed + 7919 * (k + 1))), ...this.own];
    this.swells = this.ids.map((id, k) => (SWINGING as readonly SoundId[]).includes(id) ? new Swell(seeded(seed + 104729 * (k + 1))) : null);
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

  /** An own sound takes a place in the engine; it is silent until the next mix. */
  setOwn(slot: number, id: OwnId, pcm: Int16Array): void {
    if (!this.own[slot]) throw new Error('No such place: ' + slot);
    const k = OWN_AT + slot;
    this.own[slot].load(pcm);
    this.ids[k] = pcm.length ? id : NO_ID;
    this.level[k] = this.target[k] = 0;
    this.ramps[k] = this.places[k] = this.held[k] = null;
    this.phase[k] = PHASE;
    this.pace[k] = this.spatial[k] = 0;
    this.asleep[k] = this.scale[k] = 1;
    for (let c = 0; c < 4; c++) this.space[4 * k + c] = this.spaceTo[4 * k + c] = c === 0 || c === 3 ? 1 : 0;
  }

  /** −1 for an own sound that is not here. */
  private find(id: SoundId): number {
    return this.ids.indexOf(id);
  }

  private episodes(id: (typeof EPISODIC)[number]): CallVoice | ThunderVoice {
    return this.voices[EXTRA_SOURCES.indexOf(id)] as CallVoice | ThunderVoice;
  }

  /** Bounds of the pauses between episodes (R45). */
  setGaps(gaps: Gaps): void {
    for (const id of EPISODIC) this.episodes(id).setGap(gaps[id]);
  }

  /** How lively the sounds are (R42); steady ones glide to it over seconds. */
  setDynamics(d: Dynamics): void {
    this.spec = DYNAMICS_SPEC[d];
    this.onSpot = { ...this.spec, side: 0 };
    this.sides();
  }

  private sides(): void {
    for (const id of EPISODIC) {
      const k = AT[id], p = this.places[k];
      this.episodes(id).variety = p && !isAround(id, p) ? this.onSpot : this.spec;
    }
  }

  /** Places of the composition's sounds (R43). glide: seconds, with a change of the scene. */
  setPlaces(places: Places, glide = 0): void {
    for (let k = 0; k < COUNT; k++) {
      const id = this.ids[k], p = places[id];
      if (!p) continue;
      this.places[k] = p;
      this.pace[k] = kindOf(id, p) ? SLOW / RATE / periodOf(id, p) : 0;
    }
    if (glide > 0) this.moving = Math.round(glide * RATE / SLOW);
    this.sides();
  }

  /** A sound under the finger follows it; null lets it go. */
  hold(id: SoundId, at: Point | null): void {
    const k = this.find(id);
    if (k >= 0) this.held[k] = at;
  }

  setPhase(id: SoundId, phase: number): void {
    const k = this.find(id);
    if (k >= 0 && Number.isFinite(phase)) this.phase[k] = ((phase % 1) + 1) % 1;
  }

  /** Every 64 frames: one step along each path, and the gains of that place. */
  private walk(fresh = false): void {
    const { places, held, phase, pace, space, spaceTo, spatial, spot } = this;
    const coef = slowCoef(this.moving > 0 ? 1 : 0.05);
    if (this.moving > 0) this.moving--;
    let beds = false;
    for (let k = 0; k < places.length; k++) {
      const p = places[k];
      if (!p) continue;
      const id = this.ids[k], h = held[k];
      if (!h && !fresh) { phase[k] += pace[k]; if (phase[k] >= 1) phase[k] -= 1; }
      if (this.level[k] <= 1e-6 && this.target[k] === 0 && !fresh) continue;
      let around: boolean;
      if (h) { spot[0] = h[0]; spot[1] = h[1]; around = Math.hypot(h[0], h[1]) < INNER; }
      else { around = isAround(id, p); if (!around) placeAt(id, p, phase[k], spot); }
      const q = 4 * k;
      spread(id, around, spot[0], spot[1], spaceTo, q);
      const snap = fresh || this.level[k] <= 1e-6;
      let plain = true;
      for (let c = q; c < q + 4; c++) {
        const d = spaceTo[c] - space[c];
        space[c] = snap || Math.abs(d) < 1e-6 ? spaceTo[c] : space[c] + d * coef;
        if (space[c] !== (c === q || c === q + 3 ? 1 : 0)) plain = false;
      }
      spatial[k] = plain ? 0 : 1;
    }
    for (const k of BEDS) if (spatial[k]) beds = true;
    if (beds) for (let b = 0; b < 3; b++) for (let c = 0; c < 4; c++) this.bed[4 * b + c] = space[4 * BEDS[b] + c];
    this.nature.space = beds ? this.bed : null;
  }

  /** Sleep and dynamics for the next 64 frames. fresh: a new session starts from its own values. */
  private slow(t: number, fresh = false): void {
    const { scale, asleep, spec } = this;
    if (this.plan.nature) this.progress = Math.max(this.progress, Math.min(1, t / this.plan.end));
    const p = this.progress, keeper = this.keeper;
    const near = (from: number, to: number, seconds: number) => fresh || Math.abs(to - from) < 1e-4 ? to : from + (to - from) * slowCoef(seconds);
    if (this.depth !== spec.depth) {
      this.depth = near(this.depth, spec.depth, 1.5);
      for (const v of this.voices) v.setDepth?.(this.depth);
    }
    this.swing = near(this.swing, spec.swing, 3);
    for (let k = 0; k < COUNT; k++) {
      const id = this.ids[k];
      // Only a change of the mix can make this step: then it takes seconds.
      asleep[k] = near(asleep[k], p > 0 ? sleepGain(id, p, keeper) : 1, 2);
      let x = asleep[k];
      if (this.swing > 0 && this.swells[k]) {
        const db = this.swells[k]!.next() * this.swing;
        // Rain is squared inside the P0 mix.
        x *= Math.pow(10, db / (id === 'rain' ? 40 : 20));
      }
      scale[k] = x;
    }
    for (const id of EPISODIC) {
      const e = this.episodes(id);
      e.stretch = p > 0 ? sleepStretch(id, p) : 1;
      e.open = mayBegin(asleep[AT[id]]);
    }
    this.nature.hush = p > 0 ? forestHush(p) : 0;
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
    this.level.set(this.target);
    this.settled = true;
    this.masterTarget = this.master = clamp01(master);
    // The plan's fade-in shapes the start; the gate is open at once.
    this.gatePos = 1;
    this.gateDir = 0;
    this.limiter = 1;
    this.peak = 0;
    this.limited = 0;
    this.nextTick = 60;
    this.progress = 0;
    this.slow(0, true);
    this.moving = 0;
    this.walk(true);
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
    const next = silentMix() as Record<SoundId, number>;
    for (const id of SOURCE_IDS) next[id] = clamp01(mix[id]);
    this.own.forEach((v, slot) => { const id = this.ids[OWN_AT + slot] as OwnId; next[id] = v.loaded ? clamp01(mix[id] ?? 0) : 0; });
    if (!this.nature.hasForest) next.forest = 0;
    this.voices.forEach((v, k) => { if (v instanceof LoopVoice && !v.loaded) next[EXTRA_SOURCES[k]] = 0; });
    for (const id of EPISODIC) {
      if (!this.episodes(id).loaded) next[id] = 0;
      else if (next[id] > 0 && this.target[AT[id]] === 0) this.episodes(id).wake(this.level[AT[id]] < 1e-3);
    }
    this.ids.forEach((id, k) => {
      if (glide > 0 && this.state !== 'idle' && this.state !== 'ended') {
        const from = this.level[k];
        this.ramps[k] = from === next[id] ? null : { from, to: next[id], pos: 0, len: Math.max(1, Math.round(glide * RATE)) };
      } else {
        this.ramps[k] = null;
      }
    });
    this.ids.forEach((id, k) => { this.target[k] = next[id]; });
    this.settled = false;
    this.keeper = keeperOf(next);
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
      sleep: this.progress,
      phases: Array.from(this.phase),
      own: this.own.map((v, slot) => (v.loaded ? this.ids[OWN_AT + slot] as OwnId : null)),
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

      if ((this.rendered & (SLOW - 1)) === 0) { this.slow(t); if (state === 'playing') this.walk(); }
      const lv = this.level, tg = this.target, ramps = this.ramps, scale = this.scale;
      if (!this.settled) {
        this.settled = true;
        for (let c = 0; c < COUNT; c++) {
          const ramp = ramps[c];
          if (ramp) {
            const x = ++ramp.pos / ramp.len;
            if (x >= 1) { lv[c] = ramp.to; ramps[c] = null; continue; }
            this.settled = false;
            lv[c] = ramp.from === 0 ? ramp.to * Math.sin(x * Math.PI / 2)
              : ramp.to === 0 ? ramp.from * Math.cos(x * Math.PI / 2)
              : ramp.from + (ramp.to - ramp.from) * x;
          } else if (lv[c] !== tg[c]) {
            this.settled = false;
            const d = tg[c] - lv[c];
            // Snap the last bit: no endless approach into denormal numbers.
            lv[c] = Math.abs(d) < 1e-7 ? tg[c] : lv[c] + d * LEVEL_COEF;
          }
        }
      }
      this.master += (this.masterTarget - this.master) * LEVEL_COEF;

      // P2 sources: a silent voice is not computed at all; it continues from
      // its own state when it comes back.
      let xl = 0, xr = 0, xw = 0;
      const voices = this.voices;
      for (let v = 0; v < voices.length; v++) {
        const level = lv[this.at[v]];
        if (level <= 1e-6) continue;
        // An episode must not push the rain down each time it sounds, and a
        // sound falling asleep must not lift the others: weights stay whole.
        if (!this.episodic[v]) xw += level;
        const heard = level * scale[this.at[v]];
        if (heard <= 1e-6) continue;
        const voice = voices[v];
        voice.next();
        const s = this.at[v];
        if (this.spatial[s]) {
          const a = voice.left * heard, b = voice.right * heard, m = this.space, q = 4 * s;
          xl += a * m[q] + b * m[q + 1];
          xr += a * m[q + 2] + b * m[q + 3];
        } else {
          xl += voice.left * heard;
          xr += voice.right * heard;
        }
      }
      nature.next(lv[RAIN] * scale[RAIN], lv[OCEAN] * scale[OCEAN], lv[FOREST] * scale[FOREST], xl, xr, xw, this.balance);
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
