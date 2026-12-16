// T13 (R35–R38) drafts, comparison source, undo; R03 scenes; R15 collection;
// R02 language choice; data validation.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { builtinId, Collection, UNDO_LIMIT } from '../src/model/collection.ts';
import { audible, cleanRecipe, mixOf, SCENE_IDS, type Recipe } from '../src/model/recipe.ts';
import { MemoryRepository } from '../src/model/repository.ts';
import { cleanSettings, defaultSettings, detectLang } from '../src/model/settings.ts';
import { quickExample, SCENES, sceneRecipe } from '../src/model/scenes.ts';

let repo: MemoryRepository, errors: unknown[];
let ids = 0;
const open = () => Collection.open(repo, e => errors.push(e), () => 1000, () => 'u' + ++ids);
const lake = builtinId('lake');

beforeEach(() => { repo = new MemoryRepository(); errors = []; ids = 0; vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

const setRain = (r: Recipe, level: number) => {
  const l = r.layers.find(x => x.source === 'rain');
  if (l) l.level = level; else r.layers.push({ source: 'rain', level, on: true });
};

describe('R03 · six scenes', () => {
  test('six scenes, each with a starting mix that is audible', async () => {
    expect(SCENES.map(s => s.id)).toEqual([...SCENE_IDS]);
    const c = await open();
    expect(c.list().slice(0, 6).map(x => x.builtin)).toEqual([...SCENE_IDS]);
    for (const s of SCENE_IDS) expect(audible(c.working(builtinId(s)))).toBe(true);
    await c.flush();
    expect(repo.compositions.size).toBe(6);
  });
  test('R01 example: the lake has no rain until it is added', () => {
    expect(mixOf(sceneRecipe('lake')).rain).toBe(0);
  });
  test('R04 quick example is rain', () => {
    expect(quickExample().layers.map(l => l.source)).toEqual(['rain']);
  });
});

describe('T13 · drafts apart from the original (R35, R36)', () => {
  test('an edit creates a draft; the original is untouched; the dot shows', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    expect(c.dirty(lake)).toBe(true);
    expect(c.original(lake).layers.some(l => l.source === 'rain')).toBe(false);
    expect(c.working(lake).layers.find(l => l.source === 'rain')?.level).toBe(20);
  });
  test('two compositions keep their own drafts across a restart', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    c.edit(builtinId('ocean'), r => { r.layers[0].level = 30; });
    await c.flush();
    const back = await open();
    expect(back.dirty(lake)).toBe(true);
    expect(back.dirty(builtinId('ocean'))).toBe(true);
    expect(back.working(builtinId('ocean')).layers[0].level).toBe(30);
    expect(back.dirty(builtinId('meadow'))).toBe(false);
  });
  test('editing back to the original removes the draft', async () => {
    const c = await open();
    c.edit(lake, r => { r.layers[0].level = 50; });
    c.edit(lake, r => { r.layers[0].level = 100; });
    expect(c.dirty(lake)).toBe(false);
    await c.flush();
    expect(repo.drafts.size).toBe(0);
  });
  test('save makes the draft the original atomically and clears history', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    c.save(lake);
    expect(c.dirty(lake)).toBe(false);
    expect(c.get(lake)?.revision).toBe(2);
    expect(c.canUndo(lake)).toBe(false);
    await c.flush();
    expect(repo.drafts.has(lake)).toBe(false);
    expect(repo.compositions.get(lake)?.recipe.layers.some(l => l.source === 'rain')).toBe(true);
  });
  test('save as new copies the working mix; the source returns to its original', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    const copy = c.saveAsNew(lake, '  Озеро с дождём ');
    expect(copy.name).toBe('Озеро с дождём');
    expect(c.working(copy.id).layers.find(l => l.source === 'rain')?.level).toBe(20);
    expect(c.dirty(lake)).toBe(false);
    expect(c.original(lake)).toEqual(sceneRecipe('lake'));
    expect(c.list().at(-1)?.id).toBe(copy.id);
  });
  test('revert drops the draft and can be undone', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    c.revert(lake);
    expect(c.dirty(lake)).toBe(false);
    c.undo(lake);
    expect(c.dirty(lake)).toBe(true);
  });
  test('built-in scenes cannot be deleted; user compositions can', async () => {
    const c = await open();
    expect(c.remove(lake)).toBe(false);
    const mine = c.create('Мой', quickExample());
    expect(c.remove(mine.id)).toBe(true);
    await c.flush();
    expect(repo.compositions.has(mine.id)).toBe(false);
  });
  test('a failed write is reported and the collection in memory stays usable', async () => {
    const c = await open();
    await c.flush();
    repo.failNext = true;
    c.edit(lake, r => setRain(r, 20));
    await c.flush();
    expect(errors).toHaveLength(1);
    expect(c.dirty(lake)).toBe(true);
    expect(repo.compositions.size).toBe(6);
  });
  test('a draft made against an older revision is flagged as a conflict', async () => {
    const c = await open();
    c.edit(lake, r => setRain(r, 20));
    await c.flush();
    const comp = repo.compositions.get(lake)!;
    repo.compositions.set(lake, { ...comp, revision: comp.revision + 1 });
    const back = await open();
    expect(back.conflicts.has(lake)).toBe(true);
    expect(back.dirty(lake)).toBe(true);
  });
});

describe('T13 · undo (R38)', () => {
  test('after 21 edits the last 20 can be undone; a drag is one step', async () => {
    const c = await open();
    for (let k = 1; k <= 21; k++) c.edit(lake, r => { r.layers[0].level = k; });
    let n = 0;
    while (c.undo(lake)) n++;
    expect(n).toBe(UNDO_LIMIT);
    expect(c.working(lake).layers[0].level).toBe(1);
    // A drag: one mark, many unrecorded moves.
    c.mark(lake);
    for (let v = 2; v < 60; v++) c.edit(lake, r => { r.layers[0].level = v; }, false);
    c.undo(lake);
    expect(c.working(lake).layers[0].level).toBe(1);
  });
  test('a new edit after undo drops redo; switching keeps each history', async () => {
    const c = await open();
    const ocean = builtinId('ocean');
    c.edit(lake, r => { r.layers[0].level = 10; });
    c.edit(lake, r => { r.layers[0].level = 20; });
    c.edit(ocean, r => { r.layers[0].level = 5; });
    c.undo(lake);
    expect(c.canRedo(lake)).toBe(true);
    expect(c.canUndo(ocean)).toBe(true);
    c.edit(lake, r => { r.layers[0].level = 33; });
    expect(c.canRedo(lake)).toBe(false);
  });
});

describe('Validation', () => {
  test('damaged recipes are cleaned: unknown sources dropped, levels clamped, old recipe gets soft fade', () => {
    const r = cleanRecipe({ scene: 'mars', layers: [{ source: 'rain', level: 500 }, { source: 'laser', level: 3 }, { source: 'rain', level: 1 }], timer: { minutes: -4, fadeType: 'loud' } });
    expect(r.scene).toBe('lake');
    expect(r.layers).toEqual([{ source: 'rain', level: 100, on: true }]);
    expect(r.timer.minutes).toBe(60);
    expect(r.timer.fadeType).toBe('soft');
  });
  test('stored garbage is ignored and the six scenes come back', async () => {
    repo.compositions.set('x', { id: 'x', revision: 1, recipe: 'nope' } as never);
    repo.drafts.set('ghost', { compositionId: 'ghost', baseRevision: 1, recipe: {} } as never);
    const c = await open();
    expect(c.list()).toHaveLength(7);
    expect(c.working('x').layers).toEqual([]);
    expect(c.dirty('ghost')).toBe(false);
  });
});

describe('R02 · language and R04 settings', () => {
  test('first match by primary code, else English (four languages, Saša 16.12.2026)', () => {
    expect(detectLang(['uk-UA', 'ru'])).toBe('uk');
    expect(detectLang(['de-DE', 'es-MX'])).toBe('es');
    expect(detectLang(['ru_RU'])).toBe('ru');
    expect(detectLang(['de', 'fr'])).toBe('en');
    expect(detectLang([])).toBe('en');
  });
  test('defaults: master 40 % for a new user, balance on; garbage cleaned', () => {
    expect(defaultSettings().master).toBe(40);
    expect(defaultSettings().balance).toBe(true);
    const s = cleanSettings({ master: 400, language: 'fr', balance: 'yes', selected: 'laser' });
    expect(s.master).toBe(100);
    expect(s.language).toBe('auto');
    expect(s.balance).toBe(true);
    expect(s.selected).toBeNull();
  });
});
