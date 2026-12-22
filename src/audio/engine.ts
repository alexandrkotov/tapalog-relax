// Main-thread AudioEngine adapter (03-Architecture §02). The only module that
// touches AudioContext. Two output routes are kept side by side for the
// iPhone comparison:
//   'direct' — worklet → AudioContext.destination (main variant);
//   'stream' — worklet → MediaStream → <audio> element (iOS treats it as media
//              playback; candidate fallback if 'direct' stops under lock).
// The third, reference fallback is the untouched P0 page (prepared WAV file +
// system player) shipped at ./p0/.

import type { Plan } from './envelope.ts';
import { CALLS, type Gaps } from './episodes.ts';
import { FOREST_FRAMES, readLoop, RATE } from './nature.ts';
import type { Dynamics } from './sleep.ts';
import type { Places, Point } from './space.ts';
import { ownIn, phaseIds, type FromWorklet, type MixLevels, type ToWorklet } from './protocol.ts';
import { LOOPS, OWN_SLOTS, type OwnId, type SoundId } from './sources.ts';
import workletUrl from './worklet.ts?worker&url';
import forestUrl from '../../p0/greenfield.wav?url';
import fanUrl from '../assets/fan.wav?url';
import birdsUrl from '../assets/birds.wav?url';
import owlUrl from '../assets/owl.wav?url';

export type OutputMode = 'direct' | 'stream';

export interface EngineInfo {
  sampleRate: number;
  requestedRate: number;
  resampling: boolean;
  outputMode: OutputMode;
  contextState: string;
  audioSession: string;
  baseLatency?: number;
}

type Listener = (message: FromWorklet | { type: 'context'; state: string } | { type: 'media'; event: string }) => void;

interface AudioSessionLike { type: string }

export function audioSessionType(): string {
  const s = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
  return s ? s.type : 'unsupported';
}

/** 'play-and-record' only while the microphone is on. */
export function audioSession(type: 'playback' | 'play-and-record'): void {
  const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
  if (session) try { session.type = type; } catch { /* reported via info() */ }
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private element: HTMLAudioElement | null = null;
  private loading: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private requestedRate = RATE;
  private _mode: OutputMode;
  forestLoaded = false;
  /** Where the sounds are on their paths: a new worklet goes on from there. */
  private readonly phases = new Map<SoundId, number>();
  /** Where own sounds are read from; null = not on this phone. */
  ownPcm: (id: OwnId) => Promise<Int16Array | null> = async () => null;
  /** Own sounds in the worklet, and when each was last in the mix. */
  private readonly slots: { id: OwnId | null; used: number }[] = Array.from({ length: OWN_SLOTS }, () => ({ id: null, used: 0 }));
  private turn = 0;
  private mix: MixLevels | null = null;
  private places: Places = {};
  /** A mix that waits for its own sounds to be read; the longest glide asked for meanwhile. */
  private bringing: Promise<void> | null = null;
  private glide = 0;

  constructor(mode: OutputMode) {
    this._mode = mode;
  }

  get mode(): OutputMode {
    return this._mode;
  }

  /** Route change applies to the next prepared graph only (never mid-session). */
  setMode(mode: OutputMode): void {
    if (this.node) throw new Error('Output mode is fixed while the engine is running');
    this._mode = mode;
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(m: Parameters<Listener>[0]): void {
    for (const l of this.listeners) l(m);
  }

  /**
   * Must run synchronously inside the user's tap (iOS audio unlock).
   * Creates or resumes the context and, in stream mode, starts the element.
   * fresh: a new session. A context left suspended since the last one is
   * replaced, not woken: on the iPhone (20.12.2026) a call taken on the
   * speaker after a session had ended left the woken context «running» but
   * silent until the app was restarted. Returns true when it was replaced.
   */
  unlock(fresh = false): boolean {
    audioSession('playback');
    let renewed = false;
    // Never while a load is still running on it.
    if (fresh && this.ctx && this.ctx.state !== 'running' && (this.node || !this.loading)) {
      this.drop();
      renewed = true;
    }
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'playback' });
      } catch {
        // Some engines refuse custom rates; the worklet then interpolates.
        this.requestedRate = 0;
        this.ctx = new AudioContext({ latencyHint: 'playback' });
      }
      this.ctx.onstatechange = () => this.emit({ type: 'context', state: this.ctx?.state ?? 'closed' });
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    if (this._mode === 'stream') {
      if (!this.element) {
        const el = document.createElement('audio');
        el.setAttribute('playsinline', '');
        el.preload = 'none';
        for (const ev of ['pause', 'play', 'playing', 'ended', 'stalled', 'suspend', 'waiting', 'error']) {
          el.addEventListener(ev, () => this.emit({ type: 'media', event: ev }));
        }
        this.element = el;
      }
      void this.element.play().catch(() => {});
    }
    return renewed;
  }

  /** Forget the context and everything built on it; the next prepare() builds anew. */
  private drop(): void {
    const ctx = this.ctx!;
    ctx.onstatechange = null;
    this.node?.disconnect();
    this.node = null;
    this.loading = null;
    this.forestLoaded = false;
    for (const s of this.slots) s.id = null;
    if (this.element) this.element.srcObject = null;
    this.ctx = null;
    void ctx.close().catch(() => {});
  }

  /** Load the worklet and the recordings once. Safe to await repeatedly. */
  prepare(own: readonly OwnId[] = []): Promise<void> {
    if (!this.loading) {
      this.loading = this.load().catch(error => {
        this.loading = null;
        throw error;
      });
    }
    return own.length ? this.loading.then(() => this.bring(own)) : this.loading;
  }

  private missing(ids: readonly OwnId[]): OwnId[] {
    return ids.filter(id => !this.slots.some(s => s.id === id));
  }

  /** Reads own sounds into free places, or in place of those not heard for the longest time. */
  private async bring(ids: readonly OwnId[]): Promise<void> {
    const node = this.node;
    for (const id of this.missing(ids)) {
      const pcm = await this.ownPcm(id).catch(error => { this.emit({ type: 'error', message: 'own sound: ' + String(error) }); return null; });
      if (this.node !== node || !node) return;
      if (!pcm || !this.missing([id]).length) continue;
      const wanted = new Set<OwnId | null>([...ids, ...(this.mix ? ownIn(this.mix) : [])]);
      const slot = this.slots.filter(s => !s.id || !wanted.has(s.id)).sort((a, b) => Number(!!a.id) - Number(!!b.id) || a.used - b.used)[0];
      if (!slot) return;
      slot.id = id;
      slot.used = ++this.turn;
      this.post({ type: 'own', slot: this.slots.indexOf(slot), id, pcm }, node, [pcm.buffer]);
      const phase = this.phases.get(id);
      if (phase !== undefined) this.post({ type: 'phase', source: id, phase }, node);
    }
  }

  /** A deleted sound leaves the engine once it has faded. */
  forget(id: OwnId): void {
    setTimeout(() => {
      const k = this.slots.findIndex(s => s.id === id);
      if (k < 0) return;
      this.slots[k].id = null;
      this.post({ type: 'own', slot: k, id, pcm: new Int16Array(0) });
    }, 1500);
  }

  private async load(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) throw new Error('AudioContext not unlocked');
    const recording = (url: string, frames: number, name: string, channels: 1 | 2 = 2) => fetch(url).then(async r => {
      if (!r.ok) throw new Error('recording missing (' + r.status + ')');
      return readLoop(await r.arrayBuffer(), frames, name, channels);
    }).catch(error => {
      // The other sounds still work without the recording (P0 behaviour).
      this.emit({ type: 'error', message: name + ': ' + String(error) });
      return null;
    });
    const [, pcm, fan, birds, owl] = await Promise.all([
      ctx.audioWorklet.addModule(workletUrl),
      recording(forestUrl, FOREST_FRAMES, 'forest'),
      recording(fanUrl, LOOPS.fan, 'fan'),
      recording(birdsUrl, CALLS.birds.frames, 'birds', 1),
      recording(owlUrl, CALLS.owl.frames, 'owl', 1),
    ]);
    const node = new AudioWorkletNode(ctx, 'tapalog-relax', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.port.onmessage = (event: MessageEvent<FromWorklet>) => {
      const m = event.data;
      if (m.type === 'status') phaseIds(m.status).forEach((id, k) => { if (id) this.phases.set(id, m.status.phases[k]); });
      this.emit(m);
    };
    for (const [source, phase] of this.phases) this.post({ type: 'phase', source, phase }, node);
    if (pcm) {
      const copy = pcm.slice();
      this.post({ type: 'forest', pcm: copy }, node, [copy.buffer]);
      this.forestLoaded = true;
    }
    if (fan) {
      const copy = fan.slice();
      this.post({ type: 'loop', source: 'fan', pcm: copy }, node, [copy.buffer]);
    }
    for (const [source, calls] of [['birds', birds], ['owl', owl]] as const) {
      if (!calls) continue;
      const copy = calls.slice();
      this.post({ type: 'calls', source, pcm: copy }, node, [copy.buffer]);
    }
    if (this._mode === 'stream') {
      const dest = ctx.createMediaStreamDestination();
      node.connect(dest);
      const el = this.element!;
      el.srcObject = dest.stream;
      await el.play();
    } else {
      node.connect(ctx.destination);
    }
    this.node = node;
  }

  private post(message: ToWorklet, node = this.node, transfer: Transferable[] = []): void {
    node?.port.postMessage(message, transfer);
  }

  start(runId: number, plan: Plan, mix: MixLevels, master: number, speed = 1, balance = true): void {
    this.mix = mix;
    this.post({ type: 'start', runId, plan, mix, master, speed, balance });
    // Added while the others were loading.
    if (this.missing(ownIn(mix)).length) this.setMix(mix, 1);
  }
  setMix(mix: MixLevels, glide = 0): void {
    const own = ownIn(mix);
    this.mix = mix;
    for (const s of this.slots) if (s.id && own.includes(s.id)) s.used = ++this.turn;
    if (!this.node || (!this.bringing && !this.missing(own).length)) { this.post({ type: 'mix', mix, glide }); return; }
    // Everything waits for the sound to be read, a moment: one glide, not two.
    this.glide = Math.max(this.glide, glide);
    this.bringing ??= this.bringThenMix().finally(() => { this.bringing = null; });
  }
  private async bringThenMix(): Promise<void> {
    let read: MixLevels | null = null;
    // The mix may change while a sound is read.
    while (this.mix && read !== this.mix) { read = this.mix; await this.bring(ownIn(read)); }
    this.post({ type: 'places', places: this.places, glide: 0 });
    this.post({ type: 'mix', mix: this.mix!, glide: this.glide });
    this.glide = 0;
  }
  setGaps(gaps: Gaps): void { this.post({ type: 'gaps', gaps }); }
  setDynamics(dynamics: Dynamics): void { this.post({ type: 'dynamics', dynamics }); }
  setPlaces(places: Places, glide = 0): void { this.places = places; this.post({ type: 'places', places, glide }); }
  /** Under the finger on the map; null = let go. */
  hold(source: SoundId, at: Point | null): void { this.post({ type: 'hold', source, at }); }
  setPhase(source: SoundId, phase: number): void {
    this.phases.set(source, phase);
    this.post({ type: 'phase', source, phase });
  }
  setBalance(on: boolean): void { this.post({ type: 'balance', on }); }
  setMaster(master: number): void { this.post({ type: 'master', master }); }
  pause(): void { this.post({ type: 'pause' }); }
  resume(fade?: number): void { this.post({ type: 'resume', fade }); }
  extend(): void { this.post({ type: 'extend' }); }
  stop(fade?: number): void { this.post({ type: 'stop', fade }); }

  /** Let the device sleep once the worklet has gone silent. */
  async idle(): Promise<void> {
    if (this.element && !this.element.paused) this.element.pause();
    if (this.ctx && this.ctx.state === 'running') await this.ctx.suspend().catch(() => {});
  }

  get contextState(): string {
    return this.ctx?.state ?? 'none';
  }

  info(): EngineInfo {
    const rate = this.ctx?.sampleRate ?? 0;
    return {
      sampleRate: rate,
      requestedRate: this.requestedRate,
      resampling: rate !== 0 && rate !== RATE,
      outputMode: this._mode,
      contextState: this.contextState,
      audioSession: audioSessionType(),
      baseLatency: this.ctx?.baseLatency,
    };
  }
}
