// Session owns the transport (03-Architecture §02, §04): run id, state, pause
// reason and plan. Commands are applied in order; a late answer from an old
// load can never start sound. The audio thread is the time source.

import { makePlan, type Plan } from '../audio/envelope.ts';
import type { CoreStatus, FromWorklet, MixLevels } from '../audio/protocol.ts';
import type { Journal, KeyValueStore } from '../platform/journal.ts';
import { anyAudible, effectiveMix, type Settings } from './settings.ts';

export type SessionState = 'ready' | 'preparing' | 'playing' | 'paused' | 'interrupted' | 'ended' | 'error';
export type PauseReason = 'user' | 'system' | 'media' | 'other-instance' | 'remote';
export type EndReason = 'timer' | 'user' | 'error';

export interface EnginePort {
  unlock(): void;
  prepare(): Promise<void>;
  start(runId: number, plan: Plan, mix: MixLevels, master: number, speed?: number): void;
  setMix(mix: MixLevels): void;
  setMaster(master: number): void;
  pause(): void;
  resume(): void;
  extend(): void;
  stop(): void;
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
  /** Unfinished run found at boot (forced close, crash, OS kill). */
  readonly previous: ActiveRun | null;
  private listeners = new Set<() => void>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMarker = 0;

  constructor(
    private readonly engine: EnginePort,
    private readonly journal: Journal,
    private readonly store: KeyValueStore,
    private readonly settings: () => Settings,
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

  /** Play button. Must be called directly from the user's tap. */
  async toggle(): Promise<void> {
    if (this.state === 'playing') return this.pause('user');
    if (this.state === 'paused' || this.state === 'interrupted') return this.resume();
    if (this.state === 'preparing') return;
    return this.start();
  }

  async start(): Promise<void> {
    const s = this.settings();
    if (!anyAudible(s)) {
      this.journal.add('start-refused', { reason: 'silent-mix' });
      return;
    }
    const runId = ++this.runId;
    this.endReason = null;
    this.pauseReason = null;
    this.error = '';
    this.status = null;
    this.plan = makePlan(s.minutes * 60, { attack: s.attack, fade: s.fade, type: s.fadeType });
    this.set('preparing');
    this.cancelIdle();
    try {
      this.engine.unlock();
      await this.engine.prepare();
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
    const mix = effectiveMix(s);
    this.engine.start(runId, this.plan, mix, s.master / 100, this.speed);
    this.journal.add('start', { runId, minutes: s.minutes, plan: this.plan, mix, master: s.master, speed: this.speed });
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

  resume(): void {
    if (this.state !== 'paused' && this.state !== 'interrupted') return;
    this.cancelIdle();
    this.engine.unlock();
    this.engine.resume();
    this.journal.add('resume', { after: this.pauseReason, t: this.status?.t });
    this.pauseReason = null;
    this.set('playing');
  }

  stop(): void {
    if (!this.active) return;
    const wasPreparing = this.state === 'preparing';
    if (wasPreparing) this.runId++; // invalidate the pending load
    else this.engine.stop();
    this.cancelIdle();
    this.journal.add('stop', { t: this.status?.t });
    this.finish('user');
    if (wasPreparing) void this.engine.idle();
  }

  extend(): void {
    if (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'interrupted') return;
    this.engine.extend();
    this.journal.add('extend-request', { t: this.status?.t });
  }

  mixChanged(): void {
    const s = this.settings();
    this.engine.setMix(effectiveMix(s));
    this.engine.setMaster(s.master / 100);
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
          this.journal.add('tick', { t: round(m.status.t), env: round(m.status.envelope, 4), peak: round(m.status.peak, 4), audioWall: m.wall });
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
      case 'context':
        this.journal.add('context-state', { state: m.state, session: this.state });
        if (this.state === 'playing' && m.state !== 'running') this.interrupt('system');
        return;
      case 'media':
        this.journal.add('media-' + m.event, { session: this.state });
        if (this.state === 'playing' && m.event === 'pause') this.interrupt('media');
        return;
    }
  }

  private finish(reason: EndReason): void {
    this.endReason = reason;
    this.pauseReason = null;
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

function round(x: number, digits = 1): number {
  const k = 10 ** digits;
  return Math.round(x * k) / k;
}
