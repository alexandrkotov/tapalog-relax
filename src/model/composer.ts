// «Create an atmosphere» (R39, R41): a calm mix made up for falling asleep.
// Pure: the same random sequence gives the same recipe (T14).
import { isEpisodic } from '../audio/episodes.ts';
import { defaultPlace } from '../audio/space.ts';
import { isSourceId, type SoundId, type SourceId } from '../audio/sources.ts';
import { cleanRecipe, defaultTimer, type Layer, type Recipe, type SceneId } from './recipe.ts';

export const KINDS = ['calm', 'cozy', 'alive', 'any'] as const;
export type Kind = (typeof KINDS)[number];
/** favourite: more likely; excluded: never made up, may still be added by hand. */
export interface Preferences { favourite: SourceId[]; excluded: SourceId[] }
export const isKind = (x: unknown): x is Kind => (KINDS as readonly unknown[]).includes(x);

/** Unknown and repeated sounds are dropped; the exclusion wins (R41). */
export function cleanPreferences(x: unknown): Preferences {
  const p = (x ?? {}) as Partial<Preferences>;
  const list = (l: unknown) => [...new Set((Array.isArray(l) ? l : []).filter(isSourceId))];
  const excluded = list(p.excluded);
  return { favourite: list(p.favourite).filter(id => !excluded.includes(id)), excluded };
}
export type Taste = 'favourite' | 'excluded' | null;
export const tasteOf = (p: Preferences, id: SoundId): Taste => (p.excluded as readonly SoundId[]).includes(id) ? 'excluded' : (p.favourite as readonly SoundId[]).includes(id) ? 'favourite' : null;
export function setTaste(p: Preferences, id: SourceId, taste: Taste): Preferences {
  const without = { favourite: p.favourite.filter(x => x !== id), excluded: p.excluded.filter(x => x !== id) };
  if (taste) without[taste].push(id);
  return without;
}

type Weighted = Partial<Record<SourceId, number>>;

const NOISES: SourceId[] = ['white', 'pink', 'brown', 'green'];
/** What does not go together: day with night, two waters, a room with the open air. */
const APART: [SourceId, SourceId[]][] = [
  ['birds', ['owl', 'crickets', 'thunder', 'fire']],
  ['forest', ['owl', 'crickets', 'fire', 'thunder']],
  ['ocean', ['stream', 'fire', 'forest', 'crickets', 'owl']],
  ['stream', ['fire']],
  ['crickets', ['rain', 'thunder']],
  ['fan', ['forest', 'ocean', 'stream', 'birds', 'owl', 'crickets', 'thunder', 'wind']],
  ...NOISES.map((n, k): [SourceId, SourceId[]] => [n, [...NOISES.slice(k + 1), 'fan']]),
];
const goes = (a: SourceId, b: SourceId) => a !== b && !APART.some(([x, l]) => (x === a && l.includes(b)) || (x === b && l.includes(a)));

/** Levels: as the sound that leads, and as a quiet companion. */
const LEVELS: Record<SourceId, [number, number, number, number]> = {
  forest: [70, 100, 40, 60], rain: [40, 60, 25, 40], ocean: [45, 70, 20, 35], stream: [45, 65, 25, 40], wind: [25, 40, 15, 25],
  fire: [50, 70, 30, 45], crickets: [35, 50, 20, 35], birds: [35, 50, 30, 45], owl: [35, 50, 30, 45], thunder: [35, 50, 30, 45],
  fan: [35, 50, 20, 30], white: [15, 25, 8, 15], pink: [25, 40, 12, 22], brown: [35, 55, 20, 35], green: [25, 40, 12, 25],
};
const PLAN: Record<Exclude<Kind, 'any'>, { lead: Weighted; must?: SourceId[]; more: Weighted; also?: Weighted; chance: [number, number] }> = {
  calm: { lead: { rain: 3, ocean: 3, stream: 2, brown: 2, pink: 1.5, green: 1.5, fan: 1.5, white: 0.5 }, more: { brown: 2, pink: 1, green: 1, wind: 2, rain: 1.5 }, chance: [0.65, 0] },
  cozy: { lead: { fire: 1 }, must: ['fire', 'rain'], more: { wind: 2, thunder: 1.5, brown: 1.5, owl: 1.5, crickets: 1 }, chance: [0.7, 0.25] },
  alive: { lead: { stream: 3, forest: 2, ocean: 2, rain: 1.5, wind: 1.5 }, more: { birds: 3, owl: 2.5, crickets: 2, thunder: 1.5 }, also: { wind: 2.5 }, chance: [1, 0.5] },
};

function pick(from: Weighted, r: () => number, prefs: Preferences, chosen: SourceId[]): SourceId | null {
  const list = (Object.entries(from) as [SourceId, number][])
    .filter(([id]) => !prefs.excluded.includes(id) && chosen.every(c => goes(c, id)))
    .map(([id, w]): [SourceId, number] => [id, prefs.favourite.includes(id) ? w * 4 : w]);
  let x = r() * list.reduce((a, [, w]) => a + w, 0);
  for (const [id, w] of list) if ((x -= w) < 0) return id;
  return list.at(-1)?.[0] ?? null;
}

function sceneOf(has: (id: SourceId) => boolean): SceneId {
  if (has('fire')) return has('rain') ? 'cabin' : 'fireplace';
  if (has('ocean')) return 'ocean';
  if (has('stream')) return 'stream';
  if (has('crickets') || has('owl')) return 'meadow';
  return has('rain') || has('fan') ? 'cabin' : 'lake';
}

function once(kind: Kind, prefs: Preferences, r: () => number): Recipe | null {
  const as = kind === 'any' ? (['calm', 'cozy', 'alive'] as const)[Math.floor(r() * 3)] : kind;
  const plan = PLAN[as], ids: SourceId[] = [];
  for (const id of plan.must ?? []) if (!prefs.excluded.includes(id)) ids.push(id);
  if (!ids.length && !plan.must) { const lead = pick(plan.lead, r, prefs, ids); if (lead) ids.push(lead); }
  // Nothing steady is left to fall asleep to.
  if (!ids.length) return null;
  // «Any» also borrows from the other kinds.
  const more = kind === 'any' ? { ...PLAN.calm.more, ...PLAN.cozy.more, ...PLAN.alive.more } : plan.more;
  for (const [k, chance] of plan.chance.entries()) if (r() < chance) { const id = pick(k ? { ...more, ...plan.also } : more, r, prefs, ids); if (id) ids.push(id); }
  const layers: Layer[] = ids.map((source, k) => {
    const leads = k === 0 || (k === 1 && as === 'cozy' && source === 'rain'), [a, b, c, d] = LEVELS[source];
    const level = Math.round((leads ? a + (b - a) * r() : c + (d - c) * r()) / 5) * 5;
    // A bird or an owl now from the left, now from the right.
    const own = defaultPlace(source), mirror = isEpisodic(source) && r() < 0.5;
    return { source, level, on: true, ...(mirror ? { place: { ...own, at: [-own.at![0], own.at![1]] as const } } : {}) };
  });
  return { scene: sceneOf(id => ids.includes(id)), layers, timer: defaultTimer(), dynamics: as === 'calm' ? 'static' : 'natural' };
}

const setOf = (r: Recipe) => r.layers.map(l => l.source).sort().join();
/** A new mix, other than the last ones where there is a choice; null when the exclusions leave nothing. */
export function compose(kind: Kind, prefs: Preferences, r: () => number, last: Recipe[] = []): Recipe | null {
  let found: Recipe | null = null;
  for (let k = 0; k < 24; k++) {
    const x = once(kind, prefs, r);
    if (!x) continue;
    found = x;
    if (!last.slice(-(k < 12 ? 4 : 1)).some(l => setOf(l) === setOf(x))) return x;
  }
  return found;
}
/** Sounds whose exclusion matters for a kind. */
export const usedBy = (kind: Kind): SourceId[] => {
  const kinds = kind === 'any' ? (['calm', 'cozy', 'alive'] as const) : [kind];
  return [...new Set(kinds.flatMap(k => [...(PLAN[k].must ?? []), ...Object.keys(PLAN[k].must ? {} : PLAN[k].lead)]))] as SourceId[];
};

/** R40: how many made-up mixes are kept between launches. */
export const MADE_LIMIT = 20;
/** saved: the composition made from it, if any. */
export interface Made { kind: Kind; recipe: Recipe; saved?: string }

/** The last mixes, the one on the screen and the chosen kind. */
export class MadeHistory {
  kind: Kind = 'calm';
  list: Made[] = [];
  at = -1;

  constructor(stored?: unknown) {
    const s = (stored ?? {}) as { kind?: unknown; list?: unknown; at?: unknown };
    if (isKind(s.kind)) this.kind = s.kind;
    for (const raw of Array.isArray(s.list) ? s.list as Partial<Made>[] : []) {
      const recipe = cleanRecipe(raw?.recipe);
      if (!raw || !isKind(raw.kind) || !recipe.layers.length) continue;
      this.list.push({ kind: raw.kind, recipe, ...(typeof raw.saved === 'string' ? { saved: raw.saved } : {}) });
    }
    this.list = this.list.slice(-MADE_LIMIT);
    this.at = Math.min(this.list.length - 1, typeof s.at === 'number' && Number.isInteger(s.at) && s.at >= 0 ? s.at : this.list.length - 1);
  }

  get now(): Made | undefined { return this.list[this.at]; }
  can(step: number): boolean { return !!this.list[this.at + step]; }

  add(made: Made): void {
    this.list.push(made);
    // The 21st puts out the oldest; a saved copy lives in the collection.
    this.list = this.list.slice(-MADE_LIMIT);
    this.at = this.list.length - 1;
  }

  /** Back or forward; the kind follows the mix. */
  step(by: number): boolean {
    if (!this.can(by)) return false;
    this.at += by;
    this.kind = this.now!.kind;
    return true;
  }
}
