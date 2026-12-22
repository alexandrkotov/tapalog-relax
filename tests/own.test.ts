// T04 · R14, R26: own sounds. A piece becomes a seamless loop level with the
// built-in sounds; the engine takes them in and lets them go; a deleted sound
// leaves every composition; recordings never get into a link and go into a
// backup only when asked for.
import { beforeEach, describe, expect, test } from 'vitest';
import { EngineCore, PEAK_CEILING } from '../src/audio/core.ts';
import { AudioEngine } from '../src/audio/engine.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { earLevel, joinFrames, makeLoop, OWN_JOIN, OWN_LEVEL, OWN_MAX } from '../src/audio/own.ts';
import { silentMix, type MixLevels, type ToWorklet } from '../src/audio/protocol.ts';
import { isOwnId, OWN_LAYERS, OWN_SLOTS, SOURCE_IDS, type OwnId } from '../src/audio/sources.ts';
import { absentSounds, backupHead, backupParts, backupSounds, makeBackup, readBackup } from '../src/model/backup.ts';
import { builtinId, Collection } from '../src/model/collection.ts';
import { MemoryOwnStore, ownSound, OwnSounds } from '../src/model/own.ts';
import { cleanRecipe, mixOf, ownLayers, type Recipe } from '../src/model/recipe.ts';
import { MemoryRepository } from '../src/model/repository.ts';
import { quickExample } from '../src/model/scenes.ts';
import { defaultSettings } from '../src/model/settings.ts';
import { readShare, shareFile, shareLink } from '../src/model/share.ts';
import { DICTS, sourceName } from '../src/ui/i18n.ts';
import { fan, forest } from './helpers.ts';

const id = (n: number): OwnId => `own-test0${n}`;
const noise = (seconds: number, amp: number, seed = 5) => { const r = seeded(seed); return Float32Array.from({ length: Math.round(seconds * RATE) }, () => (r() * 2 - 1) * amp); };
const tone = (seconds: number, amp: number, hz = 700) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.sin(2 * Math.PI * hz * i / RATE) * amp);
const floats = (p: Int16Array) => Float32Array.from(p, x => x / 32768);
const dB = (a: number, b: number) => 20 * Math.log10(a / b);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

describe('the loop', () => {
  test('shorter by the join; a short piece joins over a quarter of itself', () => {
    expect(makeLoop(noise(20, 0.1), 2, 12).length).toBe(Math.round((10 - OWN_JOIN) * RATE));
    expect(joinFrames(4 * RATE)).toBe(RATE);
    expect(makeLoop(noise(OWN_MAX + 5, 0.1), 0, OWN_MAX).byteLength).toBeLessThanOrEqual(OWN_MAX * RATE * 2);
  });
  test('no click and no dip where the end meets the beginning', () => {
    const l = floats(makeLoop(noise(12, 0.1), 0, 12)), n = l.length, w = RATE / 2;
    const around = Float32Array.from([...l.subarray(n - w), ...l.subarray(0, w)]), join = l.subarray(0, Math.round(OWN_JOIN * RATE));
    expect(Math.abs(dB(rms(around), rms(l)))).toBeLessThan(0.7);
    expect(Math.abs(dB(rms(join), rms(l)))).toBeLessThan(0.7);
    // A slow wave shows a step: the last sample goes on into the first one.
    const s = floats(makeLoop(tone(10.0137, 0.1, 200), 0, 10.0137));
    let most = 0;
    for (let i = 1; i < s.length; i++) most = Math.max(most, Math.abs(s[i] - s[i - 1]));
    expect(Math.abs(s[0] - s[s.length - 1])).toBeLessThan(most * 1.5);
  });
  test('quiet and loud recordings come out level with the fan', () => {
    const f = fan(), mono = Float32Array.from({ length: f.length / 2 }, (_, i) => (f[2 * i] + f[2 * i + 1]) / 65536);
    expect(Math.abs(dB(earLevel(mono), OWN_LEVEL))).toBeLessThan(0.5);
    for (const amp of [0.005, 0.05, 0.9]) expect(Math.abs(dB(earLevel(floats(makeLoop(noise(8, amp), 0, 8))), OWN_LEVEL)), String(amp)).toBeLessThan(0.7);
  });
  test('pauses do not make the sound louder; silence stays silence', () => {
    const p = noise(20, 0.1);
    p.fill(0, 4 * RATE, 16 * RATE);
    expect(Math.abs(dB(earLevel(p), earLevel(noise(20, 0.1))))).toBeLessThan(1);
    expect(Math.max(...makeLoop(new Float32Array(5 * RATE), 0, 5))).toBe(0);
  });
  test('a knock is rounded off and a constant offset is gone', () => {
    const p = noise(10, 0.01);
    for (let i = 0; i < 40; i++) p[5 * RATE + i] = 1;
    let top = 0;
    for (const v of makeLoop(p, 0, 10)) top = Math.max(top, Math.abs(v) / 32768);
    expect(top).toBeLessThan(0.62);
    const q = floats(makeLoop(noise(10, 0.05).map(v => v + 0.3), 0, 10));
    expect(Math.abs(q.reduce((a, b) => a + b, 0) / q.length)).toBeLessThan(0.002);
  });
});

describe('in the engine', () => {
  const core = () => new EngineCore(seeded(3), forest(), 11);
  const heard = (c: EngineCore, seconds: number) => { const n = Math.round(seconds * RATE), l = new Float32Array(n), r = new Float32Array(n); c.render(l, r, n); return { l, r }; };
  const loop = makeLoop(tone(10, 0.2), 0, 10);
  const mix = (m: Partial<MixLevels>): MixLevels => ({ ...silentMix(), ...m });

  test('silent until it is loaded, then plays; the sounds of others are not touched', () => {
    const c = core();
    c.start(1, makePlan(600), mix({ [id(1)]: 0.5 }), 1);
    expect(rms(heard(c, 1).l)).toBe(0);
    c.setOwn(0, id(1), loop);
    expect(rms(heard(c, 0.5).l)).toBe(0);
    c.setMix(mix({ [id(1)]: 0.5 }));
    heard(c, 12);
    const { l, r } = heard(c, 5);
    expect(rms(l)).toBeGreaterThan(0.005);
    expect([...r.subarray(0, 100)]).toEqual([...l.subarray(0, 100)]);
    expect(c.status().own[0]).toBe(id(1));
    expect(c.status().phases.length).toBe(SOURCE_IDS.length + OWN_SLOTS);
  });
  test('as loud as the fan at the same level', () => {
    const level = (m: MixLevels) => { const c = core(); c.setLoop('fan', fan()); c.setOwn(0, id(1), makeLoop(noise(10, 0.03), 0, 10)); c.start(1, makePlan(600), m, 1); heard(c, 12); return earLevel(heard(c, 10).l); };
    expect(Math.abs(dB(level(mix({ [id(1)]: 0.5 })), level(mix({ fan: 0.5 }))))).toBeLessThan(2);
  });
  test('has its place on the map', () => {
    const c = core();
    c.setOwn(3, id(2), loop);
    c.setPlaces({ [id(2)]: { move: 'still', at: [-0.9, 0], speed: 50 } });
    c.start(1, makePlan(600), mix({ [id(2)]: 0.5 }), 1);
    heard(c, 12);
    const { l, r } = heard(c, 3);
    expect(rms(l)).toBeGreaterThan(rms(r) * 4);
  });
  test('one takes the place of another; freed, it is silent; all at once stay under the ceiling', () => {
    const c = core(), all: Partial<MixLevels> = { rain: 1 };
    for (let k = 0; k < OWN_SLOTS; k++) { c.setOwn(k, id(k), loop); all[id(k)] = 1; }
    c.start(1, makePlan(600), mix(all), 1);
    heard(c, 12);
    const { l } = heard(c, 5);
    expect(l.reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
    c.setMix(mix({ [id(0)]: 1 }));
    heard(c, 1);
    c.setOwn(0, id(0), new Int16Array(0));
    c.setMix(mix({ [id(0)]: 1 }));
    heard(c, 1);
    expect(rms(heard(c, 1).l)).toBeLessThan(1e-5);
    expect(() => c.setOwn(OWN_SLOTS, id(1), loop)).toThrow();
  });
  test('steady ground: it does not fall asleep and keeps no other sound awake', () => {
    const c = core();
    c.setOwn(0, id(1), loop);
    c.start(1, makePlan(60, { attack: 0, fade: 0 }), mix({ [id(1)]: 0.5, wind: 0.5 }), 1);
    heard(c, 5);
    const early = rms(heard(c, 4).l);
    heard(c, 43);
    expect(rms(heard(c, 4).l)).toBeGreaterThan(early * 0.5);
  });
});

describe('on the way to the engine', () => {
  /** The adapter with a stand-in for the worklet. */
  function adapter(have: Record<string, number>) {
    const e = new AudioEngine('direct'), sent: ToWorklet[] = [], asked: string[] = [];
    Object.assign(e, { node: { port: { postMessage: (m: ToWorklet) => sent.push(m) } }, loading: Promise.resolve() });
    e.ownPcm = async i => { asked.push(i); await null; return have[i] ? new Int16Array(have[i]) : null; };
    return { e, sent, asked, types: () => sent.map(m => m.type).join() };
  }
  const mix = (...ids: OwnId[]): MixLevels => ({ ...silentMix(), ...Object.fromEntries(ids.map(i => [i, 0.5])) });
  const settle = () => new Promise(r => setTimeout(r, 5));

  test('the sound is sent once, before the mix that needs it, with the longest glide', async () => {
    const { e, sent, types, asked } = adapter({ [id(1)]: 100 });
    e.setMix(mix(id(1)), 4);
    e.setMix({ ...mix(id(1)), rain: 0.3 });
    await settle();
    expect(types()).toBe('own,places,mix');
    expect(sent[2]).toMatchObject({ glide: 4, mix: { rain: 0.3 } });
    e.setMix(mix(id(1)));
    expect(types()).toBe('own,places,mix,mix');
    expect(asked).toEqual([id(1)]);
  });
  test('a start waits for its sounds; one that is gone from the phone holds nothing up', async () => {
    const { e, types } = adapter({ [id(1)]: 100 });
    await e.prepare([id(1), id(9)]);
    expect(types()).toBe('own');
    e.start(1, makePlan(60), mix(id(1)), 1);
    expect(types()).toBe('own,start');
    e.setMix(mix(id(9)));
    await settle();
    expect(types()).toBe('own,start,places,mix');
  });
  test('when all places are taken the one not heard for the longest time goes', async () => {
    const have = Object.fromEntries(Array.from({ length: OWN_SLOTS + 1 }, (_, k) => [id(k), 100])), { e, sent } = adapter(have);
    for (let k = 0; k <= OWN_SLOTS; k++) { e.setMix(mix(id(k), id(0))); await settle(); }
    const own = sent.filter(m => m.type === 'own');
    expect(own.length).toBe(OWN_SLOTS + 1);
    expect(own.at(-1)).toMatchObject({ id: id(OWN_SLOTS), slot: own[1].slot });
  });
});

describe('on the phone', () => {
  let store: MemoryOwnStore, own: OwnSounds;
  beforeEach(async () => { store = new MemoryOwnStore(); own = await OwnSounds.open(store, () => 1000); });
  const pcm = () => Int16Array.from([1, 2, 3, 4]);

  test('saved, renamed, kept after a restart, deleted', async () => {
    const s = await own.add('  Дача,\n сверчки ', 'home', pcm());
    expect(isOwnId(s.id)).toBe(true);
    expect(s.name).toBe('Дача, сверчки');
    await own.rename(s.id, 'Веранда');
    const again = await OwnSounds.open(store);
    expect(again.list()).toEqual([{ ...s, name: 'Веранда' }]);
    expect(sourceName(s.id)).toBe('Веранда');
    expect([...(await again.pcm(s.id))!]).toEqual([1, 2, 3, 4]);
    await again.remove([s.id]);
    expect((await OwnSounds.open(store)).list()).toEqual([]);
    expect(sourceName(s.id)).toBe(DICTS.en['own.missing']);
  });
  test('a failed write leaves everything as it was', async () => {
    const s = await own.add('A', 'mic', pcm());
    store.failNext = true;
    await expect(own.add('B', 'mic', pcm())).rejects.toThrow();
    store.failNext = true;
    await expect(own.remove([s.id])).rejects.toThrow();
    expect(own.list().map(x => x.name)).toEqual(['A']);
  });

  const withOwn = (...ids: OwnId[]): Recipe => { const r = quickExample(); for (const i of ids) r.layers.push({ source: i, level: 40, on: true }); return r; };

  test('a recipe holds at most four; one that is not here stays in it, silent', () => {
    expect(ownLayers(cleanRecipe(withOwn(id(1), id(2), id(3), id(4), id(5)))).length).toBe(OWN_LAYERS);
    expect(mixOf(cleanRecipe(withOwn(id(7))))[id(7)]).toBe(0.4);
    for (const bad of ['own-', 'own-A b', 'own-<b>xxxx', 'own-../../x']) expect(cleanRecipe({ scene: 'lake', layers: [{ source: bad, level: 5, on: true }] }).layers).toEqual([]);
  });

  test('R26 · deleting takes it out of saved and changed compositions, and undo cannot bring it back', async () => {
    const repo = new MemoryRepository(), col = await Collection.open(repo, e => { throw e; });
    const a = col.create('A', withOwn(id(1), id(2))), b = col.create('B', withOwn()), c = col.create('C', withOwn());
    col.edit(b.id, r => { r.layers.push({ source: id(1), level: 9, on: true }); });
    col.edit(a.id, r => { r.layers[0].level = 1; });
    expect(col.using(id(1)).map(x => x.name)).toEqual(['A', 'B']);
    await col.dropSource(id(1));
    for (const x of [col, await Collection.open(repo)]) {
      expect(x.using(id(1))).toEqual([]);
      expect(ownLayers(x.original(a.id))).toEqual([id(2)]);
      expect(x.working(a.id).layers[0].level).toBe(1);
      expect([x.dirty(a.id), x.dirty(b.id), x.dirty(c.id)]).toEqual([true, false, false]);
      expect(x.conflicts.size).toBe(0);
    }
    col.undo(b.id);
    expect(col.using(id(1))).toEqual([]);
  });
  test('a failed write deletes nothing', async () => {
    const repo = new MemoryRepository(), col = await Collection.open(repo, e => { throw e; }), a = col.create('A', withOwn(id(1)));
    await col.flush();
    repo.failNext = true;
    await expect(col.dropSource(id(1))).rejects.toThrow();
    expect(col.using(id(1)).map(x => x.id)).toEqual([a.id]);
  });

  test('never in a link, a QR code or a file for someone else', () => {
    const shared = { name: 'A', recipe: withOwn(id(1)) }, back = readShare(shareLink(shared, 'https://x.test/'));
    expect(back.ok && ownLayers(back.shared.recipe)).toEqual([]);
    expect(back.ok && back.shared.recipe.layers.length).toBe(quickExample().layers.length);
    expect(JSON.stringify(shareFile(shared, 'cx', 't'))).not.toContain('own-');
    expect(atob(shareLink(shared, 'https://x.test/').split('#c=1.')[1].replaceAll('-', '+').replaceAll('_', '/'))).not.toContain('own-');
  });

  describe('backup', () => {
    const used = async () => {
      const col = await Collection.open(new MemoryRepository()), one = await own.add('Море', 'drop', pcm()), two = await own.add('Дом', 'home', Int16Array.from([10, 13, 10]));
      col.create('A', withOwn(one.id, two.id));
      return { col, one, two };
    };
    const open = async (file: Blob) => { const head = backupHead(new Uint8Array(await file.arrayBuffer())); return { read: readBackup(head.text, file.size - head.end), end: head.end }; };

    test('without a consent: no sound and no name in the file, and the reader is told', async () => {
      const { col } = await used(), b = makeBackup(col, defaultSettings(), 't', 1), text = await new Blob(backupParts(b)).text();
      expect(text).not.toContain('Море');
      expect(b).not.toHaveProperty('sounds');
      const { read } = await open(new Blob([text]));
      expect(read.ok && absentSounds(read.backup, () => false).length).toBe(2);
      expect(read.ok && absentSounds(read.backup, i => own.has(i)).length).toBe(0);
      expect(col.list().some(c => c.id === builtinId('lake'))).toBe(true);
    });
    test('with it: the sounds come back sample by sample, also only one of them', async () => {
      const { col, one, two } = await used(), list = own.list(), pcms = await Promise.all(list.map(async s => (await own.pcm(s.id))!));
      const file = new Blob(backupParts(makeBackup(col, defaultSettings(), 't', 1, list), pcms)), { read, end } = await open(file);
      if (!read.ok) throw new Error(read.why);
      expect(read.backup.sounds).toEqual(list);
      expect(read.unknown).toBe(0);
      const fresh = await OwnSounds.open(new MemoryOwnStore());
      await fresh.put(await backupSounds(file, end, read.backup, new Set([two.id])));
      expect([...(await fresh.pcm(two.id))!]).toEqual([10, 13, 10]);
      expect(ownSound(one.id)).toBeUndefined();
      expect(absentSounds(read.backup, i => fresh.has(i))).toEqual([]);
    });
    test('cut short, too long, or with a false length: refused whole', async () => {
      const { col } = await used(), list = own.list(), pcms = await Promise.all(list.map(async s => (await own.pcm(s.id))!));
      const b = makeBackup(col, defaultSettings(), 't', 1, list), file = new Blob(backupParts(b, pcms));
      for (const bad of [file.slice(0, file.size - 2), new Blob([file, 'xx']), new Blob(backupParts({ ...b, sounds: [{ ...list[0], bytes: 3 }] }, [])), new Blob(backupParts({ ...b, sounds: [{ ...list[0], id: 'own-<b>' as OwnId }] }, []))]) {
        const { read } = await open(bad);
        expect(read.ok ? 'ok' : read.why).toBe('damaged');
      }
    });
    test('a file laid out over several lines is still read', async () => {
      const { col } = await used();
      expect((await open(new Blob([JSON.stringify(makeBackup(col, defaultSettings(), 't', 1), null, 2)]))).read.ok).toBe(true);
    });
  });
});
