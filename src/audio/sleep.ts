// «Nature falls asleep» (R47) and the three kinds of dynamics (R42). Pure
// functions of the session's progress: the audio thread plays by them and the
// screen shows the same.

import { isEpisodic } from './episodes.ts';
import { smoothstep } from './nature.ts';
import type { SoundId, SourceId } from './sources.ts';

/**
 * Marks as shares of the timer: of 60 minutes these are 15, 30, 40 and 50.
 * Everything sounds until `start`; by `birds` they sing seldom; by `quiet` the
 * wind and all episodes are gone; from `base` only the steady ground is left.
 */
export const MARKS = { start: 1 / 4, birds: 1 / 2, quiet: 2 / 3, base: 5 / 6 } as const;

/** 0 before from, 1 after to, smooth between. */
const ease = (p: number, from: number, to: number) => smoothstep(Math.max(0, Math.min(1, (p - from) / (to - from))));

type Levels = Readonly<Partial<Record<SoundId, number>>>;
const FALLING: readonly SourceId[] = ['wind', 'crickets'];

/**
 * A mix without steady ground keeps its steadiest voice: a night of nothing
 * but wind must not turn silent twenty minutes early.
 */
export function keeperOf(mix: Levels): SourceId | null {
  for (const id of Object.keys(mix) as SoundId[]) if (mix[id]! > 0 && !isEpisodic(id) && !(FALLING as readonly SoundId[]).includes(id)) return null;
  return FALLING.find(id => mix[id]! > 0) ?? null;
}

/** What is left of a sound at progress p, 1…0. The timer's own fade comes on top. */
export function sleepGain(id: SoundId, p: number, keeper: SourceId | null): number {
  if (id === keeper) return 1;
  switch (id) {
    case 'birds': return (1 - 0.4 * ease(p, MARKS.start, MARKS.birds)) * (1 - ease(p, MARKS.birds, MARKS.quiet));
    case 'owl': case 'thunder': case 'wind': return 1 - ease(p, MARKS.birds, MARKS.quiet);
    case 'crickets': return 1 - ease(p, MARKS.quiet, MARKS.base);
    default: return 1;
  }
}

/** Pauses between episodes grow on the way: birds from the first quarter on. */
export function sleepStretch(id: SoundId, p: number): number {
  return id === 'birds' ? 1 + 3 * ease(p, MARKS.start, MARKS.birds) : 1 + ease(p, MARKS.birds, MARKS.quiet);
}

/** Too quiet to begin anew: what already sounds may end by itself. */
export const mayBegin = (gain: number): boolean => gain > 0.15;

/** The forest is one recording, birds included: its top, where they sing, is taken back. */
export const forestHush = (p: number): number => 0.7 * ease(p, MARKS.start, MARKS.quiet);

// ---------- dynamics ----------
export const DYNAMICS = ['static', 'natural', 'dynamic'] as const;
export type Dynamics = (typeof DYNAMICS)[number];
export const isDynamics = (x: unknown): x is Dynamics => (DYNAMICS as readonly unknown[]).includes(x);

export interface DynamicsSpec {
  /** How far gusts and gurgles move from their middle; 1 = as each voice was made. */
  depth: number;
  /** Slow swells of the nature sounds: 0 none, 1 full (+3 / −5 dB). */
  swing: number;
  /** Louder and quieter episodes, dB. Louder is held short: nothing may startle. */
  up: number;
  down: number;
  /** How far to the side an episode may come, 0…0.5 from the middle. */
  side: number;
}
export const DYNAMICS_SPEC: Record<Dynamics, DynamicsSpec> = {
  static: { depth: 0.2, swing: 0, up: 0.5, down: 0.5, side: 0.05 },
  natural: { depth: 1, swing: 0, up: 1.5, down: 2, side: 0.2 },
  dynamic: { depth: 1.3, swing: 1, up: 2, down: 7, side: 0.38 },
};

/** Fan and noises stay even: people choose them to cover other sounds. */
export const SWINGING: readonly SourceId[] = ['forest', 'rain', 'ocean', 'stream', 'wind', 'fire', 'crickets'];
