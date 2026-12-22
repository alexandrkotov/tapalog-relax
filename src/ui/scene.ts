// The scene on the screen (R06–R08): a still picture with light layers of
// weather and life. The layers are ready-made pictures that only move or fade,
// so the phone does not redraw them.

import type { SceneId } from '../model/recipe.ts';
import type { Env, Motion, Season, Time } from '../model/surroundings.ts';
import { drawn, drawnStill } from './drawn.ts';
import { cover, f, GREY, H, HAZE, LEAF, mix, painter, rnd, W } from './light.ts';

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
  return `<div class="lay"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${many(34, () => {
    const x = r() * W, y = r() * H, q = 1.6 + r() * 3.4;
    return `<g transform="translate(${f(x)} ${f(y)})"><ellipse rx="${f(q)}" ry="${f(q * 1.25)}" fill="#eaf5fb" opacity=".16"/>` +
      `<ellipse cx="${f(-q * 0.3)}" cy="${f(-q * 0.45)}" rx="${f(q * 0.35)}" ry="${f(q * 0.3)}" fill="#fff" opacity=".6"/>` +
      `<path d="M${f(-q * 0.8)} ${f(q * 0.5)}Q0 ${f(q * 1.5)} ${f(q * 0.8)} ${f(q * 0.5)}" stroke="#fff" stroke-width=".7" opacity=".45" fill="none"/></g>`;
  })}</svg></div>`;
})();

const PUFF = [[0, 0, 120, 20], [-44, -10, 58, 22], [24, -16, 66, 28], [70, -4, 60, 18]];
function cloudArt(tone: string, n: number, id: string): string {
  const r = rnd(5);
  return `<svg viewBox="0 0 780 300" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs><radialGradient id="${id}"><stop offset="0" stop-color="${tone}" stop-opacity=".95"/>` +
    `<stop offset=".55" stop-color="${tone}" stop-opacity=".6"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></radialGradient></defs><g fill="url(#${id})">${many(n, i => {
      const x = (i + 0.2 + r() * 0.5) * 780 / n, y = 30 + r() * 220, s = 0.9 + r() * 0.9;
      return PUFF.map(([dx, dy, a, b]) => `<ellipse cx="${f(x + dx * s)}" cy="${f(y + dy * s)}" rx="${f(a * s)}" ry="${f(b * s)}"/>`).join('');
    })}</g></svg>`;
}

let serial = 0;

export function sceneStage(scene: SceneId, e: Env, motion: Motion): string {
  const p = painter(e), id = 'e' + ++serial, inside = scene === 'fireplace', x = e.extras, grey = cover(e), dark = e.time === 'night';
  const base = drawn(scene, e, p, id);
  let clouds = '', birds = '', flies = '', leaves = '', fog = '';
  if (grey > 0.3 || x.wind) {
    const tone = mix(dark ? '#33475c' : e.time === 'evening' ? '#b98078' : '#dfe6ea', p.sky[1], x.storm ? 0.25 : 0.35);
    // Three copies side by side: the drift has no seam.
    clouds = `<div class="lay clouds${x.wind ? ' fast' : ''}" style="opacity:${grey > 0.3 ? 0.85 : 0.4}">${cloudArt(x.storm ? mix(tone, '#141c28', 0.45) : tone, grey > 0.3 ? 12 : 4, id + 'c').repeat(3)}</div>`;
  }
  if (e.weather === 'fog') {
    const tone = mix(mix(HAZE[e.time], GREY[e.time][1], 0.65), '#ffffff', dark ? 0.1 : 0.22);
    fog = `<div class="lay fog" style="--t:${tone}"></div><div class="lay fog two" style="--t:${tone}"></div>`;
  }
  if (!inside) {
    if (x.birds && !dark && e.weather !== 'snow') birds = `<div class="flock">${many(3, i =>
      `<i style="left:${i * 26}px;top:${[0, 13, 5][i]}px"><svg viewBox="0 0 20 8" aria-hidden="true" focusable="false"><path d="M1 2Q6 0 10 6Q14 0 19 2" fill="none" stroke="${p.c('#2c3a44')}" stroke-width="1.8" stroke-linecap="round"/></svg></i>`)}</div>`;
    if (x.fireflies && !p.winter && (dark || e.time === 'evening')) flies = many(12, i =>
      `<i class="fly" style="left:${8 + (i * 37) % 84}%;top:${scene === 'ocean' ? 88 + (i * 5) % 10 : 69 + (i * 23) % 26}%;animation-delay:-${f((i * 1.7) % 9)}s"></i>`);
    // Leaves in autumn, petals in spring.
    if ((e.season === 'autumn' || e.season === 'spring') && e.weather !== 'rain' && (x.wind || motion === 'lively')) leaves = many(x.wind ? 12 : 7, i =>
      `<i class="leaf ${e.season}" style="left:${10 + (i * 41) % 105}%;--c:${p.c(LEAF[e.season][e.season === 'spring' ? 2 : i % 3])};animation-delay:-${f((i * 3.1) % 19)}s"></i>`);
  }
  const falling = (e.weather === 'rain' ? RAIN : '') + (e.weather === 'snow' ? SNOW : '');
  // Indoors the weather stays behind the window.
  const body = inside ? base.back + clouds + falling + fog + base.front + base.live
    : base.back + clouds + birds + base.front + base.live + fog + falling + flies + leaves + (e.weather === 'rain' ? DROPS : '');
  return `<div class="stage m-${motion}">${body}</div>`;
}

/** A still picture without weather: tiles, cards and the night clock. */
export function scenePicture(scene: SceneId, time: Time, season: Season, cls = 'art'): string {
  const e: Env = { time, season, weather: 'clear', extras: {} };
  return drawnStill(scene, e, painter(e), 'e' + ++serial, cls);
}
