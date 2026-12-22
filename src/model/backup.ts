// Backup file .trelax (R16, T05): the user's compositions, changed scenes,
// unsaved changes and settings in one JSON file. Reading never touches the
// collection: the file is checked, compared with what is here, shown to the
// user, and only then written in one transaction (Collection.restore).

import { isSourceId } from '../audio/sources.ts';
import { builtinId, type Collection, type Restored } from './collection.ts';
import { cleanRecipe, cloneRecipe, isSceneId, sameRecipe, type Recipe, type SceneId } from './recipe.ts';
import { sceneRecipe } from './scenes.ts';
import { cleanSettings, type AppSettings } from './settings.ts';

export const BACKUP_APP = 'tapalog-relax';
/** Raised only when an older app could not read the file rightly. */
export const BACKUP_VERSION = 1;
export const BACKUP_MAX_BYTES = 8 * 1024 * 1024;
const MAX_ITEMS = 5000;

/** Settings that make sense on another phone; the rest belongs to this one. */
const CARRIED = ['language', 'master', 'balance', 'favourite', 'sounds', 'look', 'night', 'resumeAfterCall', 'haptics'] as const;
type Carried = Partial<Pick<AppSettings, (typeof CARRIED)[number]>>;

export interface BackupItem {
  id: string;
  /** The user's name; a scene has none. */
  name?: string;
  builtin?: SceneId;
  recipe: Recipe;
  /** Unsaved changes (R35). */
  draft?: Recipe;
  created: number;
  updated: number;
}

export interface Backup {
  app: typeof BACKUP_APP;
  version: number;
  created: number;
  build: string;
  compositions: BackupItem[];
  settings: Carried;
}

const untouched = (scene: SceneId, recipe: Recipe, draft?: Recipe) => !draft && sameRecipe(recipe, sceneRecipe(scene));

export function makeBackup(col: Collection, settings: AppSettings, build: string, now = Date.now()): Backup {
  const compositions: BackupItem[] = [];
  for (const c of col.list()) {
    const draft = col.dirty(c.id) ? cloneRecipe(col.working(c.id)) : undefined;
    if (c.builtin && untouched(c.builtin, c.recipe, draft)) continue;
    compositions.push({ id: c.id, ...(c.builtin ? { builtin: c.builtin } : { name: c.name ?? '…' }), recipe: cloneRecipe(c.recipe), ...(draft ? { draft } : {}), created: c.created, updated: c.updated });
  }
  const carried = JSON.parse(JSON.stringify(Object.fromEntries(CARRIED.map(k => [k, settings[k]])))) as Carried;
  return { app: BACKUP_APP, version: BACKUP_VERSION, created: now, build, compositions, settings: carried };
}

export type BackupProblem = 'damaged' | 'foreign' | 'newer';
export type ReadBackup =
  | { ok: false; why: BackupProblem }
  /** skipped: records that cannot be read; unknown: sounds this version does not have. */
  | { ok: true; backup: Backup; skipped: number; unknown: number };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const time = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const strangers = (r: unknown) => (isObject(r) && Array.isArray(r.layers) ? r.layers.filter(l => !isObject(l) || !isSourceId(l.source)).length : 0);
const isRecipe = (r: unknown) => isObject(r) && isSceneId(r.scene) && Array.isArray(r.layers);

export function readBackup(text: string): ReadBackup {
  if (text.length > BACKUP_MAX_BYTES) return { ok: false, why: 'foreign' };
  let x: unknown;
  try { x = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { ok: false, why: text.includes('"' + BACKUP_APP + '"') ? 'damaged' : 'foreign' }; }
  if (!isObject(x) || x.app !== BACKUP_APP) return { ok: false, why: 'foreign' };
  if (typeof x.version !== 'number' || !(x.version >= 1)) return { ok: false, why: 'damaged' };
  if (x.version > BACKUP_VERSION) return { ok: false, why: 'newer' };
  if (!Array.isArray(x.compositions) || x.compositions.length > MAX_ITEMS) return { ok: false, why: 'damaged' };

  const compositions: BackupItem[] = [], ids = new Set<string>();
  let skipped = 0, unknown = 0;
  for (const raw of x.compositions as unknown[]) {
    if (!isObject(raw) || typeof raw.id !== 'string' || ids.has(raw.id) || !isRecipe(raw.recipe)) { skipped++; continue; }
    const builtin = isSceneId(raw.builtin) && raw.id === builtinId(raw.builtin) ? raw.builtin : undefined;
    // An id that looks like a scene's but is none would take its place.
    if (!builtin && !/^[\w-]{1,64}$/.test(raw.id)) { skipped++; continue; }
    ids.add(raw.id);
    const draft = isRecipe(raw.draft) ? cleanRecipe(raw.draft) : undefined, recipe = cleanRecipe(raw.recipe);
    unknown += Math.max(strangers(raw.recipe), strangers(raw.draft));
    compositions.push({ id: raw.id, ...(builtin ? { builtin } : { name: (typeof raw.name === 'string' && raw.name.trim().slice(0, 80)) || '…' }), recipe, ...(draft && !sameRecipe(draft, recipe) ? { draft } : {}), created: time(raw.created), updated: time(raw.updated) });
  }
  // Only what the file really has, each value checked.
  const settings: Carried = {};
  if (isObject(x.settings)) {
    const clean = cleanSettings(x.settings);
    for (const k of CARRIED) if (x.settings[k] !== undefined) Object.assign(settings, { [k]: clean[k] });
  }
  return { ok: true, skipped, unknown, backup: { app: BACKUP_APP, version: x.version, created: time(x.created), build: typeof x.build === 'string' ? x.build.slice(0, 80) : '', compositions, settings } };
}

/** new: comes as it is; copy: here it is different, a copy is added; same: already here. */
export type PlanKind = 'new' | 'copy' | 'same';
export interface PlanItem {
  kind: PlanKind;
  item: BackupItem;
  /** Shown to the user; the name it gets when added. */
  name: string;
  /** Where it goes, or where it already is. */
  id: string;
}

export interface Naming {
  scene(id: SceneId): string;
  copy(name: string): string;
}

/** Compares the file with the collection. Changes nothing (R16). */
export function planRestore(backup: Backup, col: Collection, naming: Naming, makeId: () => string): PlanItem[] {
  const here = col.list();
  const sameAs = (item: BackupItem, id: string) => {
    if (!sameRecipe(item.recipe, col.original(id))) return false;
    return item.draft ? col.dirty(id) && sameRecipe(item.draft, col.working(id)) : !col.dirty(id);
  };
  const taken = new Set(here.map(c => c.name).filter(n => n !== undefined));
  const plan: PlanItem[] = [];
  for (const item of backup.compositions) {
    const { builtin } = item;
    if (builtin && untouched(builtin, item.recipe, item.draft)) continue;
    const name = builtin ? naming.scene(builtin) : item.name!;
    const copyName = naming.copy(name.slice(0, 60)), mine = col.get(item.id);
    // Restored before, perhaps as a copy: the second time adds nothing.
    const twin = (mine && (builtin || mine.name === name) && sameAs(item, item.id) ? mine : undefined)
      ?? here.find(c => !c.builtin && (c.name?.startsWith(copyName) || (!builtin && c.name === name)) && sameAs(item, c.id));
    if (twin) { plan.push({ kind: 'same', item, name, id: twin.id }); continue; }
    const free = builtin ? untouched(builtin, col.original(item.id), col.dirty(item.id) ? col.working(item.id) : undefined) : !mine && !taken.has(name);
    let as = copyName;
    for (let n = 2; taken.has(as); n++) as = copyName + ' ' + n;
    if (!free) taken.add(as);
    else if (!builtin) taken.add(name);
    plan.push(free ? { kind: 'new', item, name, id: item.id } : { kind: 'copy', item, name: as, id: makeId() });
  }
  return plan;
}

/** What Collection.restore writes for the chosen items. */
export function chosen(plan: readonly PlanItem[], now = Date.now()): Restored[] {
  return plan.filter(p => p.kind !== 'same').map(p => {
    const { item } = p, builtin = p.kind === 'new' ? item.builtin : undefined;
    return { composition: { id: p.id, revision: 1, ...(builtin ? { builtin } : { name: p.name }), recipe: cloneRecipe(item.recipe), created: item.created || now, updated: item.updated || now }, draft: item.draft && cloneRecipe(item.draft) };
  });
}

/** Settings of the file over the ones here; the favourite follows its composition. */
export function mergeSettings(mine: AppSettings, backup: Backup, plan: readonly PlanItem[], exists: (id: string) => boolean): AppSettings {
  const { favourite, ...rest } = backup.settings;
  const to = favourite ? plan.find(p => p.item.id === favourite)?.id ?? favourite : null;
  const next = cleanSettings({ ...mine, ...rest, favourite: to && exists(to) ? to : mine.favourite });
  // The guide was seen on this phone or was not.
  next.night.guideSeen = mine.night.guideSeen;
  return next;
}
