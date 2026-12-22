// T02 (R06–R08): time, season, weather and movement of a scene; the picture
// follows the sounds or is independent of them.
import { describe, expect, test } from 'vitest';
import { SOURCE_IDS } from '../src/audio/sources.ts';
import { SCENE_IDS } from '../src/model/recipe.ts';
import { cleanSettings, LANGS } from '../src/model/settings.ts';
import { cleanLook, defaultLook, envOf, fromSounds, MOTIONS, motionOf, seasonAt, SEASONS, timeAt, TIMES, WEATHERS, type Env } from '../src/model/surroundings.ts';
import { DICTS } from '../src/ui/i18n.ts';
import { scenePicture, sceneStage } from '../src/ui/scene.ts';

const at = (h: number, m = 0) => new Date(2026, 11, 21, h, m);
const count = (s: string, part: string) => s.split(part).length - 1;

describe('T02 · R07 · time and season', () => {
  test('the hour of the device', () => {
    expect([4, 5, 9, 10, 17, 18, 21, 22, 0].map(h => timeAt(at(h, 59)))).toEqual(['night', 'morning', 'morning', 'day', 'day', 'evening', 'evening', 'night', 'night']);
  });

  test('the season of the calendar, the other way round in the south', () => {
    const year = (zone: string) => Array.from({ length: 12 }, (_, m) => seasonAt(new Date(2026, m, 15), zone));
    const north = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
    expect(year('Europe/Kyiv')).toEqual(north);
    for (const zone of ['Australia/Sydney', 'Pacific/Auckland', 'America/Argentina/Buenos_Aires']) expect(year(zone)).toEqual([...north.slice(6), ...north.slice(0, 6)]);
  });

  test('a choice by hand stands against the clock', () => {
    const e = envOf({ ...defaultLook(), time: 'morning', season: 'summer' }, [], at(23), 'Europe/Kyiv');
    expect([e.time, e.season]).toEqual(['morning', 'summer']);
    const auto = envOf(defaultLook(), [], at(23), 'Europe/Kyiv');
    expect([auto.time, auto.season]).toEqual(['night', 'winter']);
  });
});

describe('T02 · R08 · the picture and the sounds', () => {
  test('rain, thunder, wind, birds, crickets and fire are seen', () => {
    expect(fromSounds([])).toEqual({ weather: 'clear', extras: { storm: false, wind: false, birds: false, fireflies: false, fire: false } });
    expect(fromSounds(['rain', 'thunder'])).toMatchObject({ weather: 'rain', extras: { storm: true } });
    expect(fromSounds(['thunder']).weather).toBe('clouds');
    expect(fromSounds(['wind', 'birds', 'crickets', 'fire']).extras).toEqual({ storm: false, wind: true, birds: true, fireflies: true, fire: true });
  });

  test('weather by hand: no sound changes the picture', () => {
    for (const weather of WEATHERS) {
      const look = { ...defaultLook(), weather }, none = envOf(look, [], at(12));
      expect(none.weather).toBe(weather);
      expect(envOf(look, SOURCE_IDS, at(12))).toEqual(none);
    }
  });
});

describe('T02 · R06 · movement', () => {
  test('calm at first, still where the system asks for it, a choice wins', () => {
    expect([motionOf(defaultLook(), false), motionOf(defaultLook(), true)]).toEqual(['calm', 'still']);
    for (const motion of MOTIONS) expect(motionOf({ ...defaultLook(), motion }, true)).toBe(motion);
  });
});

describe('T02 · storage', () => {
  test('a choice survives, damage falls back to the start', () => {
    const look = { time: 'evening', season: 'winter', weather: 'fog', motion: 'lively' } as const;
    expect(cleanSettings(JSON.parse(JSON.stringify({ look }))).look).toEqual(look);
    expect(cleanSettings({}).look).toEqual(defaultLook());
    expect(cleanLook({ time: 'noon', season: 4, weather: null, motion: 'still' })).toEqual({ ...defaultLook(), motion: 'still' });
  });
});

describe('T02 · pictures', () => {
  const extras = [{}, fromSounds(SOURCE_IDS).extras];
  const every = function* (): Generator<Env> {
    for (const time of TIMES) for (const season of SEASONS) for (const weather of WEATHERS) for (const x of extras) yield { time, season, weather, extras: x };
  };

  test.each(SCENE_IDS)('%s: every surrounding draws', scene => {
    const seen = new Set<string>();
    for (const e of every()) {
      const s = sceneStage(scene, e, 'calm');
      expect(s).not.toMatch(/NaN|undefined|null|Infinity/);
      for (const tag of ['svg', 'div', 'g', 'i']) expect(count(s, `<${tag} `) + count(s, `<${tag}>`)).toBe(count(s, `</${tag}>`));
      // Every gradient that is used is there.
      for (const [, id] of s.matchAll(/url\(#(\w+)\)/g)) expect(s).toContain(`id="${id}"`);
      seen.add(s.replace(/\be\d+(?=[a-z])/g, 'e'));
    }
    expect(seen.size).toBeGreaterThan(TIMES.length * SEASONS.length * WEATHERS.length * 0.9);
  });

  test('rain brings rain and drops, snow brings snow; indoors no drops', () => {
    const e = (weather: Env['weather']): Env => ({ time: 'day', season: 'summer', weather, extras: {} });
    expect(count(sceneStage('lake', e('rain'), 'calm'), 'lay rain')).toBe(2);
    expect(count(sceneStage('lake', e('snow'), 'calm'), 'lay snow')).toBe(2);
    expect(sceneStage('lake', e('clear'), 'calm')).not.toMatch(/lay (rain|snow|fog|clouds)/);
    expect(count(sceneStage('fireplace', e('rain'), 'calm'), '<div class="lay">')).toBe(0);
  });

  test('two pictures on one page do not share gradients', () => {
    const ids = (s: string) => [...s.matchAll(/ id="(\w+)"/g)].map(m => m[1]);
    const a = ids(scenePicture('lake', 'day', 'summer')), b = ids(scenePicture('lake', 'day', 'summer'));
    expect(a.length).toBeGreaterThan(0);
    expect(a.filter(x => b.includes(x))).toEqual([]);
  });
});

test('T02 · texts: no empty name of a choice in any language', () => {
  for (const l of LANGS) for (const k of ['dock.scene', 'look.sounds', 'look.follows', 'look.free', 'look.reduced', ...TIMES.map(x => 'time.' + x), ...SEASONS.map(x => 'season.' + x), ...WEATHERS.map(x => 'weather.' + x), ...MOTIONS.map(x => 'motion.' + x)]) {
    expect((DICTS[l] as Record<string, string>)[k], l + ' ' + k).toBeTruthy();
  }
});
