// Messages between the main thread (AudioEngine) and the audio thread (worklet).
import type { Plan } from './envelope.ts';
import type { CallsId, Gaps } from './episodes.ts';
import type { Dynamics } from './sleep.ts';
import type { Places, Point } from './space.ts';
import { isOwn, SOURCE_IDS, type LoopId, type OwnId, type SoundId, type SourceId } from './sources.ts';

/** Effective channel levels 0…1 (a muted or absent channel is sent as 0). */
export type MixLevels = Record<SourceId, number> & { [id: OwnId]: number | undefined };

export function silentMix(): MixLevels {
  return Object.fromEntries(SOURCE_IDS.map(id => [id, 0])) as MixLevels;
}

export const ownIn = (mix: MixLevels): OwnId[] => (Object.keys(mix) as SoundId[]).filter((id): id is OwnId => isOwn(id) && (mix[id] ?? 0) > 0);

export type CoreState = 'idle' | 'playing' | 'pausing' | 'paused' | 'stopping' | 'ended';

export type ToWorklet =
  | { type: 'forest'; pcm: Int16Array }
  | { type: 'loop'; source: LoopId; pcm: Int16Array }
  | { type: 'calls'; source: CallsId; pcm: Int16Array }
  /** An own sound into one of OWN_SLOTS places; an empty one frees the place. */
  | { type: 'own'; slot: number; id: OwnId; pcm: Int16Array }
  | { type: 'gaps'; gaps: Gaps }
  | { type: 'dynamics'; dynamics: Dynamics }
  | { type: 'places'; places: Places; glide?: number }
  | { type: 'hold'; source: SoundId; at: Point | null }
  | { type: 'phase'; source: SoundId; phase: number }
  | { type: 'start'; runId: number; plan: Plan; mix: MixLevels; master: number; speed: number; balance: boolean }
  | { type: 'mix'; mix: MixLevels; glide?: number }
  | { type: 'balance'; on: boolean }
  | { type: 'master'; master: number }
  | { type: 'pause' }
  | { type: 'resume'; fade?: number }
  | { type: 'extend' }
  | { type: 'stop'; fade?: number };

export interface CoreStatus {
  runId: number;
  state: CoreState;
  /** Session time, seconds of audio played (× speed). */
  t: number;
  end: number;
  /** Envelope multiplier now. */
  envelope: number;
  /** How far nature has fallen asleep, 0…1 of the timer (R47); 0 while off. */
  sleep: number;
  /** Where each sound is on its path, 0…1, in the order of SOURCE_IDS, then the own sounds (R44). */
  phases: number[];
  /** Own sounds by their place in the engine. */
  own: (OwnId | null)[];
  /** Highest absolute sample before the peak limiter, this run. */
  peak: number;
  /** Frames where the limiter reduced gain, this run. */
  limited: number;
  /** Frames rendered since the worklet started (all runs). */
  rendered: number;
}

/** Whose phase stands at each position; null = an empty place. */
export const phaseIds = (s: CoreStatus): (SoundId | null)[] => [...SOURCE_IDS, ...s.own];

export type FromWorklet =
  | { type: 'ready'; sampleRate: number; internalRate: number }
  | { type: 'status'; status: CoreStatus; wall: number }
  | { type: 'tick'; status: CoreStatus; wall: number }
  | { type: 'plan'; runId: number; plan: Plan; t: number; wall: number }
  | { type: 'ended'; status: CoreStatus; wall: number }
  | { type: 'stopped'; status: CoreStatus; wall: number }
  | { type: 'error'; message: string };
