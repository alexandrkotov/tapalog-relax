// Session owns the transport (03-Architecture §02, §04): run id, state, pause
// reason and plan. Commands are applied in order; a late answer from an old
// load can never start sound. The audio thread is the time source.

import { makePlan, type Plan } from '../audio/envelope.ts';
import type { Gaps } from '../audio/episodes.ts';
import type { Dynamics } from '../audio/sleep.ts';
import type { Places } from '../audio/space.ts';
import { ownIn, type CoreStatus, type FromWorklet, type MixLevels } from '../audio/protocol.ts';
import type { OwnId } from '../audio/sources.ts';
import { SCENE_GLIDE_SECONDS } from '../audio/core.ts';
import type { TimerConfig } from '../model/recipe.ts';
import type { Journal, KeyValueStore } from '../platform/journal.ts';

/** What the session plays: computed from the working recipe and settings. */
export interface SessionInput {
  mix: MixLevels;
  /** Pauses of the episodic sounds (R45). */
  gaps: Gaps;
  dynamics: Dynamics;
  /** Where the sounds are and how they move (R43, R44). */
  places: Places;
  /** 0…100 */
  master: number;
  timer: TimerConfig;
  balance: boolean;
  /** R22: may come back by itself after a call. */
  autoResume?: boolean;
}

/** R49, 03-Architecture §04: night repeat — 30 min, 30 s in, half the normal master. */
export const NIGHT_MINUTES = 30;
export const NIGHT_ATTACK = 30;
export const NIGHT_MASTER_SCALE = 0.5;
/** R22: return after a call over 5 s. R50: the hold gesture ends over 3 s. */
export const CALL_RESUME_FADE = 5;
export const HOLD_STOP_FADE = 3;

const audibleMix = (mix: MixLevels) => Object.values(mix).some(v => v! > 0);

export type SessionState = 'ready' | 'preparing' | 'playing' | 'paused' | 'interrupted' | 'ended' | 'error';
export type PauseReason = 'user' | 'system' | 'media' | 'other-instance' | 'remote';
export type EndReason = 'timer' | 'user' | 'error';
/** What interrupted the sound: a call comes back by itself (R22), the output never does (R23). */
export type InterruptKind = 'call' | 'output' | 'other';

export interface EnginePort {
  /** fresh: a new session (see AudioEngine.unlock); true when the context was replaced. */
  unlock(fresh?: boolean): boolean | void;
  /** own: own sounds that must be there from the first moment. */
  prepare(own?: readonly OwnId[]): Promise<void>;
  start(runId: number, plan: Plan, mix: MixLevels, master: number, speed?: number, balance?: boolean): void;
  setMix(mix: MixLevels, glide?: number): void;
  setGaps(gaps: Gaps): void;
  setDynamics(dynamics: Dynamics): void;
  setPlaces(places: Places, glide?: number): void;
  setBalance(on: boolean): void;
  setMaster(master: number): void;
  pause(): void;
  resume(fade?: number): void;
  extend(): void;
  stop(fade?: number): void;
  idle(): Promise<void>;
}

export type EngineMessage = FromWorklet | { type: 'context'; state: string } | { type: 'media'; event: string };

export interface ActiveRun {
  runId: number;
  startedAt: number;
  end: number;
  t: number;
  seenAt: number;
}

export const ACTIVE_RUN_KEY = 'tr.activeRun.v1';
const IDLE_AFTER_PAUSE_MS = 700;

export class Session {
  state: SessionState = 'ready';
  pauseReason: PauseReason | null = null;
  endReason: EndReason | null = null;
  runId = 0;
  plan: Plan | null = null;
  status: CoreStatus | null = null;
  error = '';
  interruptKind: InterruptKind | null = null;
  /** True for a «Sleep again» run (R49): half the normal master. */
  night = false;
  private ctxState = '';
  /** Unfinished run found at boot (forced close, crash, OS kill). */
  readonly previous: ActiveRun | null;
  private listeners = new Set<() => void>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMarker = 0;

  constructor(
    private readonly engine: EnginePort,
    private readonly journal: Journal,
    private readonly store: KeyValueStore,
    private readonly input: () => SessionInput,
    private readonly speed = 1,
    private readonly now: () => number = Date.now,
  ) {
    this.previous = this.readMarker();
    if (this.previous) {
      journal.add('previous-run-unfinished', { ...this.previous });
      this.clearMarker();
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  private set(state: SessionState): void {
    if (this.state === state) return;
    this.state = state;
    this.changed();
  }

  get active(): boolean {
    return this.state === 'playing' || this.state === 'paused' || this.state === 'interrupted' || this.state === 'preparing';
  }

  /** Play would give only silence: no sound in the mix, or all off or at zero. */
  get nothingToPlay(): boolean {
    return this.state !== 'playing' && this.state !== 'preparing' && !audibleMix(this.input().mix);
  }

  /** Play button. Must be called directly from the user's tap. */
  async toggle(): Promise<void> {
    if (this.nothingToPlay) {
      this.journal.add('start-refused', { reason: 'silent-mix', state: this.state });
      return;
    }
    if (this.state === 'playing') return this.pause('user');
    if (this.state === 'paused' || this.state === 'interrupted') return this.resume();
    if (this.state === 'preparing') return;
    return this.start();
  }

  /** R49: «Sleep again» from the night clock after the end. */
  async startNight(): Promise<void> {
    if (this.active) return;
    return this.start(true);
  }

  private masterOf(s: SessionInput): number {
    return (this.night ? s.master * NIGHT_MASTER_SCALE : s.master) / 100;
  }

  async start(night = false): Promise<void> {
    const s = this.input();
    if (!audibleMix(s.mix)) {
      this.journal.add('start-refused', { reason: 'silent-mix' });
      return;
    }
    const runId = ++this.runId;
    this.endReason = null;
    this.pauseReason = null;
    this.error = '';
    this.status = null;
    this.interruptKind = null;
    this.night = night;
    // The night repeat keeps the fade type of the composition and never
    // changes the composition or the normal master (03-Architecture §04).
    this.plan = night
      ? makePlan(NIGHT_MINUTES * 60, { attack: NIGHT_ATTACK, type: s.timer.fadeType, nature: s.timer.nature })
      : planFor(s.timer);
    this.set('preparing');
    this.cancelIdle();
    try {
      if (this.engine.unlock(true)) this.journal.add('context-renewed', { runId });
      await this.engine.prepare(ownIn(s.mix));
    } catch (error) {
      if (runId !== this.runId) return;
      this.error = String(error);
      this.journal.add('error', { during: 'prepare', message: this.error });
      this.set('error');
      return;
    }
    // Stop pressed or another start during loading: stay silent.
    if (runId !== this.runId || this.state !== 'preparing') {
      this.journal.add('late-load-ignored', { runId });
      return;
    }
    // The mix may have changed while loading: read it again.
    const now = this.input();
    this.engine.setGaps(now.gaps);
    this.engine.setDynamics(now.dynamics);
    this.engine.setPlaces(now.places);
    this.engine.start(runId, this.plan, now.mix, this.masterOf(now), this.speed, now.balance);
    this.journal.add(night ? 'start-night' : 'start', { runId, minutes: night ? NIGHT_MINUTES : s.timer.minutes, plan: this.plan, mix: compact(now.mix), master: now.master, played: Math.round(this.masterOf(now) * 100), balance: now.balance, speed: this.speed });
    this.writeMarker(0);
    this.set('playing');
  }

  pause(reason: PauseReason): void {
    if (this.state !== 'playing') return;
    this.engine.pause();
    this.pauseReason = reason;
    this.journal.add(reason === 'user' ? 'pause' : 'interrupt', { reason, t: this.status?.t });
    this.set(reason === 'user' || reason === 'remote' ? 'paused' : 'interrupted');
    this.scheduleIdle();
  }

  resume(fade?: number): void {
    if (this.state !== 'paused' && this.state !== 'interrupted') return;
    this.cancelIdle();
    this.engine.unlock();
    this.engine.resume(fade);
    this.journal.add(fade ? 'auto-resume' : 'resume', { after: this.pauseReason, kind: this.interruptKind, fade, t: this.status?.t });
    this.pauseReason = null;
    this.interruptKind = null;
    this.set('playing');
  }

  /** fade: seconds to silence (the hold gesture, R50). */
  stop(fade?: number): void {
    if (!this.active) return;
    const wasPreparing = this.state === 'preparing';
    if (wasPreparing) this.runId++; // invalidate the pending load
    else this.engine.stop(fade);
    this.cancelIdle();
    this.journal.add('stop', { t: this.status?.t, peak: this.status ? round(this.status.peak, 4) : undefined, limited: this.status?.limited });
    this.finish('user');
    if (wasPreparing) void this.engine.idle();
  }

  /** After listening to something else there is no ended session to speak of. */
  clear(): void {
    if (this.state !== 'ended') return;
    this.endReason = null;
    this.status = null;
    this.set('ready');
  }

  extend(): void {
    if (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'interrupted') return;
    this.engine.extend();
    this.journal.add('extend-request', { t: this.status?.t });
  }

  /**
   * Levels, master or balance changed. glide: true for a scene change (4 s,
   * R05) or seconds (comparison, R37). Glides only while sound plays; in a
   * pause the new mix is simply waiting for Continue.
   */
  mixChanged(glide: boolean | number = 0): void {
    const s = this.input();
    const seconds = glide === true ? SCENE_GLIDE_SECONDS : typeof glide === 'number' ? glide : 0;
    this.engine.setGaps(s.gaps);
    this.engine.setDynamics(s.dynamics);
    this.engine.setPlaces(s.places, this.state === 'playing' ? seconds : 0);
    this.engine.setMix(s.mix, this.state === 'playing' ? seconds : 0);
    this.engine.setMaster(this.masterOf(s));
    this.engine.setBalance(s.balance);
  }

  /** Called by the platform layer when the page or system interferes. */
  interrupt(reason: PauseReason): void {
    this.pause(reason);
  }

  handle(m: EngineMessage): void {
    switch (m.type) {
      case 'status':
      case 'tick':
        if (m.status.runId !== this.runId) return;
        this.status = m.status;
        if (m.type === 'tick') {
          this.journal.add('tick', { t: round(m.status.t), env: round(m.status.envelope, 4), peak: round(m.status.peak, 4), sleep: m.status.sleep ? round(m.status.sleep, 2) : undefined, audioWall: m.wall });
          this.writeMarker(m.status.t);
        } else if (this.now() - this.lastMarker > 15000 && this.state === 'playing') {
          this.writeMarker(m.status.t);
        }
        this.changed();
        return;
      case 'plan':
        if (m.runId !== this.runId) return;
        this.plan = m.plan;
        this.journal.add('extend', { t: round(m.t), end: m.plan.end, ext: m.plan.ext });
        this.changed();
        return;
      case 'ended':
        if (m.status.runId !== this.runId || this.state === 'ended') return;
        this.status = m.status;
        this.journal.add('end', { reason: 'timer', t: round(m.status.t), audioWall: m.wall, peak: round(m.status.peak, 4), limited: m.status.limited });
        this.finish('timer');
        void this.engine.idle();
        return;
      case 'stopped':
        if (m.status.runId === this.runId) void this.engine.idle();
        return;
      case 'error':
        this.journal.add('engine-error', { message: m.message });
        return;
      case 'ready':
        this.journal.add('worklet-ready', { sampleRate: m.sampleRate, internalRate: m.internalRate });
        return;
      case 'context': {
        const before = this.ctxState;
        this.ctxState = m.state;
        this.journal.add('context-state', { state: m.state, session: this.state });
        if (this.state === 'playing' && m.state !== 'running') {
          // iPhone journals (P1, 16.12.2026): a call interrupts the context;
          // removed headphones suspend it first. Only a call may come back.
          this.interruptKind = m.state === 'interrupted' ? 'call' : 'output';
          this.interrupt('system');
        }
        // iOS announces a call as a lock-screen pause first and interrupts
        // the context ~50 ms later: show it as a system interruption, not as
        // the user's own pause.
        else if (this.state === 'paused' && this.pauseReason === 'remote' && m.state === 'interrupted') {
          this.pauseReason = 'system';
          this.interruptKind = 'call';
          this.journal.add('interrupt', { reason: 'system', after: 'remote', kind: 'call', t: this.status?.t });
          this.set('interrupted');
        }
        // The call is over: iOS leaves «interrupted» (to suspended, then
        // running when the page is shown). R22: come back over 5 s if allowed;
        // a pause the user made is never undone.
        else if (before === 'interrupted' && m.state !== 'interrupted' && this.state === 'interrupted' && this.interruptKind === 'call') {
          if (!this.input().autoResume) this.journal.add('auto-resume-off', { t: this.status?.t });
          else if (m.state === 'running') this.resume(CALL_RESUME_FADE);
          else {
            // Ask the system; if it lets the context run, the 'running'
            // state comes next and the branch below resumes.
            this.journal.add('auto-resume-try', { state: m.state });
            this.engine.unlock();
          }
        }
        else if (m.state === 'running' && this.state === 'interrupted' && this.interruptKind === 'call' && before === 'suspended' && this.input().autoResume) {
          this.resume(CALL_RESUME_FADE);
        }
        return;
      }
      case 'media':
        this.journal.add('media-' + m.event, { session: this.state });
        if (this.state === 'playing' && m.event === 'pause') { this.interruptKind = 'output'; this.interrupt('media'); }
        return;
    }
  }

  private finish(reason: EndReason): void {
    this.endReason = reason;
    this.pauseReason = null;
    this.interruptKind = null;
    this.clearMarker();
    this.set('ended');
    this.changed();
  }

  private scheduleIdle(): void {
    this.cancelIdle();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.state === 'paused' || this.state === 'interrupted') void this.engine.idle();
    }, IDLE_AFTER_PAUSE_MS);
  }

  private cancelIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private readMarker(): ActiveRun | null {
    try {
      const raw = this.store.getItem(ACTIVE_RUN_KEY);
      return raw ? (JSON.parse(raw) as ActiveRun) : null;
    } catch {
      return null;
    }
  }

  private writeMarker(t: number): void {
    this.lastMarker = this.now();
    const run: ActiveRun = { runId: this.runId, startedAt: this.lastMarker - t * 1000, end: this.plan?.end ?? 0, t: round(t), seenAt: this.lastMarker };
    try { this.store.setItem(ACTIVE_RUN_KEY, JSON.stringify(run)); } catch { /* ignore */ }
  }

  private clearMarker(): void {
    this.store.removeItem(ACTIVE_RUN_KEY);
  }
}

export function planFor(t: TimerConfig): Plan {
  return makePlan(t.minutes * 60, { attack: t.attack, fade: t.fade, type: t.fadeType, nature: t.nature });
}

/** Journal form of a mix: only the sources that sound. */
export function compact(mix: MixLevels): Record<string, number> {
  return Object.fromEntries(Object.entries(mix).filter((e): e is [string, number] => e[1]! > 0));
}

function round(x: number, digits = 1): number {
  const k = 10 ** digits;
  return Math.round(x * k) / k;
}
