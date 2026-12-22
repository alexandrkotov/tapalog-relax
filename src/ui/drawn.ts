// The six scenes drawn by code for any time of day and season. Temporary
// (docs/ASSETS.md): photorealistic pictures take the place of this file (R06),
// the weather and the movement over them stay in scene.ts.

import type { SceneId } from '../model/recipe.ts';
import type { Env, Season, Time } from '../model/surroundings.ts';
import { cover, f, GRASS, H, LEAF, mix, path, rect, rnd, W, type Paint } from './light.ts';

function pines(p: Paint, y: number, n: number, seed: number, h0: number, h1: number, far: number): string {
  const r = rnd(seed), green = p.c('#2f6148', far), snow = p.white(far); let d = '', s = '';
  for (let i = 0; i < n; i++) {
    const x = (i + 0.2 + r() * 0.6) * W / n, h = h0 + r() * (h1 - h0);
    for (const [top, base, w] of [[1, 0.6, 0.13], [0.8, 0.32, 0.2], [0.56, 0, 0.27]]) {
      d += `M${f(x)} ${f(y - h * top)}L${f(x - h * w)} ${f(y - h * base)}H${f(x + h * w)}Z`;
if (p.winter) { const t = top - (top - base) * 0.5, m = w * 0.5; s += `M${f(x)} ${f(y - h * top)}L${f(x - h * m)} ${f(y - h * t)}L${f(x - h * m * 0.4)} ${f(y - h * (t + 0.05))}L${f(x)} ${f(y - h * (t - 0.02))}L${f(x + h * m * 0.4)} ${f(y - h * (t + 0.05))}L${f(x + h * m)} ${f(y - h * t)}Z`; }
    }
  }
  return path(d, green) + (s ? path(s, snow, 'opacity=".85"') : '');
}

function trees(p: Paint, season: Season, at: [number, number, number][], seed: number, far: number): string {
  const r = rnd(seed), bark = p.c('#6b5444', far); let out = '';
  for (const [x, y, h] of at) {
    if (p.winter) {
      out += `<path d="M${x} ${y}V${f(y - h * 0.62)}M${x} ${f(y - h * 0.3)}L${f(x - h * 0.24)} ${f(y - h * 0.72)}M${x} ${f(y - h * 0.38)}L${f(x + h * 0.25)} ${f(y - h * 0.78)}M${x} ${f(y - h * 0.6)}L${f(x - h * 0.1)} ${f(y - h * 0.95)}M${x} ${f(y - h * 0.6)}L${f(x + h * 0.1)} ${f(y - h)}M${f(x - h * 0.14)} ${f(y - h * 0.55)}L${f(x - h * 0.32)} ${f(y - h * 0.6)}M${f(x + h * 0.15)} ${f(y - h * 0.62)}L${f(x + h * 0.33)} ${f(y - h * 0.64)}" stroke="${bark}" stroke-width="${f(Math.max(1.2, h * 0.035))}" fill="none" stroke-linecap="round"/>`;
      continue;
    }
    out += rect(+f(x - h * 0.03), +f(y - h * 0.4), +f(h * 0.06), +f(h * 0.4), bark);
    const k = LEAF[season], tint = k[Math.floor(r() * k.length)];
    out += [[0, 0.68, 0.27], [-0.17, 0.54, 0.2], [0.18, 0.56, 0.2], [0.05, 0.84, 0.17]].map(([dx, up, q], i) =>
      `<circle cx="${f(x + h * dx)}" cy="${f(y - h * up)}" r="${f(h * q)}" fill="${p.c(mix(tint, '#ffffff', i === 3 ? 0.14 : i * 0.03), far)}"/>`).join('');
  }
  return out;
}

const hills = (p: Paint, d: string, far: number, snow = '') => path(d, p.c(p.winter ? '#c9d6e2' : '#6f8496', far)) + (snow ? path(snow, p.white(far * 0.5), 'opacity=".9"') : '');

/** Sun or moon, stars, and the sky itself. */
function skyArt(e: Env, p: Paint, id: string, x: number, y: number): string {
  const open = 1 - cover(e), r = rnd(7); let stars = '';
  if (e.time === 'night') for (let i = 0; i < 80; i++) stars += `<circle cx="${f(r() * W)}" cy="${f(r() * 380)}" r="${r() < 0.12 ? 1.4 : 0.8}" fill="#fff" opacity="${(0.25 + r() * 0.6).toFixed(2)}"/>`;
  const [px, py, size, body, glow] = ({ morning: [x, y + 170, 24, '#ffe3b0', '#ffcf94'], day: [x, y - 30, 24, '#fff3d0', '#ffeec0'], evening: [x, y + 190, 28, '#ffc182', '#ff9d5c'], night: [x, y, 24, '#fbe7b6', '#ffe9b8'] } as Record<Time, [number, number, number, string, string]>)[e.time];
  return `<defs><linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky[0]}"/><stop offset=".4" stop-color="${p.sky[1]}"/><stop offset=".68" stop-color="${p.sky[2]}"/></linearGradient>
   <radialGradient id="${id}g"><stop offset="0" stop-color="${glow}" stop-opacity=".6"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs>
   ${rect(0, 0, W, H, `url(#${id}s)`)}<g opacity="${open.toFixed(2)}">${stars}</g><g opacity="${Math.max(0.12, open).toFixed(2)}"><circle cx="${px}" cy="${py}" r="${size * 4}" fill="url(#${id}g)"/><circle cx="${px}" cy="${py}" r="${size}" fill="${body}" opacity="${open < 0.5 ? 0.5 : 1}"/></g>`;
}

const ORB: Record<SceneId, [number, number]> = { lake: [270, 180], ocean: [110, 200], stream: [305, 140], fireplace: [225, 120], cabin: [90, 150], meadow: [295, 140] };

const LAND: Record<SceneId, (e: Env, p: Paint, id: string) => string> = {
  lake: (e, p, id) => hills(p, 'M0 470L70 380L130 430L215 330L290 420L345 375L390 410V530H0Z', 0.5, 'M215 330L180 371L200 366L212 380L228 364L252 374ZM70 380L48 408L66 402L78 412L96 402Z') +
    pines(p, 522, 15, 11, 50, 100, 0.3) + trees(p, e.season, [[38, 526, 74], [92, 528, 60], [300, 528, 66], [356, 526, 82]], 5, 0.16) +
    `<defs><linearGradient id="${id}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(p.sky[2], p.c('#3f7186'), 0.45)}"/><stop offset="1" stop-color="${p.c('#2f5b70')}"/></linearGradient></defs>` +
    rect(0, 520, W, H - 520, `url(#${id}w)`) + (p.winter ? path('M0 520H390V548Q300 566 210 552T0 560Z', p.white(), 'opacity=".55"') : '') +
    path('M0 770Q90 742 200 762T390 748V844H0Z', p.ground(GRASS[e.season])) + pines(p, 800, 4, 3, 130, 190, 0) + trees(p, e.season, [[352, 792, 170]], 9, 0) + path('M0 800Q120 782 240 798T390 792V844H0Z', p.winter ? p.c('#c4d4e2') : p.c(mix(GRASS[e.season], '#20352c', 0.3))),
  ocean: (e, p, id) => `<defs><linearGradient id="${id}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(p.sky[2], p.c('#4f93ad'), 0.5)}"/><stop offset="1" stop-color="${p.c('#2f6f8c')}"/></linearGradient></defs>` +
    path('M390 432V372Q350 366 322 384Q292 392 262 432Z', p.c(p.winter ? '#cfdbe5' : '#7c8a72', 0.3)) + trees(p, e.season, [[330, 392, 46], [356, 380, 54], [380, 380, 44]], 4, 0.22) +
    rect(0, 430, W, H - 430, `url(#${id}w)`) + path('M0 716Q120 688 220 708T390 694V844H0Z', p.ground('#d8c294')) + path('M0 716Q120 688 220 708T390 694V704Q300 700 220 718T0 728Z', p.c('#f3f8fa'), 'opacity=".75"') +
    path('M0 790Q140 764 260 782T390 774V844H0Z', p.c(mix(GRASS[e.season], '#3a4a38', 0.25))) + (p.winter ? '' : `<g stroke="${p.c(GRASS[e.season])}" stroke-width="2" stroke-linecap="round" fill="none">${Array.from({ length: 26 }, (_, i) => `<path d="M${(i * 47) % 390} ${800 - (i % 5) * 4}q${(i % 5) - 2} -14 ${(i % 7) - 3} -${22 + (i * 7) % 16}"/>`).join('')}</g>`),
  stream: (e, p) => hills(p, 'M0 400L90 250L150 330L235 190L320 330L390 270V570H0Z', 0.45, 'M235 190L200 248L218 242L232 262L250 240L268 244ZM90 250L66 290L84 284L96 298L114 282Z') + path('M0 480L110 392L190 460L280 372L390 450V610H0Z', p.c(p.winter ? '#a9bac6' : '#5c7a62', 0.28)) +
    pines(p, 604, 13, 29, 60, 120, 0.18) + rect(0, 600, W, H - 600, p.ground(GRASS[e.season])) + trees(p, e.season, [[52, 640, 112], [336, 634, 104], [96, 612, 70]], 8, 0.06) +
    path('M176 600C206 650 112 690 146 742S262 800 214 844H316C346 800 262 758 236 728S268 650 226 600Z', p.c(p.winter ? '#a8cad8' : '#69a6bb')) + `<g fill="${p.c('#8d9298')}">${[[128, 700, 12], [268, 742, 14], [262, 668, 9], [186, 790, 11], [330, 806, 15], [140, 752, 9]].map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="${r * 1.4}" ry="${r}"/>`).join('')}</g>` +
    pines(p, 850, 3, 5, 150, 210, 0),
  // Indoors: the weather is behind the window, the light comes from the fire.
  fireplace: (e, p, id) => { const lit = e.extras.fire !== false, day = e.time === 'day' || e.time === 'morning', wall = day ? '#3a2b25' : '#1c1310', out = GRASS[e.season];
    return `<g>${path('M120 236Q170 214 210 230T290 222V270H110Z', p.c(out))}${pines(p, 246, 18, 13, 26, 50, 0.15)}</g>` +
    path(`M0 0H${W}V${H}H0ZM126 84V262H264V84Z`, wall, 'fill-rule="evenodd"') + `<g fill="none" stroke="#5b3d2c"><path d="M126 84H264V262H126Z" stroke-width="9"/><path d="M195 84V262M126 170H264" stroke-width="5"/></g>` + rect(112, 262, 166, 10, '#6a4833') +
    (p.winter ? path('M131 257Q160 246 195 254T259 256V257.5H131Z', p.c('#f4f8fb')) : '') +
    `<defs><radialGradient id="${id}f" cx=".5" cy=".72" r=".55"><stop offset="0" stop-color="#ff9a3c" stop-opacity="${lit ? 0.5 : 0}"/><stop offset="1" stop-color="#140b08" stop-opacity="0"/></radialGradient><linearGradient id="${id}h" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffcf6b"/><stop offset=".5" stop-color="#ff7b29"/><stop offset="1" stop-color="#b8321a" stop-opacity="0"/></linearGradient></defs>` +
    path('M45 366H345V720H45Z', '#3a261d') + path('M28 338H362V374H28Z', '#543525') + path('M95 720V500Q195 410 295 500V720Z', '#0b0605') + rect(0, 0, W, H, `url(#${id}f)`) +
    (lit ? '' : path('M140 706Q196 690 252 706Z', '#5a2417')) + path('M130 692H262L252 708H140Z', '#4a2a1a') + `<path d="M140 700L252 684" stroke="#5e3420" stroke-width="12" stroke-linecap="round"/>` + rect(0, 720, W, H - 720, '#1d120d'); },
  cabin: (e, p) => hills(p, 'M0 470L90 380L170 440L260 360L390 450V580H0Z', 0.5) + pines(p, 566, 12, 41, 110, 190, 0.22) + rect(0, 560, W, H - 560, p.ground(GRASS[e.season])) + trees(p, e.season, [[52, 604, 130], [348, 596, 120]], 6, 0.05) +
    rect(250, 432, 18, 48, p.c('#7a6a60')) + path('M110 604V504L200 432L290 504V604Z', p.c('#8a6750')) + `<g stroke="${p.c('#6d4f3d')}" stroke-width="2">${[524, 544, 564, 584].map(y => `<path d="M112 ${y}H288"/>`).join('')}</g>` +
    `<path d="M94 508L200 420L306 508" fill="none" stroke="${(p.winter ? p.white() : p.c('#5e4434'))}" stroke-width="${p.winter ? 18 : 14}" stroke-linejoin="round" stroke-linecap="round"/>` + (p.winter ? path('M247 434Q259 422 271 434Z', p.white()) : '') +
    rect(146, 522, 42, 38, p.lamp ? '#ffc46b' : p.c('#a9c3cc')) + `<path d="M167 522V560M146 541H188M146 522H188V560H146Z" stroke="${p.c('#4d382b')}" stroke-width="3" fill="none"/>` + rect(222, 536, 36, 68, p.c('#5e4434')) +
    (p.lamp ? path('M146 562L112 650H222L188 562Z', '#ffc46b', 'opacity=".09"') : '') + path('M222 604H258Q276 680 330 844H170Q230 690 222 604Z', p.c(p.winter ? '#cddae4' : '#b09a78'), 'opacity=".6"') + pines(p, 850, 4, 13, 150, 220, 0),
  meadow: (e, p) => hills(p, 'M0 560Q90 500 190 536T390 510V620H0Z', 0.5) + path('M0 600Q120 556 230 584T390 566V844H0Z', p.c(mix(GRASS[e.season], '#7d9a80', 0.2), 0.14)) + pines(p, 590, 20, 17, 18, 40, 0.3) + trees(p, e.season, [[92, 640, 170]], 12, 0) +
    path('M0 650Q160 616 390 644V844H0Z', p.ground(GRASS[e.season])) + `<g stroke="${p.c(mix(GRASS[e.season], e.season === 'winter' ? '#8a7a60' : '#ffffff', e.season === 'winter' ? 0.7 : 0.16))}" stroke-width="2" stroke-linecap="round" fill="none">${Array.from({ length: p.winter ? 26 : 90 }, (_, i) => `<path d="M${(i * 53) % W} ${668 + (i * 37) % 180}q${(i % 5) - 2} -${10 + (i * 13) % 20} ${(i % 7) - 3} -${20 + (i * 13) % 34}"/>`).join('')}</g>` +
    (e.season === 'spring' || e.season === 'summer' ? Array.from({ length: 34 }, (_, i) => `<circle cx="${(i * 71) % W}" cy="${660 + (i * 47) % 170}" r="${2.2 + (i % 3) * 0.7}" fill="${p.c(['#ffffff', '#f6d35b', '#e98fb0', '#a9a2ea'][i % 4])}"/>`).join('') : ''),
};

const svg = (body: string) => `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${body}</svg>`;
const flameArt = (id: string) => `<defs><linearGradient id="${id}k" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffcf6b"/><stop offset=".5" stop-color="#ff7b29"/><stop offset="1" stop-color="#b8321a" stop-opacity="0"/></linearGradient></defs>` +
  path('M148 690Q158 590 190 548Q186 614 210 590Q222 628 240 576Q264 640 246 690Z', `url(#${id}k)`);

/** Behind the clouds, in front of them, and what moves in the picture itself. */
export function drawn(scene: SceneId, e: Env, p: Paint, id: string): { back: string; front: string; live: string } {
  let live = '';
  if (scene === 'lake' || scene === 'ocean') {
    const lines = scene === 'lake' ? '<path d="M225 548H300M245 572H292M228 600H306M252 632H284M238 666H296M60 590H104M88 640H140M40 690H92"/>'
      : [456, 492, 536, 588, 648].map((y, i) => `<path d="M-30 ${y}Q${40 + i * 20} ${y - 13} ${130 + i * 10} ${y}T${290 + i * 6} ${y}T440 ${y}"/>`).join('');
    live = `<div class="lay glint">${svg(`<g fill="none" stroke="${mix(p.sky[2], '#ffffff', 0.45)}" stroke-linecap="round" stroke-width="2" opacity=".5">${lines}</g>`)}</div>`;
  }
  if (scene === 'cabin' && e.extras.fire) live = [0, 1, 2, 3].map(i => `<i class="smoke" style="animation-delay:-${i * 2.5}s"></i>`).join('');
  if (scene === 'fireplace' && e.extras.fire !== false) live = `<div class="flame">${svg(flameArt(id))}</div>`;
  return { back: svg(skyArt(e, p, id, ...ORB[scene])), front: svg(LAND[scene](e, p, id)), live };
}

/** One still picture: tiles, cards and the night clock. */
export function drawnStill(scene: SceneId, e: Env, p: Paint, id: string, cls: string): string {
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${skyArt(e, p, id, ...ORB[scene])}${LAND[scene](e, p, id)}${scene === 'fireplace' && e.extras.fire !== false ? flameArt(id) : ''}</svg>`;
}
