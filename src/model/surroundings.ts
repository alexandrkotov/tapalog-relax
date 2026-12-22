// The surroundings of a scene (R06–R08): time of day, season, weather and how
// much the picture moves. One choice for the whole app; nothing here changes
// the sound, and nothing asks the network or the location.

import type { SourceId } from '../audio/sources.ts';

export const TIMES = ['morning', 'day', 'evening', 'night'] as const;
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export const WEATHERS = ['clear', 'clouds', 'rain', 'snow', 'fog'] as const;
export const MOTIONS = ['still', 'calm', 'lively'] as const;
export type Time = (typeof TIMES)[number];
export type Season = (typeof SEASONS)[number];
export type Weather = (typeof WEATHERS)[number];
export type Motion = (typeof MOTIONS)[number];

/** What the user chose. */
export interface Look {
  time: Time | 'auto';
  season: Season | 'auto';
  /** 'sounds': the picture follows the mix (R08); otherwise it is independent. */
  weather: Weather | 'sounds';
  /** 'auto': calm, or still where the system asks for less motion (R06). */
  motion: Motion | 'auto';
}

/** Seen besides the weather, only when the picture follows the sounds. */
export interface Extras { storm?: boolean; wind?: boolean; birds?: boolean; fireflies?: boolean; fire?: boolean }
/** What is shown now. */
export interface Env { time: Time; season: Season; weather: Weather; extras: Extras }

export const defaultLook = (): Look => ({ time: 'auto', season: 'auto', weather: 'sounds', motion: 'auto' });

export function cleanLook(x: unknown): Look {
  const d = defaultLook(), s = (x ?? {}) as Partial<Record<keyof Look, unknown>>;
  const pick = <T extends string>(v: unknown, list: readonly T[], or: T): T => (list as readonly unknown[]).includes(v) ? v as T : or;
  return { time: pick(s.time, ['auto', ...TIMES], d.time), season: pick(s.season, ['auto', ...SEASONS], d.season),
    weather: pick(s.weather, ['sounds', ...WEATHERS], d.weather), motion: pick(s.motion, ['auto', ...MOTIONS], d.motion) };
}

/** The device clock. */
export function timeAt(d: Date): Time {
  const h = d.getHours();
  return h >= 5 && h < 10 ? 'morning' : h >= 10 && h < 18 ? 'day' : h >= 18 && h < 22 ? 'evening' : 'night';
}

const SOUTH = /^(Australia|Antarctica)\/|\/(Auckland|Sao_Paulo|Buenos_Aires|Santiago|Montevideo|Asuncion|La_Paz|Lima|Johannesburg|Harare|Maputo|Windhoek|Gaborone|Lusaka|Antananarivo)/;
/** The device calendar; the time zone tells the southern half of the world. */
export function seasonAt(d: Date, zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''): Season {
  const k = Math.floor(((d.getMonth() + 10) % 12) / 3);
  return SEASONS[SOUTH.test(zone) ? (k + 2) % 4 : k];
}

/** R08: what the sounds of a mix look like. */
export function fromSounds(on: readonly SourceId[]): Pick<Env, 'weather' | 'extras'> {
  const has = (id: SourceId) => on.includes(id);
  return { weather: has('rain') ? 'rain' : has('thunder') ? 'clouds' : 'clear',
    extras: { storm: has('thunder'), wind: has('wind'), birds: has('birds') || has('forest'), fireflies: has('crickets'), fire: has('fire') } };
}

export function envOf(look: Look, on: readonly SourceId[], now: Date, zone?: string): Env {
  const time = look.time === 'auto' ? timeAt(now) : look.time, season = look.season === 'auto' ? seasonAt(now, zone) : look.season;
  return look.weather === 'sounds' ? { time, season, ...fromSounds(on) } : { time, season, weather: look.weather, extras: {} };
}

export const motionOf = (look: Look, reduced: boolean): Motion => look.motion !== 'auto' ? look.motion : reduced ? 'still' : 'calm';
