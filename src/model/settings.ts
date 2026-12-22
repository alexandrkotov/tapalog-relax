// App-wide settings (03-Architecture §05: language and screen settings live
// here, not in compositions). Stored next to the collection.

import type { OutputMode } from '../audio/engine.ts';
import { isSourceId, type SourceId } from '../audio/sources.ts';
import { cleanPreferences, type Preferences } from './composer.ts';
import { cleanLook, defaultLook, type Look } from './surroundings.ts';

// R02 as changed by Saša on 16.12.2026: four languages (spec v0.2 had three).
export const LANGS = ['en', 'es', 'uk', 'ru'] as const;
export type Lang = (typeof LANGS)[number];
export const isLang = (x: unknown): x is Lang => typeof x === 'string' && (LANGS as readonly string[]).includes(x);

export interface AppSettings {
  /** 'auto' follows the device (R02). */
  language: Lang | 'auto';
  /** App master volume 0…100 (100 = P0 loudness). */
  master: number;
  /** Volume balancing (R34), on by default. */
  balance: boolean;
  /** One-tap favourite (R04). */
  favourite: string | null;
  /** Last working composition, restored without sound (R04, R25). */
  current: string | null;
  /** True once the first scene was chosen (R01). */
  started: boolean;
  outputMode: OutputMode;
  selected: SourceId | null;
  /** Favourite and excluded sounds for «Create an atmosphere» (R41). */
  sounds: Preferences;
  /** Time, season, weather and movement of the scenes (R06–R08). */
  look: Look;
  night: NightSettings;
  /** R22: return after a call by itself, 5 s fade-in. */
  resumeAfterCall: boolean;
  /** R33: off by default, only where the platform vibrates, never at night. */
  haptics: boolean;
}

/** R29: what the screen does at night. */
export type NightMode = 'autolock' | 'clock' | 'scene';
/** R30: after the timer ends with the clock shown. */
export type NightAfter = 'auto' | 'lock' | 'keep';
export const NIGHT_MODES: readonly NightMode[] = ['autolock', 'clock', 'scene'];
export const NIGHT_AFTER: readonly NightAfter[] = ['auto', 'lock', 'keep'];
/** R31: dark red, amber, muted green, warm white. */
export const CLOCK_COLORS = ['#ff2e21', '#ffc764', '#73ef9b', '#fff0cf'] as const;
export const GESTURES = ['double', 'vertical', 'horizontal', 'hold'] as const;
export type Gesture = (typeof GESTURES)[number];

/** R31, 03-Architecture §07: index 0…19 → 0…10 % by 1, then 20…100 % by 10. */
export const CLOCK_STEPS = 20;
export function clockPercent(index: number): number {
  const j = Math.round(Math.max(0, Math.min(CLOCK_STEPS - 1, index)));
  return j <= 10 ? j : (j - 9) * 10;
}

export interface NightSettings {
  mode: NightMode;
  color: number;
  /** Brightness index 0…19 (R31: start at 3 %). */
  level: number;
  /** Scene background brightness 0…100 %, independent of the digits. */
  bg: number;
  after: NightAfter;
  gestures: Record<Gesture, boolean>;
  /** The gesture guide was shown once (R50). */
  guideSeen: boolean;
}

export const SETTINGS_META = 'settings';

export function defaultNight(): NightSettings {
  return { mode: 'autolock', color: 0, level: 3, bg: 9, after: 'auto', gestures: { double: true, vertical: true, horizontal: true, hold: true }, guideSeen: false };
}

/** R04 proposal: master 40 % for a new user. */
export function defaultSettings(): AppSettings {
  return { language: 'auto', master: 40, balance: true, favourite: null, current: null, started: false, outputMode: 'direct', selected: null, sounds: { favourite: [], excluded: [] }, look: defaultLook(),
    night: defaultNight(), resumeAfterCall: true, haptics: false };
}

export function cleanSettings(x: unknown): AppSettings {
  const d = defaultSettings();
  const s = (x ?? {}) as Partial<AppSettings>;
  if (s.language === 'auto' || isLang(s.language)) d.language = s.language;
  if (typeof s.master === 'number' && Number.isFinite(s.master)) d.master = Math.round(Math.max(0, Math.min(100, s.master)));
  if (typeof s.balance === 'boolean') d.balance = s.balance;
  if (typeof s.favourite === 'string') d.favourite = s.favourite;
  if (typeof s.current === 'string') d.current = s.current;
  if (typeof s.started === 'boolean') d.started = s.started;
  if (s.outputMode === 'direct' || s.outputMode === 'stream') d.outputMode = s.outputMode;
  if (isSourceId(s.selected)) d.selected = s.selected;
  d.sounds = cleanPreferences(s.sounds);
  d.look = cleanLook(s.look);
  if (typeof s.resumeAfterCall === 'boolean') d.resumeAfterCall = s.resumeAfterCall;
  if (typeof s.haptics === 'boolean') d.haptics = s.haptics;
  const n = (s.night ?? {}) as Partial<NightSettings>;
  if (NIGHT_MODES.includes(n.mode as NightMode)) d.night.mode = n.mode!;
  if (NIGHT_AFTER.includes(n.after as NightAfter)) d.night.after = n.after!;
  const int = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) ? Math.round(Math.max(lo, Math.min(hi, x))) : null;
  d.night.color = int(n.color, 0, CLOCK_COLORS.length - 1) ?? d.night.color;
  d.night.level = int(n.level, 0, CLOCK_STEPS - 1) ?? d.night.level;
  d.night.bg = int(n.bg, 0, 100) ?? d.night.bg;
  for (const g of GESTURES) if (typeof n.gestures?.[g] === 'boolean') d.night.gestures[g] = n.gestures[g];
  if (typeof n.guideSeen === 'boolean') d.night.guideSeen = n.guideSeen;
  return d;
}

/** First match of the device languages by primary code, else English (R02). */
export function detectLang(languages: readonly string[]): Lang {
  for (const tag of languages) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (isLang(code)) return code;
  }
  return 'en';
}
