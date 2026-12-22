// A recipe is what a composition sounds like (03-Architecture §05): scene,
// layers with levels and mute, and the sleep timer. Recipes are plain JSON,
// validated on every load so a damaged record never reaches the engine.

import { cleanEvery, EPISODIC, EVERY_AUTO, gapOf, isEpisodic, type Every, type Gaps } from '../audio/episodes.ts';
import { FADE_TYPES, type FadeType } from '../audio/envelope.ts';
import { cleanPlace, defaultPlace, type Place, type Places } from '../audio/space.ts';
import { isDynamics, type Dynamics } from '../audio/sleep.ts';
import { silentMix, type MixLevels } from '../audio/protocol.ts';
import { isOwn, isSoundId, OWN_LAYERS, type OwnId, type SoundId } from '../audio/sources.ts';

export const SCENE_IDS = ['lake', 'ocean', 'stream', 'fireplace', 'cabin', 'meadow'] as const;
export type SceneId = (typeof SCENE_IDS)[number];
export const isSceneId = (x: unknown): x is SceneId => typeof x === 'string' && (SCENE_IDS as readonly string[]).includes(x);

export interface Layer {
  source: SoundId;
  /** 0…100, kept while the layer is muted (R10). */
  level: number;
  on: boolean;
  /** How often an episodic sound comes (R45); absent = automatic. */
  every?: Every;
  /** Where it is on the map and how it moves (R43, R44); absent = its own way. */
  place?: Place;
}

export interface TimerConfig {
  minutes: number;
  /** Fade-in seconds. */
  attack: number;
  /** Fade-out seconds, or automatic (half the session, at most 30 min). */
  fade: number | 'auto';
  fadeType: FadeType;
  /** «Nature falls asleep» (R47), on by default. */
  nature: boolean;
}

export interface Recipe {
  scene: SceneId;
  layers: Layer[];
  timer: TimerConfig;
  /** How lively the sounds are (R42). */
  dynamics: Dynamics;
}

/** «All night» (R54): 8 hours; the automatic fade takes the last 30 minutes. */
export const ALL_NIGHT = 480;
export const DURATIONS = [5, 15, 30, 60, 90, ALL_NIGHT] as const;
export const ATTACKS = [5, 10, 15, 30] as const;

export function defaultTimer(): TimerConfig {
  return { minutes: 60, attack: 10, fade: 'auto', fadeType: 'soft', nature: true };
}

const level = (x: unknown, fallback: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.round(Math.max(0, Math.min(100, x))) : fallback;

export function cleanTimer(x: unknown): TimerConfig {
  const d = defaultTimer();
  const t = (x ?? {}) as Partial<TimerConfig>;
  if (typeof t.minutes === 'number' && t.minutes >= 1 && t.minutes <= 600) d.minutes = Math.round(t.minutes);
  if (typeof t.attack === 'number' && t.attack >= 0 && t.attack <= 60) d.attack = t.attack;
  if (t.fade === 'auto' || (typeof t.fade === 'number' && t.fade >= 0 && t.fade < d.minutes * 60)) d.fade = t.fade;
  // 03-Architecture §07: an old recipe without a fade type gets the soft one.
  if (FADE_TYPES.includes(t.fadeType as FadeType)) d.fadeType = t.fadeType as FadeType;
  if (typeof t.nature === 'boolean') d.nature = t.nature;
  return d;
}

export const ownLayers = (r: Recipe): OwnId[] => r.layers.map(l => l.source).filter(isOwn);
/** For a link, a QR code or a file for someone else: recordings are personal. */
export const withoutOwn = (r: Recipe): Recipe => ({ ...cloneRecipe(r), layers: cloneRecipe(r).layers.filter(l => !isOwn(l.source)) });

/** Validate a stored recipe. Unknown sources are dropped, duplicates merged. */
export function cleanRecipe(x: unknown, fallbackScene: SceneId = 'lake'): Recipe {
  const r = (x ?? {}) as Partial<Recipe>;
  const layers: Layer[] = [];
  for (const raw of Array.isArray(r.layers) ? r.layers : []) {
    const l = raw as Partial<Layer>;
    if (!isSoundId(l.source) || layers.some(k => k.source === l.source)) continue;
    if (isOwn(l.source) && layers.filter(k => isOwn(k.source)).length >= OWN_LAYERS) continue;
    const every = isEpisodic(l.source) ? cleanEvery(l.every) : undefined;
    const place = cleanPlace(l.source, l.place);
    layers.push({ source: l.source, level: level(l.level, 50), on: typeof l.on === 'boolean' ? l.on : true, ...(every === undefined ? {} : { every }), ...(place ? { place } : {}) });
  }
  return { scene: isSceneId(r.scene) ? r.scene : fallbackScene, layers, timer: cleanTimer(r.timer), dynamics: isDynamics(r.dynamics) ? r.dynamics : 'natural' };
}

export function cloneRecipe(r: Recipe): Recipe {
  return { scene: r.scene, layers: r.layers.map(l => ({ ...l })), timer: { ...r.timer }, dynamics: r.dynamics };
}

export function sameRecipe(a: Recipe, b: Recipe): boolean {
  // Cleaned first: the order in which optional fields were set must not count.
  return JSON.stringify(cleanRecipe(a)) === JSON.stringify(cleanRecipe(b));
}

/** Levels for the engine: muted or absent layers are zero. */
export function mixOf(r: Recipe): MixLevels {
  const mix = silentMix();
  for (const l of r.layers) if (l.on) mix[l.source] = l.level / 100;
  return mix;
}

/** Pauses for the engine: of each episodic layer, or automatic. */
export function gapsOf(r: Recipe): Gaps {
  const gaps: Gaps = { ...EVERY_AUTO };
  for (const id of EPISODIC) gaps[id] = gapOf(id, r.layers.find(l => l.source === id)?.every);
  return gaps;
}

/** Places for the engine and the map: of every sound in the composition. */
export function placesOf(r: Recipe): Places {
  const places: Places = {};
  for (const l of r.layers) places[l.source] = l.place ?? defaultPlace(l.source);
  return places;
}

export function audible(r: Recipe): boolean {
  return r.layers.some(l => l.on && l.level > 0);
}
