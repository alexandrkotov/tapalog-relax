// App-wide settings (03-Architecture §05: language and screen settings live
// here, not in compositions). Stored next to the collection.

import type { OutputMode } from '../audio/engine.ts';
import { isSourceId, type SourceId } from '../audio/sources.ts';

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
}

export const SETTINGS_META = 'settings';

/** R04 proposal: master 40 % for a new user. */
export function defaultSettings(): AppSettings {
  return { language: 'auto', master: 40, balance: true, favourite: null, current: null, started: false, outputMode: 'direct', selected: null };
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
