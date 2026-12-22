// T04, T19 · R13, R57: the catalog of ready-made compositions and listening
// before keeping.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EngineCore } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { isEpisodic } from '../src/audio/episodes.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { earLevel } from '../src/audio/own.ts';
import { addFrom, CATALOG, CATALOG_META, madeFrom, sample, SHELVES } from '../src/model/catalog.ts';
import { Collection } from '../src/model/collection.ts';
import { cleanRecipe, DURATIONS, gapsOf, mixOf, placesOf, SCENE_IDS, type Recipe } from '../src/model/recipe.ts';
import { MemoryRepository } from '../src/model/repository.ts';
import { sceneRecipe } from '../src/model/scenes.ts';
import { planFor, type SessionState } from '../src/session/session.ts';
import { Trial } from '../src/session/trial.ts';
import { Catalog, SAMPLE_SECONDS } from '../src/ui/catalog.ts';
import { DICTS } from '../src/ui/i18n.ts';
import { calls, fan, forest } from './helpers.ts';

describe('T19 · R57 · the shelves', () => {
  test('six on each, every scene once, ids do not repeat', () => {
    for (const s of SHELVES) expect(CATALOG.filter(i => i.shelf === s).map(i => i.recipe.scene).sort()).toEqual([...SCENE_IDS].sort());
    expect(new Set(CATALOG.map(i => i.id)).size).toBe(CATALOG.length);
  });

  test('a recipe is stored exactly as it is, with a length the timer offers', () => {
    for (const { recipe } of CATALOG) {
      expect(cleanRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe);
      expect(DURATIONS).toContain(recipe.timer.minutes);
      expect(recipe.layers.some(l => !isEpisodic(l.source))).toBe(true);
    }
  });

  test('at work the sound is even to the last minute', () => {
    for (const { recipe } of CATALOG.filter(i => i.shelf === 'work')) expect([recipe.timer.nature, planFor(recipe.timer).fade]).toEqual([false, 60]);
  });

  test('names and descriptions in every language, names do not repeat', () => {
    for (const d of Object.values(DICTS) as Record<string, string>[]) {
      const names = CATALOG.map(i => d['catalog.' + i.id]);
      expect(new Set(names).size).toBe(CATALOG.length);
      for (const i of CATALOG) expect(d[`catalog.${i.id}.note`]?.length).toBeGreaterThan(10);
      for (const s of SHELVES) expect(d['shelf.' + s] && d[`shelf.${s}.note`]).toBeTruthy();
    }
  });

  test('about as loud as the built-in scenes', () => {
    const records = { forest: forest(), fan: fan(), owl: calls('owl'), birds: calls('birds') };
    const loud = (r: Recipe) => {
      const c = new EngineCore(seeded(5), records.forest, 7), n = 12 * RATE, l = new Float32Array(128), right = new Float32Array(128), mono = new Float32Array(n);
      c.setLoop('fan', records.fan); c.setCalls('owl', records.owl); c.setCalls('birds', records.birds);
      c.setGaps(gapsOf(r)); c.setDynamics(r.dynamics); c.setPlaces(placesOf(r));
      c.start(1, makePlan(600, { attack: 1, fade: 5, nature: false }), mixOf(r), 1);
      for (let k = 0; k < 3 * RATE; k += 128) c.render(l, right, 128);
      for (let k = 0; k + 128 <= n; k += 128) { c.render(l, right, 128); for (let j = 0; j < 128; j++) mono[k + j] = (l[j] + right[j]) / 2; }
      return 20 * Math.log10(earLevel(mono));
    };
    const scenes = SCENE_IDS.map(s => loud(sceneRecipe(s))), all = CATALOG.map(i => [i.id, loud(i.recipe)] as const);
    for (const [id, x] of all) {
      expect(x, id).toBeGreaterThan(Math.min(...scenes) - 5);
      expect(x, id).toBeLessThan(Math.max(...scenes) + 1);
    }
  }, 60_000);

  test('the sample brings the owl soon and leaves the item as it was', () => {
    const it = CATALOG.find(i => i.id === 'meadow')!, before = JSON.stringify(it.recipe);
    expect(sample(it.recipe).layers.at(-1)).toMatchObject({ source: 'owl', every: [5, 10] });
    expect(JSON.stringify(it.recipe)).toBe(before);
  });
});

describe('T04 · R13 · into the collection', () => {
  test('added, renamed and changed it is still known; deleted it can be added again', async () => {
    const repo = new MemoryRepository(), col = await Collection.open(repo), it = CATALOG[0];
    expect(madeFrom(col, it, 'Rain')).toBeNull();
    const id = addFrom(col, it, 'Rain');
    expect(col.original(id)).toEqual(it.recipe);
    col.rename(id, 'Mine'); col.edit(id, r => { r.layers[0].level = 5; }); col.save(id);
    expect(madeFrom(col, it, 'Rain')).toBe(id);
    expect(it.recipe.layers[0].level).toBe(50);
    await col.flush();
    const again = await Collection.open(repo);
    expect(madeFrom(again, it, 'Rain')).toBe(id);
    again.remove(id);
    expect(madeFrom(again, it, 'Rain')).toBeNull();
    expect(addFrom(again, it, 'Rain')).not.toBe(id);
  });

  test('from a backup: known by the name and the recipe; a damaged record is not a problem', async () => {
    const col = await Collection.open(new MemoryRepository()), it = CATALOG[3], { id } = col.create('Embers', it.recipe);
    expect(madeFrom(col, it, 'Embers')).toBe(id);
    for (const x of [null, 5, 'x', { [it.id]: 7 }, { [it.id]: 'gone' }]) { col.meta[CATALOG_META] = x; expect(madeFrom(col, it, 'Embers')).toBe(id); }
    expect(madeFrom(col, it, 'Other')).toBeNull();
  });
});

// ---------- listening ----------
function stage(state: SessionState) {
  const log: string[] = [], s = { state, log };
  const set = (next: SessionState) => { s.state = next; c.sessionChanged(); };
  const c: Catalog = new Catalog({
    timer: () => ({ minutes: 15, attack: 10, fade: 'auto', fadeType: 'soft', nature: true }), state: () => s.state,
    toggle: () => { log.push('toggle'); set(s.state === 'playing' ? 'paused' : 'playing'); },
    pause: () => { log.push('pause'); set('paused'); }, stop: fade => { log.push('stop ' + (fade ?? '')); set('ended'); },
    apply: () => { log.push(c.playing ? 'mix' : 'own'); },
    season: () => 'summer', made: () => null, add: () => {}, open: () => {}, length: () => '', sheet: () => {}, closeSheet: () => {}, journal: () => {}, render: () => {}, speed: 1,
  });
  const listen = (value: string) => c.click({ closest: () => ({ dataset: { catAct: 'listen', value } }) } as unknown as Element);
  return { s, c, set, listen };
}

describe('T19 · R13 · listening before adding', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const wait = (s: number) => vi.advanceTimersByTime(s * 1000);

  test('from silence: half a minute, then it fades and stops', () => {
    const { s, c, listen } = stage('ready');
    listen('rain');
    expect([c.playing?.layers[0].source, c.playing?.timer.attack]).toEqual(['rain', 2]);
    wait(SAMPLE_SECONDS - 1);
    expect(s.log).toEqual(['toggle']);
    wait(2);
    expect([s.log.at(-1), c.playing, c.title]).toEqual(['stop 3', null, '']);
  });

  test('another one: it takes over, with half a minute of its own; the same one again: stop', () => {
    const { s, c, listen } = stage('ready');
    listen('rain'); wait(20); listen('waves'); wait(20);
    expect([s.state, c.playing?.layers[0].source, s.log]).toEqual(['playing', 'ocean', ['toggle', 'mix']]);
    listen('waves');
    expect([s.state, c.playing]).toEqual(['ended', null]);
    wait(60);
    expect(s.log).toEqual(['toggle', 'mix', 'stop ']);
  });

  test('over a session: what played comes back and is never stopped; a paused one is paused again', () => {
    const a = stage('playing');
    a.listen('rain'); wait(31);
    expect([a.s.log, a.s.state]).toEqual([['mix', 'own'], 'playing']);
    const b = stage('paused');
    b.listen('rain'); b.listen('waves'); wait(31);
    expect([b.s.log, b.s.state]).toEqual([['mix', 'toggle', 'mix', 'pause', 'own'], 'paused']);
  });

  test('paused from the lock screen: a tap goes on; left meanwhile, nothing comes later', () => {
    const { s, c, set, listen } = stage('ready');
    listen('rain'); set('paused'); listen('rain');
    expect([s.state, c.playing !== null]).toEqual(['playing', true]);
    c.leave(); const n = s.log.length; wait(60);
    expect([s.log.length, s.state]).toEqual([n, 'ended']);
  });

  test('a session that ended by itself is not stopped once more', () => {
    const { s, c, set, listen } = stage('ready');
    listen('rain'); set('ended'); wait(60);
    expect([s.log, c.playing]).toEqual([['toggle'], null]);
  });

  test('a mix that could not start leaves nothing behind', () => {
    let state: SessionState = 'ready';
    const t = new Trial({ timer: () => CATALOG[0].recipe.timer, state: () => state, toggle: () => { state = 'error'; t.sessionChanged(); }, pause: () => {}, stop: () => {}, apply: () => {} });
    t.play(CATALOG[0].recipe);
    expect([t.recipe, t.sounding]).toEqual([null, false]);
  });
});
