// The scene on the screen (R06–R08): a photorealistic picture of one place in
// eight states (four seasons, day and night) under light layers of weather and
// life. The layers only move or fade, so the phone does not redraw them.
// Pictures: docs/ASSETS.md. Every state of a place has the same frame, so one
// melts into another without a jump.

import type { SceneId } from '../model/recipe.ts';
import type { Env, Motion, Season, Time } from '../model/surroundings.ts';

const FILES = import.meta.glob('../assets/scenes/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const picture = (scene: SceneId, season: Season, light: 'day' | 'night'): string =>
  FILES[`../assets/scenes/${scene === 'fireplace' ? 'fireplace' : `${scene}-${season}-${light}`}.webp`];

/** The files behind a view: dusk is the night of the place laid over its day. */
export function pictures(scene: SceneId, time: Time, season: Season): string[] {
  if (scene === 'fireplace') return [picture(scene, season, 'night')];
  if (time === 'evening') return [picture(scene, season, 'day'), picture(scene, season, 'night')];
  return [picture(scene, season, time === 'night' ? 'night' : 'day')];
}

/** Units of the stage: a full phone screen. */
const W = 390, H = 844;
const rnd = (seed: number) => { let s = seed; return () => (s = s * 16807 % 2147483647) / 2147483647; };
const f = (x: number) => x.toFixed(1);
const many = (n: number, one: (i: number) => string) => Array.from({ length: n }, (_, i) => one(i)).join('');
const tile = (w: number, h: number, body: string) =>
  `url('data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)}')`;

function rainTile(n: number, len: number, seed: number): string {
  const r = rnd(seed);
  return tile(130, 260, `<g stroke="#dbe9f2" stroke-width="1.1" stroke-linecap="round">${many(n, () => {
    const x = 14 + r() * 112, y = r() * (256 - len);
    return `<path opacity="${(0.35 + r() * 0.5).toFixed(2)}" d="M${f(x)} ${f(y)}l-${f(len / 8)} ${len}"/>`;
  })}</g>`);
}

function snowTile(n: number, size: number, seed: number): string {
  const r = rnd(seed);
  return tile(180, 180, many(n, () =>
    `<circle cx="${f(6 + r() * 168)}" cy="${f(6 + r() * 168)}" r="${f(size * (0.6 + r() * 0.7))}" fill="#fff" opacity="${(0.5 + r() * 0.5).toFixed(2)}"/>`));
}

const RAIN = `<div class="lay rain far" style="background-image:${rainTile(12, 20, 3)}"></div><div class="lay rain" style="background-image:${rainTile(7, 34, 9)}"></div>`;
const SNOW = `<div class="lay snow far" style="background-image:${snowTile(12, 1.3, 3)}"></div><div class="lay snow" style="background-image:${snowTile(6, 2.3, 8)}"></div>`;

/** Drops on the glass. */
const DROPS = (() => {
  const r = rnd(77);
  return `<div class="lay drops"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${many(34, () => {
    const x = r() * W, y = r() * H, q = 1.6 + r() * 3.4;
    return `<g transform="translate(${f(x)} ${f(y)})"><ellipse rx="${f(q)}" ry="${f(q * 1.25)}" fill="#eaf5fb" opacity=".16"/>` +
      `<ellipse cx="${f(-q * 0.3)}" cy="${f(-q * 0.45)}" rx="${f(q * 0.35)}" ry="${f(q * 0.3)}" fill="#fff" opacity=".6"/>` +
      `<path d="M${f(-q * 0.8)} ${f(q * 0.5)}Q0 ${f(q * 1.5)} ${f(q * 0.8)} ${f(q * 0.5)}" stroke="#fff" stroke-width=".7" opacity=".45" fill="none"/></g>`;
  })}</svg></div>`;
})();

/** Light on the water: soft streaks, in the water of the place (top and bottom, %). */
const WATER: Partial<Record<SceneId, [number, number]>> = { lake: [52, 74], ocean: [37, 45], stream: [55, 72] };
const GLINT = (() => {
  const r = rnd(31);
  return tile(390, 180, `<defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>${many(16, () =>
    `<ellipse cx="${f(30 + r() * 330)}" cy="${f(6 + r() * 168)}" rx="${f(24 + r() * 46)}" ry="${f(0.8 + r() * 0.9)}" fill="url(#g)" opacity="${(0.25 + r() * 0.45).toFixed(2)}"/>`)}`);
})();
/** Where fireflies live: left, right, top, bottom of the grass and bushes, %. */
const GRASS: Partial<Record<SceneId, [number, number, number, number]>> = { lake: [2, 96, 40, 50], ocean: [0, 30, 27, 36], stream: [2, 94, 30, 52], cabin: [4, 92, 56, 90], meadow: [4, 94, 54, 92] };
/** Birds cross an open sky only. */
const SKY: readonly SceneId[] = ['lake', 'ocean', 'meadow'];

const MIST: Record<Time, string> = { morning: '#c9c3c2', day: '#c3ccd1', evening: '#7d6f80', night: '#2b3d51' };
const DULL = { clear: 0, clouds: 0.6, rain: 0.8, snow: 0.6, fog: 0.8 } as const;
/** Colour of the hour, multiplied into the picture taken by day. */
const HOUR: Partial<Record<Time, string>> = { morning: 'linear-gradient(#f0dcd6,#ffe6cf 42%,#ecdcd2)', evening: 'linear-gradient(#a48fb8,#ffb88f 40%,#b48f98)' };
const LEAVES: Partial<Record<Season, string[]>> = { spring: ['#f0d3dc'], autumn: ['#c9862f', '#a9501f', '#a87a2a'] };

/** The picture sways slowly; by the wall clock, so that two layers that melt into each other stay in step. */
const SWAY = 120;

export function sceneStage(scene: SceneId, e: Env, motion: Motion, now = Date.now()): string {
  const inside = scene === 'fireplace', x = e.extras, dark = e.time === 'night', files = pictures(scene, e.time, e.season);
  const at = `--at:-${(now / 1000 % SWAY).toFixed(1)}s`;
  // Indoors there is only the fire.
  if (inside) return `<div class="stage m-${motion}" style="${at}"><div class="world"><div class="photo" style="background-image:url('${files[0]}')"></div>${x.fire === false ? '' : '<div class="glow"></div>'}</div></div>`;

  // One flat element: painted once, whatever the light.
  const dull = x.storm ? 1 : DULL[e.weather], flat = (c: string) => `linear-gradient(${c},${c})`, hour = HOUR[e.time];
  const coats: [string, string][] = [];
  if (dull) coats.push([flat(`rgba(12,18,26,${(dull * 0.24).toFixed(2)})`), 'normal'], [flat(`rgba(128,128,128,${(dull * 0.5).toFixed(2)})`), 'saturation']);
  if (hour) coats.push([hour, 'multiply']);
  coats.push([`url('${files[0]}')`, 'normal']);
  const photo = `<div class="photo" style="background-image:${coats.map(c => c[0]).join()};background-blend-mode:${coats.map(c => c[1]).join()}"></div>` +
    (files[1] ? `<div class="photo dusk" style="background-image:url('${files[1]}')"></div>` : '');

  const water = WATER[scene], grass = GRASS[scene], leaf = LEAVES[e.season];
  const glint = water ? `<div class="glint${dark ? ' dim' : ''}" style="top:${water[0]}%;height:${water[1] - water[0]}%;background-image:${GLINT}"></div>` : '';
  const smoke = scene === 'cabin' && x.fire ? many(4, i => `<i class="smoke" style="animation-delay:-${i * 2.5}s"></i>`) : '';
  const flies = grass && x.fireflies && e.season !== 'winter' && (dark || e.time === 'evening') ? many(12, i =>
    `<i class="fly" style="left:${f(grass[0] + (i * 37 % 100) / 100 * (grass[1] - grass[0]))}%;top:${f(grass[2] + (i * 23 % 60) / 60 * (grass[3] - grass[2]))}%;animation-delay:-${f((i * 1.7) % 9)}s"></i>`) : '';
  const birds = x.birds && !dark && SKY.includes(scene) && e.weather !== 'snow' ? `<div class="flock">${many(3, i =>
    `<i style="left:${i * 26}px;top:${[0, 13, 5][i]}px"><svg viewBox="0 0 20 8" aria-hidden="true" focusable="false"><path d="M1 2Q6 0 10 6Q14 0 19 2" fill="none" stroke="#28323a" stroke-width="1.8" stroke-linecap="round"/></svg></i>`)}</div>` : '';
  const mist = dull || x.wind ? `<div class="haze${x.wind ? ' fast' : ''}" style="--t:${MIST[e.time]};opacity:${dull ? 0.55 : 0.3}"></div>` : '';
  const fog = e.weather === 'fog' ? `<div class="lay fog" style="--t:${MIST[e.time]}"></div><div class="lay fog two" style="--t:${MIST[e.time]}"></div>` : '';
  // Leaves in autumn, petals in spring.
  const falling = leaf && e.weather !== 'rain' && (x.wind || motion === 'lively') ? many(x.wind ? 12 : 7, i =>
    `<i class="leaf ${e.season}" style="left:${10 + (i * 41) % 105}%;--c:${leaf[i % leaf.length]};animation-delay:-${f((i * 3.1) % 19)}s"></i>`) : '';
  const weather = e.weather === 'rain' ? RAIN + DROPS : e.weather === 'snow' ? SNOW : '';
  return `<div class="stage m-${motion}" style="${at}"><div class="world">${photo}${glint}${smoke}${flies}</div>${birds}${mist}${fog}${falling}${weather}</div>`;
}

/** A still picture without weather: tiles, cards and the night clock. Redrawn with its screen, so it must not blink. */
export function scenePicture(scene: SceneId, time: Time, season: Season, cls = 'art'): string {
  const src = pictures(scene, time === 'evening' ? 'night' : time, season)[0];
  return `<img class="${cls}" src="${src}" alt="" decoding="sync" draggable="false">`;
}

/** Ready to be shown without a flash; a missing file only leaves the place dark. */
export const ready = (files: string[]): Promise<unknown> => Promise.all(files.map(src => {
  const i = new Image();
  i.src = src;
  return i.decode().catch(() => {});
}));
