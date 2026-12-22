// T14 (R39–R41): made-up mixes, their history, favourites and exclusions;
// and what plays while a mix is only listened to.
import { describe, expect, test } from 'vitest';
import { isEpisodic } from '../src/audio/episodes.ts';
import { seeded } from '../src/audio/nature.ts';
import { SOURCE_IDS, type SourceId } from '../src/audio/sources.ts';
import { cleanPreferences, compose, KINDS, MADE_LIMIT, MadeHistory, setTaste, usedBy, type Kind, type Preferences } from '../src/model/composer.ts';
import { audible, cleanRecipe, defaultTimer, sameRecipe, type Recipe } from '../src/model/recipe.ts';
import { cleanSettings } from '../src/model/settings.ts';
import type { SessionState } from '../src/session/session.ts';
import { Atmosphere } from '../src/ui/atmosphere.ts';

const free: Preferences = { favourite: [], excluded: [] };
const N = 1000;
const sounds = (r: Recipe) => r.layers.map(l => l.source);
function many(kind: Kind, prefs = free, n = N): (Recipe | null)[] {
  const r = seeded(14), last: Recipe[] = [];
  return Array.from({ length: n }, () => { const x = compose(kind, prefs, r, last); if (x) last.push(x); return x; });
}

describe('T14 · R39 · four atmospheres', () => {
  test('the same seed gives the same mixes', () => {
    for (const k of KINDS) expect(many(k, free, 50)).toEqual(many(k, free, 50));
  });

  test.each(KINDS)('%s: audible, one to four sounds, survives storage as it is', kind => {
    for (const r of many(kind)) {
      expect(r).not.toBeNull();
      expect(audible(r!)).toBe(true);
      expect(new Set(sounds(r!)).size).toBe(r!.layers.length);
      expect(r!.layers.length).toBeLessThanOrEqual(4);
      for (const l of r!.layers) { expect(l.level).toBeGreaterThanOrEqual(5); expect(l.level).toBeLessThanOrEqual(100); }
      expect(sameRecipe(cleanRecipe(JSON.parse(JSON.stringify(r))), r!)).toBe(true);
      expect(cleanRecipe(r).layers).toEqual(r!.layers);
    }
  });

  test('peaceful is even, cozy has fire and rain, alive has a voice or wind over a steady sound', () => {
    for (const r of many('calm')) { expect(sounds(r!).some(isEpisodic)).toBe(false); expect(r!.dynamics).toBe('static'); }
    for (const r of many('cozy')) expect(sounds(r!).slice(0, 2)).toEqual(['fire', 'rain']);
    for (const r of many('alive')) expect(r!.layers.length).toBeGreaterThan(1);
  });

  test('a voice never stands alone, and what does not go together stays apart', () => {
    const apart: [SourceId, SourceId][] = [['birds', 'owl'], ['birds', 'crickets'], ['ocean', 'stream'], ['forest', 'thunder'], ['fire', 'ocean'], ['fan', 'birds'], ['white', 'pink'], ['crickets', 'rain']];
    for (const kind of KINDS) for (const r of many(kind)) {
      const has = sounds(r!);
      expect(has.some(id => !isEpisodic(id))).toBe(true);
      for (const [a, b] of apart) expect(has.includes(a) && has.includes(b)).toBe(false);
    }
  });

  test('a new mix differs from the last ones', () => {
    for (const kind of KINDS) {
      const all = many(kind).map(r => sounds(r!).sort().join());
      for (let i = 1; i < all.length; i++) expect(all[i]).not.toBe(all[i - 1]);
    }
  });
});

describe('T14 · R41 · preferences', () => {
  test('an excluded sound never comes, even if it is a favourite too', () => {
    for (const id of SOURCE_IDS) for (const kind of KINDS) {
      for (const r of many(kind, { favourite: [id], excluded: [id] }, 150)) if (r) expect(sounds(r)).not.toContain(id);
    }
  });

  test('a favourite comes more often', () => {
    const share = (id: SourceId, kind: Kind, p: Preferences) => many(kind, p).filter(r => sounds(r!).includes(id)).length / N;
    for (const [id, kind] of [['owl', 'alive'], ['fan', 'calm'], ['thunder', 'cozy']] as [SourceId, Kind][]) {
      expect(share(id, kind, { favourite: [id], excluded: [] })).toBeGreaterThan(share(id, kind, free) * 1.4);
    }
  });

  test('nothing left: no mix, and giving the needed sounds back helps', () => {
    expect(compose('cozy', { favourite: [], excluded: ['fire', 'rain'] }, seeded(1))).toBeNull();
    expect(sounds(compose('cozy', { favourite: [], excluded: ['fire'] }, seeded(1))!)[0]).toBe('rain');
    const all: Preferences = { favourite: [], excluded: [...SOURCE_IDS] };
    for (const kind of KINDS) {
      expect(compose(kind, all, seeded(1))).toBeNull();
      const back = usedBy(kind);
      expect(back.length).toBeGreaterThan(0);
      for (let s = 0; s < 50; s++) expect(compose(kind, { favourite: [], excluded: all.excluded.filter(id => !back.includes(id)) }, seeded(s))).not.toBeNull();
    }
  });

  test('stored preferences are checked; one sound has one mark', () => {
    expect(cleanPreferences({ favourite: ['owl', 'owl', 'lion', 'rain'], excluded: ['rain', 7] })).toEqual({ favourite: ['owl'], excluded: ['rain'] });
    expect(cleanPreferences(null)).toEqual(free);
    expect(cleanSettings({ sounds: { favourite: ['fan'] } }).sounds).toEqual({ favourite: ['fan'], excluded: [] });
    const a = setTaste(free, 'owl', 'favourite'), b = setTaste(a, 'owl', 'excluded');
    expect([a, b, setTaste(b, 'owl', null)]).toEqual([{ favourite: ['owl'], excluded: [] }, { favourite: [], excluded: ['owl'] }, free]);
    expect(free).toEqual({ favourite: [], excluded: [] });
  });
});

describe('T14 · R40 · history', () => {
  const made = (n: number) => ({ kind: 'calm' as Kind, recipe: cleanRecipe({ scene: 'lake', layers: [{ source: 'rain', level: n, on: true }] }) });
  const level = (h: MadeHistory) => h.now?.recipe.layers[0].level;

  test('21 mixes: the last 20 are there after a restart, at the same place', () => {
    const h = new MadeHistory();
    for (let n = 1; n <= 21; n++) h.add(made(n));
    expect([h.list.length, h.list[0].recipe.layers[0].level, level(h)]).toEqual([MADE_LIMIT, 2, 21]);
    h.step(-1);
    const again = new MadeHistory(JSON.parse(JSON.stringify(h)));
    expect([again.list.length, level(again), again.can(1), again.can(-19)]).toEqual([20, 20, true, false]);
    expect(again.list).toEqual(h.list);
  });

  test('back and forward stop at the ends, the kind follows', () => {
    const h = new MadeHistory();
    h.add({ ...made(1), kind: 'alive' }); h.add(made(2)); h.kind = 'any';
    expect([h.step(1), h.step(-1), h.kind, h.step(-1)]).toEqual([false, true, 'alive', false]);
  });

  test('a damaged record is not a problem', () => {
    for (const x of [null, 5, { list: 'x' }, { list: [null, 3, { kind: 'odd', recipe: {} }, { kind: 'calm', recipe: { layers: [{ source: 'lion' }] } }], at: 99 }]) {
      const h = new MadeHistory(x);
      expect([h.list.length, h.at, h.now]).toEqual([0, -1, undefined]);
    }
    expect(new MadeHistory({ list: [made(1), made(2)], at: 99 }).at).toBe(1);
  });
});

// ---------- listening ----------
function stage(state: SessionState) {
  const log: string[] = [], saved = new Map<string, Recipe>();
  let prefs = free, stored: unknown;
  const s = { state, log, saved, stored: () => stored, setPrefs: (p: Preferences) => { prefs = p; } };
  const set = (next: SessionState) => { s.state = next; a.sessionChanged(); };
  const a: Atmosphere = new Atmosphere({
    stored: () => stored, store: h => { stored = JSON.parse(JSON.stringify(h)); },
    preferences: () => prefs, setPreferences: p => { prefs = p; },
    timer: () => ({ ...defaultTimer(), minutes: 30 }), state: () => s.state,
    toggle: () => { log.push('toggle'); set(s.state === 'playing' ? 'paused' : 'playing'); },
    pause: () => { log.push('pause'); set('paused'); }, stop: () => { log.push('stop'); set('ended'); },
    apply: () => { log.push(a.playing ? 'mix' : 'own'); }, has: id => saved.has(id),
    save: (name, r) => { const id = 'n' + (saved.size + 1); saved.set(id, r); log.push('save ' + name); return id; },
    open: id => { log.push('open ' + id); a.forget(); }, journal: () => {}, render: () => {}, picture: () => '', sound: () => {},
  }, seeded(3));
  const press = (atm: string, value = '') => a.click({ closest: () => ({ dataset: { atm, value }, disabled: false }) } as unknown as Element);
  a.enter();
  return { s, a, press, set };
}

describe('R39 · listening to a mix', () => {
  test('from silence: plays with the timer of the open composition, leaving stops it', () => {
    const { s, a, press } = stage('ready');
    expect(a.playing).toBeNull();
    press('play');
    expect(a.playing?.timer).toMatchObject({ minutes: 30, attack: 2 });
    press('more');
    expect(s.log).toEqual(['toggle', 'mix']);
    a.leave();
    expect([s.log.at(-1), a.playing]).toEqual(['stop', null]);
  });

  test('over a playing composition: it comes back after leaving', () => {
    const { s, a, press } = stage('playing');
    press('more');
    expect(s.log).toEqual([]); // looking at mixes does not touch the sound
    press('play'); a.leave();
    expect([s.log, s.state, a.playing]).toEqual([['mix', 'own'], 'playing', null]);
  });

  test('over a paused one: it is paused again', () => {
    const { s, a, press } = stage('paused');
    press('play');
    expect(s.state).toBe('playing');
    a.leave();
    expect([s.state, s.log.at(-1), a.playing]).toEqual(['paused', 'own', null]);
  });

  test('the end of the session ends the listening', () => {
    const { a, press, set } = stage('ready');
    press('play'); set('ended');
    expect(a.playing).toBeNull();
  });

  test('saved once, with the timer; editing opens the same copy and keeps the sound on', () => {
    const { s, a, press } = stage('ready');
    press('play'); press('save'); press('open');
    expect(s.saved.size).toBe(1);
    expect(s.saved.get('n1')!.timer).toMatchObject({ minutes: 30, attack: 10 });
    expect(s.log.at(-1)).toBe('open n1');
    expect(s.log).not.toContain('stop');
    s.saved.clear(); press('open'); // deleted from the collection meanwhile
    expect(s.saved.size).toBe(1);
    expect(a.playing).toBeNull();
  });

  test('nothing to choose from: the sound stops, bringing the sounds back makes a mix', () => {
    const { s, a, press } = stage('ready');
    press('play'); s.setPrefs({ favourite: [], excluded: ['fire', 'rain'] }); press('kind', 'cozy');
    expect([a.playing, a.shown, s.log.at(-1)]).toEqual([null, undefined, 'stop']);
    press('restore');
    expect(a.shown?.scene).toBe('cabin');
  });
});
