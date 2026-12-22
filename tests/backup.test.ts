// T05 · R16: the backup file .trelax. What is saved comes back on a clean
// phone; a bad file, a newer one or a failed write change nothing.
import { beforeEach, describe, expect, test } from 'vitest';
import { BACKUP_VERSION, chosen, makeBackup, mergeSettings, planRestore, readBackup, type Backup, type ReadBackup } from '../src/model/backup.ts';
import { builtinId, Collection } from '../src/model/collection.ts';
import { MemoryRepository } from '../src/model/repository.ts';
import { quickExample, sceneRecipe } from '../src/model/scenes.ts';
import { cleanSettings, defaultSettings, type AppSettings } from '../src/model/settings.ts';

let ids = 0;
beforeEach(() => { ids = 0; });
const phone = async () => { const repo = new MemoryRepository(); return { repo, col: await Collection.open(repo, e => { throw e; }, () => 5000, () => 'c' + ++ids) }; };
const naming = { scene: (id: string) => 'Scene ' + id, copy: (n: string) => n + ' (copy)' };
const lake = builtinId('lake'), cabin = builtinId('cabin');
const good = (r: ReadBackup) => { if (!r.ok) throw new Error(r.why); return r; };
const through = (b: Backup) => good(readBackup(JSON.stringify(b))).backup;
const plan = (b: Backup, col: Collection) => planRestore(b, col, naming, () => col.newId());
const kinds = (b: Backup, col: Collection) => plan(b, col).map(p => p.kind).join();

/** One saved composition with a place on the map, one with unsaved changes, a changed scene. */
async function used() {
  const p = await phone(), { col } = p;
  const r = quickExample();
  r.timer = { minutes: 480, attack: 5, fade: 900, fadeType: 'fast', nature: false };
  r.layers.push({ source: 'owl', level: 33, on: false, every: 2, place: { move: 'still', at: [0.5, -0.2], speed: 50 } });
  const a = col.create('Мой «вечер» <b>', r), b = col.create('Second', sceneRecipe('ocean'));
  col.edit(b.id, x => { x.layers[0].level = 12; });
  col.edit(lake, x => { x.layers[0].level = 40; });
  col.save(lake);
  await col.flush();
  const settings: AppSettings = { ...defaultSettings(), language: 'uk', master: 73, favourite: b.id, current: a.id, started: true, outputMode: 'stream' };
  return { ...p, a, b, settings };
}

describe('T05 · R16 · to a clean phone', () => {
  test('compositions, unsaved changes, a changed scene and levels come back as they were', async () => {
    const old = await used(), fresh = await phone();
    const file = through(makeBackup(old.col, old.settings, 'test', 1000));
    expect(file.compositions.map(c => c.id)).toEqual([lake, old.a.id, old.b.id]);
    await fresh.col.restore(chosen(plan(file, fresh.col)));
    // Also after a restart, from the storage.
    for (const col of [fresh.col, await Collection.open(fresh.repo)]) {
      for (const id of [lake, old.a.id, old.b.id]) {
        expect(col.original(id)).toEqual(old.col.original(id));
        expect(col.working(id)).toEqual(old.col.working(id));
        expect(col.dirty(id)).toBe(old.col.dirty(id));
        expect(col.get(id)!.name).toBe(old.col.get(id)!.name);
      }
      expect(col.list().length).toBe(8);
      expect(col.conflicts.size).toBe(0);
    }
  });

  test('untouched scenes are not in the file, nothing of this phone either', async () => {
    const p = await phone(), b = makeBackup(p.col, { ...defaultSettings(), current: lake, outputMode: 'stream' }, 'test');
    expect(b.compositions).toEqual([]);
    expect(Object.keys(b.settings)).not.toEqual(expect.arrayContaining(['current']));
    for (const k of ['current', 'started', 'outputMode', 'selected']) expect(b.settings).not.toHaveProperty(k);
  });

  test('settings come with the favourite; what belongs to this phone stays', async () => {
    const old = await used(), fresh = await phone();
    const file = through(makeBackup(old.col, old.settings, 'test')), items = plan(file, fresh.col);
    await fresh.col.restore(chosen(items));
    const mine = { ...defaultSettings(), started: true, current: cabin };
    mine.night.guideSeen = true;
    const s = mergeSettings(mine, file, items, id => fresh.col.has(id));
    expect([s.language, s.master, s.favourite]).toEqual(['uk', 73, old.b.id]);
    expect([s.current, s.outputMode, s.night.guideSeen]).toEqual([cabin, 'direct', true]);
    // The favourite was not chosen to be restored: no dangling id.
    expect(mergeSettings(mine, file, items, () => false).favourite).toBeNull();
  });
});

describe('T05 · R16 · to a phone with compositions of its own', () => {
  test('the same file again adds nothing', async () => {
    const old = await used(), fresh = await phone(), file = through(makeBackup(old.col, old.settings, 'test'));
    expect(kinds(file, old.col)).toBe('same,same,same');
    await fresh.col.restore(chosen(plan(file, fresh.col)));
    expect(kinds(file, fresh.col)).toBe('same,same,same');
  });

  test('changed here since: a copy is added, what is here stays; again adds nothing', async () => {
    const p = await used(), file = through(makeBackup(p.col, p.settings, 'test'));
    p.col.edit(p.a.id, r => { r.layers[0].level = 99; });
    p.col.save(p.a.id);
    p.col.edit(lake, r => { r.layers[0].level = 1; });
    const before = JSON.stringify([p.col.original(p.a.id), p.col.original(lake), p.col.working(lake)]);
    const items = plan(file, p.col);
    expect(items.map(i => i.kind).join()).toBe('copy,copy,same');
    expect(items.map(i => i.name).slice(0, 2)).toEqual(['Scene lake (copy)', 'Мой «вечер» <b> (copy)']);
    await p.col.restore(chosen(items));
    expect(JSON.stringify([p.col.original(p.a.id), p.col.original(lake), p.col.working(lake)])).toBe(before);
    expect(p.col.list().length).toBe(10);
    expect(p.col.original(items[1].id)).toEqual(file.compositions[1].recipe);
    expect(kinds(file, p.col)).toBe('same,same,same');
  });

  test('another composition with the same name: the one that comes gets a new name and place', async () => {
    const old = await used(), other = await phone();
    ids = 50;
    for (const n of ['Second', 'Second (copy)']) other.col.create(n, sceneRecipe('meadow'));
    const items = plan(through(makeBackup(old.col, old.settings, 'test')), other.col);
    expect(items.at(-1)).toMatchObject({ kind: 'copy', name: 'Second (copy) 2' });
    expect(other.col.has(items.at(-1)!.id)).toBe(false);
  });

  test('only what was chosen', async () => {
    const old = await used(), fresh = await phone(), items = plan(through(makeBackup(old.col, old.settings, 'test')), fresh.col);
    await fresh.col.restore(chosen([items[1]]));
    expect(fresh.col.has(old.a.id)).toBe(true);
    expect(fresh.col.has(old.b.id)).toBe(false);
    expect(fresh.col.original(lake)).toEqual(sceneRecipe('lake'));
  });

  test('a write that fails leaves everything as it was, here and in the storage', async () => {
    const old = await used(), fresh = await phone();
    await fresh.col.flush();
    const before = JSON.stringify(await fresh.repo.load()), items = chosen(plan(through(makeBackup(old.col, old.settings, 'test')), fresh.col));
    fresh.repo.failNext = true;
    await expect(fresh.col.restore(items, { settings: { master: 100 } })).rejects.toThrow();
    expect(JSON.stringify(await fresh.repo.load())).toBe(before);
    expect(fresh.col.list().length).toBe(6);
    expect(fresh.col.meta).toEqual({});
    // And the next one works.
    await fresh.col.restore(items);
    expect(fresh.col.list().length).toBe(8);
  });
});

describe('T05 · R16 · files that are not right', () => {
  const file = (x: object) => JSON.stringify({ app: 'tapalog-relax', version: 1, created: 1, build: 'x', compositions: [], settings: {}, ...x });
  const item = (x: object) => ({ id: 'c1', name: 'A', recipe: quickExample(), created: 1, updated: 1, ...x });

  test('damaged, foreign and newer are told apart', async () => {
    const old = await used(), text = JSON.stringify(makeBackup(old.col, old.settings, 'test'));
    const why = (s: string) => { const r = readBackup(s); return r.ok ? 'ok' : r.why; };
    for (const part of [0.2, 0.5, 0.999]) expect(why(text.slice(0, Math.floor(text.length * part)))).toBe('damaged');
    for (const s of ['', 'hello', '[]', 'null', '{}', '{"app":"other","version":1}', '\u0000\u0001PNG']) expect(why(s)).toBe('foreign');
    expect(why(file({ version: BACKUP_VERSION + 1 }))).toBe('newer');
    for (const x of [{ version: 'one' }, { version: 0 }, { compositions: {} }, { compositions: null }]) expect(why(file(x))).toBe('damaged');
    expect(why('\uFEFF' + text)).toBe('ok');
  });

  test('bad records are skipped and counted, good ones stay', () => {
    const r = good(readBackup(file({ compositions: [item({}), item({ name: 'again, same id' }), null, 5, item({ id: 7 }), item({ id: 'c2', recipe: null }), item({ id: 'c3', recipe: { scene: 'moon', layers: [] } }), item({ id: 'scene:lake' }), item({ id: '../x' }), item({ id: 'c4', name: '' })] })));
    expect(r.backup.compositions.map(c => [c.id, c.name])).toEqual([['c1', 'A'], ['c4', '…']]);
    expect(r.skipped).toBe(8);
  });

  test('sounds this version does not have are counted and left out; levels stay in bounds', () => {
    const r = good(readBackup(file({ compositions: [item({ recipe: { scene: 'lake', layers: [{ source: 'whale', level: 50, on: true }, { source: 'rain', level: 900, on: true }] } })] })));
    expect(r.unknown).toBe(1);
    expect(r.backup.compositions[0].recipe.layers).toEqual([{ source: 'rain', level: 100, on: true }]);
  });

  test('settings: wrong values are not taken, absent ones do not reset mine', () => {
    const { backup } = good(readBackup(file({ settings: { master: 'loud', language: 'xx', balance: false, outputMode: 'stream', __proto__: null } })));
    const mine = cleanSettings({ ...defaultSettings(), haptics: true, resumeAfterCall: false });
    const s = mergeSettings(mine, backup, [], () => true);
    expect([s.master, s.language, s.balance, s.haptics, s.resumeAfterCall, s.outputMode]).toEqual([40, 'auto', false, true, false, 'direct']);
  });
});
