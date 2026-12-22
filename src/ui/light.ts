// The light of a scene: a daylight colour as it looks at another time of day,
// in haze and under clouds. Shared by the pictures and the weather over them.

import type { Env, Season, Time, Weather } from '../model/surroundings.ts';

type RGB = [number, number, number];
const rgb = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB;
const hex = (c: RGB) => '#' + c.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
export const mix = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map(i => x[i] + (y[i] - x[i]) * k) as RGB); };
const LIGHT: Record<Time, RGB> = { morning: [0.72, 0.62, 0.60], day: [0.74, 0.80, 0.80], evening: [0.55, 0.42, 0.43], night: [0.15, 0.25, 0.36] };
export const HAZE: Record<Time, string> = { morning: '#b39a9c', day: '#8fb0c0', evening: '#85566c', night: '#25455f' };
const SKY: Record<Time, [string, string, string]> = { morning: ['#48617f', '#a98f97', '#e0b793'], day: ['#3b6a92', '#749fb8', '#a9c3c8'], evening: ['#272a54', '#7c4b66', '#d3875b'], night: ['#0a1630', '#1b3852', '#274a5f'] };
export const GREY: Record<Time, [string, string, string]> = { morning: ['#5f6873', '#89898e', '#a69c97'], day: ['#5f6f7c', '#83939c', '#9ca8ab'], evening: ['#33354a', '#5a4d61', '#856c66'], night: ['#0d1624', '#1a2938', '#22333f'] };
const COVER: Record<Weather, number> = { clear: 0, clouds: 0.6, rain: 0.85, snow: 0.75, fog: 0.9 };
export const cover = (e: Env) => Math.max(COVER[e.weather], e.extras.storm ? 1 : 0);

/** Units of every picture: a full phone screen. */
export const W = 390, H = 844;
export const rnd = (seed: number) => { let s = seed; return () => (s = s * 16807 % 2147483647) / 2147483647; };
export const f = (x: number) => x.toFixed(1);
export const rect = (x: number, y: number, w: number, h: number, fill: string, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
export const path = (d: string, fill: string, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;

export function painter(e: Env) {
  const l = LIGHT[e.time], grey = cover(e), dim = 1 - 0.22 * grey;
  /** A daylight colour as it looks now; far things sink into the air. */
  const c = (h: string, far = 0): string => {
    const x = rgb(h).map((v, i) => v * l[i] * dim) as RGB, g = (x[0] + x[1] + x[2]) / 3;
    const air = mix(HAZE[e.time], GREY[e.time][1], grey);
    return mix(hex(x.map(v => v + (g - v) * grey * 0.35) as RGB), air, Math.min(0.95, far + (e.weather === 'fog' ? 0.28 + far * 0.6 : 0)));
  };
  /** Snow keeps the light of the moon and the lamps. */
  const white = (far = 0, k = 1): string => mix(c('#f1f6fa', far), e.time === 'night' ? '#8fabc4' : '#e8eef4', (e.time === 'night' ? 0.5 : 0.35) * k * (1 - far));
  const ground = (h: string, far = 0) => e.season === 'winter' ? white(far, 0.62) : c(h, far);
  const sky = SKY[e.time].map((h, i) => mix(h, GREY[e.time][i], grey)) as [string, string, string];
  return { c, white, ground, sky, winter: e.season === 'winter', lamp: e.time === 'night' || e.time === 'evening' };
}
export type Paint = ReturnType<typeof painter>;
export const LEAF: Record<Season, string[]> = { spring: ['#a9cf6e', '#8fbf62', '#f0c3d3'], summer: ['#5c9a48', '#4c8740', '#6da552'], autumn: ['#dc9a3c', '#c4622f', '#b98a35'], winter: ['#8b7a6d'] };
export const GRASS: Record<Season, string> = { spring: '#86b85a', summer: '#5f9548', autumn: '#ab9250', winter: '#eaf1f6' };
