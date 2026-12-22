// T05 · R17: a composition in a link, a QR code and a file.
import jsQR from 'jsqr';
import { describe, expect, test } from 'vitest';
import { drawnPath, MOVES, type Place, type Point } from '../src/audio/space.ts';
import { SOURCE_IDS } from '../src/audio/sources.ts';
import { chosen, planRestore, readBackup } from '../src/model/backup.ts';
import { Collection } from '../src/model/collection.ts';
import { cleanRecipe, SCENE_IDS, type Recipe } from '../src/model/recipe.ts';
import { MemoryRepository } from '../src/model/repository.ts';
import { quickExample, sceneRecipe } from '../src/model/scenes.ts';
import { encodeShare, readShare, shareFile, shareLink, type Shared } from '../src/model/share.ts';
import { qrSvg } from '../src/ui/qr.ts';

const BASE = 'https://relax.example.org/app/?speed=60#old';
const through = (s: Shared) => { const r = readShare(shareLink(s, BASE)); if (!r.ok) throw new Error(r.why); return r; };
const wave: Point[] = Array.from({ length: 30 }, (_, i) => [-0.8 + i * 0.055, 0.5 * Math.sin(i / 4)]);
const drawn = (): Place => ({ move: 'draw', at: null, speed: 70, path: drawnPath(wave)!.path });

/** Every sound, every kind of movement. */
const full = (): Recipe => cleanRecipe({
  scene: 'cabin', dynamics: 'lively',
  layers: SOURCE_IDS.map((source, i) => ({ source, level: i * 7 % 101, on: i % 3 !== 0, every: i % 2 ? [60, 300] : i % 4, place: MOVES[i % MOVES.length] === 'draw' ? drawn() : { move: MOVES[i % MOVES.length], at: [0.6, -0.4], speed: i * 5 } })),
  timer: { minutes: 480, attack: 30, fade: 1800, fadeType: 'fast', nature: false },
});

describe('T05 · R17 · the link', () => {
  test('every scene, a rich mix and any name come out as they went in', () => {
    for (const recipe of [...SCENE_IDS.map(sceneRecipe), quickExample(), full(), { ...quickExample(), layers: [] }]) for (const name of ['A', 'Мой «вечер» 🌙 <b>&#', '日本 #c=1.xx']) {
      const r = through({ name, recipe });
      expect(r.shared.name).toBe(name);
      expect(r.shared.recipe).toEqual(cleanRecipe(recipe));
      expect(r.unknown).toBe(0);
    }
  });

  test('everything is after «#»: the server is told nothing', () => {
    const u = new URL(shareLink({ name: 'Мой вечер', recipe: quickExample() }, BASE));
    expect([u.origin, u.pathname, u.search]).toEqual(['https://relax.example.org', '/app/', '']);
    expect(u.hash).toMatch(/^#c=1\.[\w-]+$/);
  });

  test('only what the app ships: a personal sound, a path of the phone or other fields never get in', () => {
    const recipe = { ...quickExample(), note: 'secret', photo: 'file:///private/me.jpg' } as unknown as Recipe;
    recipe.layers = [...recipe.layers, { source: 'own:secret-voice' as never, level: 50, on: true }, { source: 'owl', level: 5, on: true, file: 'secret.m4a' } as never];
    const text = Buffer.from(encodeShare({ name: 'x', recipe }).slice(2), 'base64url').toString();
    expect(text).not.toMatch(/secret|private|own:/);
    expect(JSON.parse(text)[2].map((l: unknown[]) => l[0])).toEqual(['rain', 'owl']);
  });

  test('found inside a whole message', () => {
    const link = shareLink({ name: 'A', recipe: quickExample() }, BASE);
    expect(readShare(`Послушай перед сном:\n${link}\nСпокойной ночи!`)).toMatchObject({ ok: true, shared: { name: 'A' } });
  });

  test('cut, changed, newer and foreign links are told apart', () => {
    const link = shareLink({ name: 'A', recipe: full() }, BASE), why = (s: string) => { const r = readShare(s); return r.ok ? 'ok' : r.why; };
    for (const part of [0.3, 0.6, 0.95]) expect(why(link.slice(0, Math.floor(link.length * part)))).toBe('damaged');
    expect(why(link.replace('#c=1.', '#c=2.'))).toBe('newer');
    for (const s of ['', 'hello', 'https://example.org/', link.replace('#c=', '#d='), 'x'.repeat(30_000)]) expect(why(s)).toBe('none');
    const raw = (x: unknown) => '#c=1.' + Buffer.from(JSON.stringify(x)).toString('base64url');
    for (const x of [null, 5, {}, [], ['a', 'moon', []], ['a', 'lake', {}], ['a', 'lake', Array(200).fill(['rain', 1, 1])]]) expect(why(raw(x))).toBe('damaged');
  });

  test('strange values stay in bounds, unknown sounds are counted', () => {
    const raw = '#c=1.' + Buffer.from(JSON.stringify([7, 'lake', [['whale', 50, 1], ['rain', 1e9, 1, null, ['draw', null, 50, [1, 2, 'x']]], null], [1e9, -5, 'x', 'y', 1], 'loud'])).toString('base64url');
    const r = readShare(raw);
    expect(r).toMatchObject({ ok: true, unknown: 2, shared: { name: '…', recipe: { layers: [{ source: 'rain', level: 100 }], timer: { minutes: 60, attack: 10, fade: 'auto', fadeType: 'soft' }, dynamics: 'natural' } } });
  });
});

/** Reads the code as a camera would: from the drawn picture. */
function camera(svg: string, scale = 4): string | undefined {
  const w = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]), n = w * scale, px = new Uint8ClampedArray(n * n * 4).fill(255);
  for (const m of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    const [x, y, len] = [+m[1], +m[2], +m[3]];
    for (let b = y * scale; b < (y + 1) * scale; b++) for (let a = x * scale; a < (x + len) * scale; a++) px.fill(0, (b * n + a) * 4, (b * n + a) * 4 + 3);
  }
  return jsQR(px, n, n)?.data;
}

describe('T05 · R17 · the QR code', () => {
  test('a camera reads the same link', () => {
    const drawnMix = { ...quickExample(), layers: [{ source: 'rain' as const, level: 40, on: true, place: drawn() }] };
    for (const recipe of [...SCENE_IDS.map(sceneRecipe), quickExample(), drawnMix]) {
      const link = shareLink({ name: 'Мой вечер у озера', recipe }, BASE), svg = qrSvg(link);
      expect(svg).not.toBeNull();
      expect(camera(svg!)).toBe(link);
    }
  });
  test('too much for a readable code: none is drawn', () => {
    expect(qrSvg(shareLink({ name: 'A', recipe: full() }, BASE))).toBeNull();
  });
});

describe('T05 · R17 · the file', () => {
  test('one composition, no settings; opens like a backup and takes no place of a scene', async () => {
    const text = JSON.stringify(shareFile({ name: 'Озеро', recipe: full() }, 'c1', 'test')), r = readBackup(text);
    if (!r.ok) throw new Error(r.why);
    expect(r.backup.settings).toEqual({});
    const col = await Collection.open(new MemoryRepository());
    const plan = planRestore(r.backup, col, { scene: x => x, copy: x => x + '*' }, () => 'n');
    expect(plan.map(p => [p.kind, p.name])).toEqual([['new', 'Озеро']]);
    await col.restore(chosen(plan));
    expect(col.original('c1')).toEqual(full());
    expect(col.list().length).toBe(7);
  });
});
