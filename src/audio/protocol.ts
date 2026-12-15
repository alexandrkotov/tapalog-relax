// Messages between the main thread (AudioEngine) and the audio thread (worklet).
import type { Plan } from './envelope.ts';

/** Effective channel levels 0…1 (a muted channel is sent as 0). */
export interface MixLevels {
  rain: number;
  ocean: number;
  forest: number;
}

export type CoreState = 'idle' | 'playing' | 'pausing' | 'paused' | 'stopping' | 'ended';

export type ToWorklet =
  | { type: 'forest'; pcm: Int16Array }
  | { type: 'start'; runId: number; plan: Plan; mix: MixLevels; master: number; speed: number }
  | { type: 'mix'; mix: MixLevels }
  | { type: 'master'; master: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'extend' }
  | { type: 'stop' };

export interface CoreStatus {
  runId: number;
  state: CoreState;
  /** Session time, seconds of audio played (× speed). */
  t: number;
  end: number;
  /** Envelope multiplier now. */
  envelope: number;
  /** Highest absolute sample before the peak limiter, this run. */
  peak: number;
  /** Frames where the limiter reduced gain, this run. */
  limited: number;
  /** Frames rendered since the worklet started (all runs). */
  rendered: number;
}

export type FromWorklet =
  | { type: 'ready'; sampleRate: number; internalRate: number }
  | { type: 'status'; status: CoreStatus; wall: number }
  | { type: 'tick'; status: CoreStatus; wall: number }
  | { type: 'plan'; runId: number; plan: Plan; t: number; wall: number }
  | { type: 'ended'; status: CoreStatus; wall: number }
  | { type: 'stopped'; status: CoreStatus; wall: number }
  | { type: 'error'; message: string };
