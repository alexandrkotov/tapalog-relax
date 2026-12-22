// The catalog (R13, R57): ready-made compositions of the sounds that are in
// the app already, on three shelves. Nothing is downloaded. Names and
// descriptions: i18n, «catalog.<id>».

import type { SourceId } from '../audio/sources.ts';
import type { Dynamics } from '../audio/sleep.ts';
import type { Collection } from './collection.ts';
import { cloneRecipe, sameRecipe, type Layer, type Recipe, type SceneId, type TimerConfig } from './recipe.ts';
import type { Time } from './surroundings.ts';

export const SHELVES = ['night', 'child', 'work'] as const;
export type Shelf = (typeof SHELVES)[number];

/** What a shelf gives to its compositions, and the light of its pictures. */
const SHELF: Record<Shelf, { timer: TimerConfig; dynamics: Dynamics; light: Time }> = {
  night: { timer: { minutes: 480, attack: 15, fade: 'auto', fadeType: 'soft', nature: true }, dynamics: 'natural', light: 'night' },
  child: { timer: { minutes: 30, attack: 10, fade: 'auto', fadeType: 'soft', nature: true }, dynamics: 'static', light: 'evening' },
  // At work the sound must not get weaker halfway through.
  work: { timer: { minutes: 90, attack: 5, fade: 60, fadeType: 'soft', nature: false }, dynamics: 'static', light: 'day' },
};
export const shelfLight = (s: Shelf): Time => SHELF[s].light;

type Sound = [SourceId, number, Pick<Layer, 'every'>?];
const item = <I extends string>(shelf: Shelf, id: I, scene: SceneId, ...sounds: Sound[]) => ({
  id, shelf,
  recipe: {
    scene, dynamics: SHELF[shelf].dynamics, timer: SHELF[shelf].timer,
    layers: sounds.map(([source, level, more]): Layer => ({ source, level, on: true, ...more })),
  } as Recipe,
});

// Levels: measured to be about as loud as the built-in scenes.
export const CATALOG = [
  item('night', 'rain', 'cabin', ['rain', 50], ['brown', 30]),
  item('night', 'shore', 'ocean', ['ocean', 55], ['brown', 25]),
  item('night', 'meadow', 'meadow', ['crickets', 40], ['wind', 20], ['owl', 35, { every: 0 }]),
  item('night', 'embers', 'fireplace', ['fire', 60], ['brown', 30]),
  item('night', 'stream', 'stream', ['stream', 50], ['green', 15]),
  item('night', 'hush', 'lake', ['brown', 45], ['wind', 15]),

  item('child', 'owl', 'meadow', ['crickets', 45], ['wind', 20], ['owl', 30, { every: 1 }]),
  item('child', 'brook', 'stream', ['stream', 50], ['pink', 20]),
  item('child', 'waves', 'ocean', ['ocean', 50]),
  item('child', 'fan', 'cabin', ['fan', 50]),
  item('child', 'tale', 'fireplace', ['fire', 55], ['rain', 25]),
  item('child', 'white', 'lake', ['white', 35]),

  item('work', 'study', 'cabin', ['rain', 45], ['fan', 25]),
  item('work', 'reading', 'lake', ['forest', 70], ['stream', 30]),
  item('work', 'river', 'stream', ['stream', 60], ['green', 25]),
  item('work', 'far', 'ocean', ['ocean', 40], ['pink', 20]),
  item('work', 'morning', 'meadow', ['birds', 40], ['wind', 40], ['green', 25]),
  item('work', 'book', 'fireplace', ['fire', 65], ['brown', 25]),
];
export type CatalogItem = (typeof CATALOG)[number];
export type CatalogId = CatalogItem['id'];

/** To listen to for half a minute: rare voices do not keep one waiting. */
export function sample(r: Recipe): Recipe {
  const next = cloneRecipe(r);
  for (const l of next.layers) if (l.source === 'owl' || l.source === 'birds') l.every = [5, 10];
  return next;
}

/** Which composition was made from which item. */
export const CATALOG_META = 'catalog';

/** The composition made from the item: changed and renamed as it may be, or the same one from a backup. */
export function madeFrom(col: Collection, it: CatalogItem, name: string): string | null {
  const id = (col.meta[CATALOG_META] as Record<string, unknown> | undefined)?.[it.id];
  if (typeof id === 'string' && col.has(id)) return id;
  return col.list().find(c => !c.builtin && c.name === name && sameRecipe(c.recipe, it.recipe))?.id ?? null;
}

export function addFrom(col: Collection, it: CatalogItem, name: string): string {
  const { id } = col.create(name, it.recipe);
  col.putMeta(CATALOG_META, { ...(col.meta[CATALOG_META] as object | undefined), [it.id]: id });
  return id;
}
