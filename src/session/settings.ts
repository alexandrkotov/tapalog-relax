// Persisted P1 preferences. Restored on open; never starts sound by itself.
import type { FadeType } from '../audio/envelope.ts';
import type { OutputMode } from '../audio/engine.ts';
import type { MixLevels } from '../audio/protocol.ts';
import type { KeyValueStore } from '../platform/journal.ts';

export type ChannelId = 'forest' | 'rain' | 'ocean';
export const CHANNELS: readonly ChannelId[] = ['forest', 'rain', 'ocean'];

export interface Channel {
  /** 0…100, kept while the channel is off (R10). */
  level: number;
  on: boolean;
}

export interface Settings {
  channels: Record<ChannelId, Channel>;
  /** App master volume 0…100 (100 = P0 loudness). */
  master: number;
  selected: ChannelId;
  minutes: number;
  attack: number;
  fade: number | 'auto';
  fadeType: FadeType;
  outputMode: OutputMode;
}

export const SETTINGS_KEY = 'tr.settings.v1';
export const DURATIONS = [5, 15, 30, 60, 90] as const;

/** P1 reference start: forest 100 %, rain 50 %, surf off (approved in P0). */
export function defaults(): Settings {
  return {
    channels: {
      forest: { level: 100, on: true },
      rain: { level: 50, on: true },
      ocean: { level: 40, on: false },
    },
    master: 100,
    selected: 'rain',
    minutes: 60,
    attack: 10,
    fade: 'auto',
    fadeType: 'soft',
    outputMode: 'direct',
  };
}

const level = (x: unknown, fallback: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.round(Math.max(0, Math.min(100, x))) : fallback;

export function loadSettings(store: KeyValueStore): Settings {
  const d = defaults();
  try {
    const raw = store.getItem(SETTINGS_KEY);
    if (!raw) return d;
    const s = JSON.parse(raw) as Partial<Settings>;
    for (const id of CHANNELS) {
      const c = s.channels?.[id];
      if (c) d.channels[id] = { level: level(c.level, d.channels[id].level), on: typeof c.on === 'boolean' ? c.on : d.channels[id].on };
    }
    d.master = level(s.master, d.master);
    if (s.selected && CHANNELS.includes(s.selected)) d.selected = s.selected;
    if (typeof s.minutes === 'number' && s.minutes > 0 && s.minutes <= 600) d.minutes = s.minutes;
    if (typeof s.attack === 'number' && s.attack >= 0 && s.attack <= 60) d.attack = s.attack;
    if (s.fade === 'auto' || (typeof s.fade === 'number' && s.fade >= 0)) d.fade = s.fade;
    if (s.fadeType === 'uniform' || s.fadeType === 'fast' || s.fadeType === 'soft') d.fadeType = s.fadeType;
    if (s.outputMode === 'direct' || s.outputMode === 'stream') d.outputMode = s.outputMode;
  } catch { /* fall back to defaults */ }
  return d;
}

export function saveSettings(store: KeyValueStore, s: Settings): void {
  try { store.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

/** Levels sent to the engine. Off channels contribute zero. */
export function effectiveMix(s: Settings): MixLevels {
  const v = (id: ChannelId) => (s.channels[id].on ? s.channels[id].level / 100 : 0);
  return { forest: v('forest'), rain: v('rain'), ocean: v('ocean') };
}

export function anyAudible(s: Settings): boolean {
  return CHANNELS.some(id => s.channels[id].on && s.channels[id].level > 0);
}
