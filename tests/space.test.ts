// T15, T21 · R43, R44: the map of sounds.
import { describe, expect, test } from 'vitest';
import { EngineCore } from '../src/audio/core.ts';
import { makePlan } from '../src/audio/envelope.ts';
import { RATE, seeded } from '../src/audio/nature.ts';
import { silentMix, type MixLevels } from '../src/audio/protocol.ts';
import { EVERY_AUTO } from '../src/audio/episodes.ts';
import { SOURCE_IDS, type SourceId } from '../src/audio/sources.ts';
import {
  along, cleanPlace, defaultPlace, drawnPath, goesBack, INNER, isAround, kindOf, loudAt, movesItself, MOVES, OUTER, periodOf, PHASE, phaseNear, placeAt, ROUTES, shiftPath, spread,
  type Place, type Places, type Point,
} from '../src/audio/space.ts';
import { cleanRecipe, cloneRecipe, placesOf, sameRecipe } from '../src/model/recipe.ts';
import { calls, fan, forest } from './helpers.ts';

const still = (x: number, y: number): Place => ({ move: 'still', at: [x, y], speed: 50 });
const point = (id: SourceId, p: Place, phase: number): Point => { const o: [number, number] = [0, 0]; placeAt(id, p, phase, o); return o; };
function engine(mix: Partial<MixLevels>, places?: Places): EngineCore {
  const c = new EngineCore(seeded(3), forest(), 11);
  c.setLoop('fan', fan());
  for (const id of ['birds', 'owl'] as const) c.setCalls(id, calls(id));
  if (places) c.setPlaces(places);
  c.start(1, makePlan(3600), { ...silentMix(), ...mix }, 1);
  return c;
}
function render(c: EngineCore, seconds: number): [Float32Array, Float32Array] {
  const n = Math.round(RATE * seconds), l = new Float32Array(n), r = new Float32Array(n);
  c.render(l, r, n);
  return [l, r];
}
const db = (x: Float32Array) => 10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-15);
const power = (id: SourceId, p: Place) => { const c = engine({ [id]: 0.5 }, { [id]: p }); render(c, 12); const [l, r] = render(c, 14); return { l: db(l), r: db(r), both: 10 * Math.log10(10 ** (db(l) / 10) + 10 ** (db(r) / 10)) }; };

describe('paths', () => {
  test('only birds, owl, wind and thunder move by themselves; rain has no path (T21)', () => {
    expect(SOURCE_IDS.filter(movesItself).sort()).toEqual(['birds', 'owl', 'thunder', 'wind']);
    expect(kindOf('rain', defaultPlace('rain'))).toBeNull();
    expect(isAround('rain', defaultPlace('rain'))).toBe(true);
  });
  test('every path stays inside the map and has no jumps, also where it turns', () => {
    for (const id of ['rain', 'wind', 'birds', 'owl', 'thunder'] as const) for (const move of MOVES) for (const at of [[-0.8, 0.1], [0.2, 0.5], [0, -0.9]] as Point[]) {
      if (move === 'draw' || (move === 'auto' && !movesItself(id))) continue;
      const p: Place = { move, at, speed: 50 }, steps = 4000;
      let last = point(id, p, 0);
      for (let i = 1; i <= steps; i++) {
        const q = point(id, p, (i % steps) / steps);
        expect(Math.hypot(...q)).toBeLessThanOrEqual(OUTER + 1e-9);
        expect(Math.hypot(q[0] - last[0], q[1] - last[1])).toBeLessThan(0.012);
        last = q;
      }
    }
  });
  test('closer and away; there and back', () => {
    const r = (move: 'near' | 'far', u: number) => Math.hypot(...point('rain', { move, at: [0.5, 0.5], speed: 50 }, u));
    expect(r('near', 0)).toBeGreaterThan(r('near', 0.5));
    expect(r('far', 0)).toBeLessThan(r('far', 0.5));
    const arc: Place = { move: 'arc', at: [0, -0.7], speed: 50 };
    expect(goesBack('rain', arc, 0.3)).toBe(false);
    expect(goesBack('rain', arc, 0.7)).toBe(true);
    expect(point('rain', arc, 0.3)[0]).toBeCloseTo(point('rain', arc, 0.7)[0], 6);
    expect(goesBack('rain', { ...arc, move: 'circle' }, 0.7)).toBe(false);
  });
  test('the owl sits most of the time; thunder never comes close (R53)', () => {
    const own = defaultPlace('owl');
    let sits = 0;
    for (let i = 0; i < 1000; i++) if (along('owl', own, i / 1000) === along('owl', own, (i + 1) / 1000 % 1)) sits++;
    expect(sits).toBeGreaterThan(800);
    for (let i = 0; i < 100; i++) expect(Math.hypot(...point('thunder', defaultPlace('thunder'), i / 100))).toBeGreaterThan(0.61);
  });
  test('speed: two minutes to a quarter of a minute', () => {
    const s = (speed: number) => periodOf('birds', { ...defaultPlace('birds'), speed });
    expect([s(0), s(50), s(100)]).toEqual([120, 42, 15]);
  });
  test('after a drag the path goes on from the finger, in the same direction', () => {
    for (const move of ROUTES) for (const phase of [0.2, 0.7]) {
      const to: Point = [0.45, -0.55], p: Place = { move, at: to, speed: 50 };
      const u = phaseNear('rain', p, to, phase), q = point('rain', p, u);
      expect(Math.hypot(q[0] - to[0], q[1] - to[1])).toBeLessThan(0.03);
      expect(goesBack('rain', p, u)).toBe(goesBack('rain', p, phase));
    }
  });
  test('drawn: even steps, a closed ring goes round, a dot is nothing', () => {
    const line = Array.from({ length: 40 }, (_, i): Point => [-0.7 + 1.4 * (i / 39) ** 2, 0.3 * Math.sin(i / 5)]);
    const d = drawnPath(line)!;
    expect(d.loop).toBe(false);
    const steps = d.path.slice(1).map((p, i) => Math.hypot(p[0] - d.path[i][0], p[1] - d.path[i][1]));
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(2.5);
    const ring = drawnPath(Array.from({ length: 60 }, (_, i): Point => [0.6 * Math.cos(i / 9.6), 0.6 * Math.sin(i / 9.6)]))!;
    expect(ring.loop).toBe(true);
    expect(drawnPath([[0, 0], [0.01, 0], [0.02, 0]])).toBeNull();
    const far = shiftPath(d.path, [0.9, 0]);
    expect(Math.max(...far.map(p => Math.hypot(...p)))).toBeLessThanOrEqual(OUTER + 1e-6);
    expect(far[10][0] - far[0][0]).toBeCloseTo(d.path[10][0] - d.path[0][0], 9);
  });
});

describe('T15 · sound of a place', () => {
  test('left, middle and right; as loud on each side for every kind of sound', () => {
    for (const id of ['rain', 'ocean', 'forest', 'fire', 'stream', 'fan'] as const) {
      const [left, front, right] = [power(id, still(-0.7, 0)), power(id, still(0, -0.7)), power(id, still(0.7, 0))];
      expect(left.l - left.r, id).toBeGreaterThan(5);
      expect(right.r - right.l, id).toBeGreaterThan(5);
      expect(Math.abs(front.l - front.r), id).toBeLessThan(1);
      expect(Math.abs(left.both - front.both), id).toBeLessThan(0.7);
      expect(Math.abs(right.both - front.both), id).toBeLessThan(0.7);
    }
  });
  test('farther is quieter, also in mono', () => {
    const near = power('rain', still(0, -0.5)).both, far = power('rain', still(0, -0.93)).both;
    expect(near - far).toBeGreaterThan(5);
    expect(near - far).toBeCloseTo(20 * Math.log10(loudAt(0.5) / loudAt(0.93)), 1);
  });
  test('around: bit for bit the sound without a map', () => {
    const mix = { rain: 0.5, forest: 1, ocean: 0.3, fire: 0.4, stream: 0.3 };
    const places = placesOf(cleanRecipe({ scene: 'lake', layers: Object.keys(mix).map(source => ({ source, level: 50 })) }));
    expect(render(engine(mix, places), 15)).toEqual(render(engine(mix), 15));
  });
  test('one sound moved: the others stay as they were', () => {
    const a = render(engine({ rain: 0.5, fire: 0.5 }, { rain: defaultPlace('rain') }), 14), b = render(engine({ rain: 0.5, fire: 0.5 }, { rain: still(-0.93, 0) }), 14);
    // Without rain the difference is rain alone: fire is the same in both.
    const only = render(engine({ rain: 0.5 }), 14), diff = db(a[1].map((x, i) => x - b[1][i]).slice(RATE * 11));
    expect(Math.abs(diff - db(only[1].slice(RATE * 11)))).toBeLessThan(1.5);
  });
  test('the engine and the map read one phase: the sound is where the icon is', () => {
    const p: Place = { move: 'pass', at: [0, -0.5], speed: 100 }, c = engine({ rain: 0.5 }, { rain: p });
    render(c, 10);
    for (let k = 0; k < 14; k++) {
      const [l, r] = render(c, 1), x = point('rain', p, c.status().phases[SOURCE_IDS.indexOf('rain')])[0];
      if (Math.abs(x) > 0.25) expect(Math.sign(db(r) - db(l))).toBe(Math.sign(x));
    }
  });
  test('each its own pace: one does not move the other (T21)', () => {
    const phases = (speed: number) => { const c = engine({ wind: 0.4, birds: 0.4 }, { wind: { ...defaultPlace('wind'), speed }, birds: defaultPlace('birds') }); render(c, 6); return c.status().phases; };
    const a = phases(20), b = phases(90), W = SOURCE_IDS.indexOf('wind'), B = SOURCE_IDS.indexOf('birds');
    expect(a[B]).toBe(b[B]);
    expect(b[W]).toBeGreaterThan(a[W]);
    expect(a[B]).toBeCloseTo(PHASE + 6 / 42, 2);
    expect(a[SOURCE_IDS.indexOf('rain')]).toBe(PHASE);
  });
  test('a pause stops the movement', () => {
    const c = engine({ wind: 0.4 }, { wind: defaultPlace('wind') });
    render(c, 2);
    c.pause();
    render(c, 1);
    const at = c.status().phases;
    render(c, 5);
    expect(c.status().phases).toEqual(at);
  });
  test('dragged from side to side: no clicks', () => {
    const c = engine({ brown: 0.6 }, { brown: still(-0.9, 0) }), plain = engine({ brown: 0.6 });
    render(c, 12); render(plain, 12);
    c.hold('brown', [0.9, 0]);
    const step = (x: Float32Array) => { let m = 0; for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };
    const [l, r] = render(c, 1), limit = Math.max(...render(plain, 1).map(step)) * 1.6;
    expect(step(l)).toBeLessThan(limit);
    expect(step(r)).toBeLessThan(limit);
    c.hold('brown', null);
    const [back] = render(c, 1);
    expect(db(back.slice(RATE / 2))).toBeGreaterThan(db(l.slice(RATE / 2)) + 5);
  });
  test('birds and owl on the map have their side from it', () => {
    const c = engine({ birds: 0.5 }, { birds: still(-0.9, 0) });
    c.setGaps({ ...EVERY_AUTO, birds: [2, 3] });
    const [l, r] = render(c, 40);
    expect(db(l)).toBeGreaterThan(db(r) + 10);
  });
  test('by themselves they are about as loud as chosen by ear', () => {
    const c = engine({ wind: 0.5 }, { wind: defaultPlace('wind') }), plain = engine({ wind: 0.5 });
    render(c, 12); render(plain, 12);
    const both = (e: EngineCore) => { const [l, r] = render(e, 42); return 10 * Math.log10(10 ** (db(l) / 10) + 10 ** (db(r) / 10)); };
    expect(Math.abs(both(c) - both(plain))).toBeLessThan(2.5);
  });
  test('gains: nothing louder than close by', () => {
    const g = new Float64Array(4);
    for (let x = -0.93; x < 0.93; x += 0.05) {
      spread('stream', false, x, 0.1, g, 0);
      expect(Math.max(...g)).toBeLessThanOrEqual(1);
    }
    expect(loudAt(INNER)).toBe(1);
  });
});

describe('stored places', () => {
  test('own way is not stored; old and damaged records are safe', () => {
    for (const id of SOURCE_IDS) expect(cleanPlace(id, defaultPlace(id))).toBeUndefined();
    for (const bad of [null, 5, {}, { move: 'fly' }, { move: 'draw', path: [[0, 0]] }, { move: 'draw', path: [[0, 0], [NaN, 1]] }]) expect(cleanPlace('rain', bad)).toBeUndefined();
    expect(cleanPlace('rain', { move: 'still', at: [5, 0], speed: 900 })).toEqual({ move: 'still', at: [OUTER, 0], speed: 100 });
    expect(cleanPlace('rain', { move: 'auto', at: [0.6, 0] })!.move).toBe('still');
    const old = cleanRecipe({ scene: 'meadow', layers: [{ source: 'wind', level: 20 }] });
    expect(old.layers[0].place).toBeUndefined();
    expect(placesOf(old).wind!.move).toBe('auto');
  });
  test('kept with the composition, through a save; the order of fields does not count', () => {
    const place = cleanPlace('owl', { move: 'draw', at: null, speed: 70, path: drawnPath([[-0.7, 0], [0, -0.5], [0.7, 0]])!.path })!;
    const r = cleanRecipe({ scene: 'lake', layers: [{ source: 'owl', level: 50, every: 2, place }] });
    expect(r.layers[0].place).toEqual(place);
    expect(cleanRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r);
    const other = cloneRecipe(r), l = other.layers[0];
    delete l.every;
    expect(sameRecipe(r, other)).toBe(false);
    l.every = 2;
    expect(sameRecipe(r, other)).toBe(true);
  });
});
