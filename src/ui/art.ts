// Scene backgrounds and sound icons. Temporary vector art made for this
// project (docs/ASSETS.md) until photos with confirmed rights replace them
// (R06). One full-height picture per scene, cropped to any screen.

import type { SourceId } from '../audio/sources.ts';
import type { SceneId } from '../model/recipe.ts';

const W = 390, H = 844;

function stars(seed: number, n: number, maxY: number): string {
  let s = seed, out = '';
  const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const x = r() * W, y = r() * maxY, a = 0.25 + r() * 0.6, rad = r() < 0.12 ? 1.4 : 0.8;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad}" fill="#fff" opacity="${a.toFixed(2)}"/>`;
  }
  return out;
}

function pines(y: number, n: number, color: string, seed: number, h0: number, h1: number): string {
  let s = seed, d = '';
  const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const x = (i + r() * 0.6) * W / n, h = h0 + r() * (h1 - h0), w = h * 0.32;
    d += `M${x.toFixed(1)} ${(y - h).toFixed(1)}L${(x - w).toFixed(1)} ${y}L${(x + w).toFixed(1)} ${y}Z`;
  }
  return `<path d="${d}" fill="${color}"/>`;
}

function sky(id: string, top: string, mid: string, bottom: string): string {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
  <radialGradient id="${id}-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffe9b8" stop-opacity=".55"/><stop offset="1" stop-color="#ffe9b8" stop-opacity="0"/></radialGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#${id})"/>`;
}

const moon = (id: string, x: number, y: number, r = 26) =>
  `<circle cx="${x}" cy="${y}" r="${r * 3.2}" fill="url(#${id}-glow)"/><circle cx="${x}" cy="${y}" r="${r}" fill="#fbe7b6"/>`;

const ART: Record<SceneId, () => string> = {
  lake: () => sky('lk', '#0b1a33', '#1d3b57', '#0a1f2a') + stars(7, 70, 360) + moon('lk', 270, 190) +
    `<path d="M0 470L70 400L130 440L210 360L290 430L350 390L390 420V520H0Z" fill="#2a4a63"/>` +
    pines(520, 14, '#10293a', 11, 60, 120) +
    `<rect y="520" width="${W}" height="${H - 520}" fill="#0f2f40"/>` +
    `<g stroke="#fbe7b6" stroke-linecap="round" opacity=".55"><path d="M240 560H300M250 590H290M232 620H312M255 655H285M246 690H296" stroke-width="2"/></g>` +
    pines(H, 9, '#071722', 3, 160, 260),
  ocean: () => sky('oc', '#0a1630', '#24476a', '#163652') + stars(19, 60, 330) + moon('oc', 110, 210, 22) +
    `<rect y="430" width="${W}" height="${H - 430}" fill="#123049"/>` +
    `<g fill="none" stroke="#8fc6d9" stroke-linecap="round" opacity=".35" stroke-width="2">` +
    [460, 500, 548, 604, 668].map((y, i) => `<path d="M-10 ${y}Q${60 + i * 20} ${y - 14} ${140 + i * 10} ${y}T${300 + i * 6} ${y}T${W + 20} ${y}"/>`).join('') + `</g>` +
    `<path d="M0 720Q120 690 220 712T${W} 700V${H}H0Z" fill="#c2b28c" opacity=".35"/><path d="M0 760Q140 730 260 752T${W} 744V${H}H0Z" fill="#0b2233"/>`,
  stream: () => sky('st', '#0c1b2e', '#27445a', '#152c2c') + stars(23, 55, 300) + moon('st', 300, 150, 20) +
    `<path d="M0 380L90 250L150 320L230 200L320 330L390 280V560H0Z" fill="#3b5468"/><path d="M215 210L230 200L248 228L232 222Z" fill="#e8eef2" opacity=".8"/>` +
    `<path d="M0 470L110 380L190 450L280 360L390 440V600H0Z" fill="#243c4a"/>` + pines(600, 12, '#132a30', 29, 70, 140) +
    `<rect y="600" width="${W}" height="${H - 600}" fill="#122520"/>` +
    `<path d="M170 600C200 650 120 690 160 740S260 800 220 ${H}H300C330 800 250 760 230 720S260 650 220 600Z" fill="#5d8ea0" opacity=".55"/>` +
    `<g fill="#9fd0dc" opacity=".6"><ellipse cx="200" cy="700" rx="10" ry="2"/><ellipse cx="240" cy="780" rx="14" ry="2"/><ellipse cx="190" cy="650" rx="7" ry="1.5"/></g>` +
    pines(H, 7, '#081815', 5, 170, 250),
  fireplace: () => `<defs><radialGradient id="fp-glow" cx=".5" cy=".62" r=".55"><stop offset="0" stop-color="#ff9a3c" stop-opacity=".55"/><stop offset=".5" stop-color="#7a2e12" stop-opacity=".25"/><stop offset="1" stop-color="#140b08" stop-opacity="0"/></radialGradient>
    <linearGradient id="fp-fire" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffcf6b"/><stop offset=".5" stop-color="#ff7b29"/><stop offset="1" stop-color="#b8321a" stop-opacity="0"/></linearGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="#140c0a"/><rect width="${W}" height="${H}" fill="url(#fp-glow)"/>` +
    `<path d="M45 330H345V700H45Z" fill="#2a1a14"/><path d="M30 300H360V340H30Z" fill="#3b2419"/>` +
    `<path d="M95 700V470Q195 380 295 470V700Z" fill="#0b0605"/>` +
    `<path d="M150 660Q160 560 190 520Q186 585 210 560Q222 600 240 548Q262 610 246 660Z" fill="url(#fp-fire)"/>` +
    `<path d="M130 668H262L252 684H140Z" fill="#4a2a1a"/><path d="M140 676L252 660" stroke="#5e3420" stroke-width="12" stroke-linecap="round"/>` +
    `<rect y="700" width="${W}" height="${H - 700}" fill="#1d120d"/><path d="M0 700H${W}" stroke="#3b2419" stroke-width="4"/>`,
  cabin: () => sky('cb', '#0a1424', '#1b2c3e', '#0d1a22') +
    `<g stroke="#9fb6c8" stroke-width="1" opacity=".22">` + Array.from({ length: 40 }, (_, i) => { const x = (i * 97) % W, y = (i * 211) % 700; return `<path d="M${x} ${y}l-6 22"/>`; }).join('') + `</g>` +
    pines(560, 11, '#132433', 41, 120, 220) +
    `<rect y="560" width="${W}" height="${H - 560}" fill="#0e1a1c"/>` +
    `<path d="M110 600V500L200 430L290 500V600Z" fill="#2b211c"/><path d="M95 505L200 418L305 505" fill="none" stroke="#3d2e25" stroke-width="14" stroke-linejoin="round"/>` +
    `<rect x="150" y="520" width="40" height="36" fill="#ffc46b"/><rect x="150" y="520" width="40" height="36" fill="none" stroke="#2b211c" stroke-width="3"/><path d="M170 520V556M150 538H190" stroke="#2b211c" stroke-width="3"/>` +
    `<path d="M240 30V500" stroke="none"/><rect x="252" y="440" width="16" height="40" fill="#2b211c"/>` +
    `<path d="M150 556L120 640H220L190 556Z" fill="#ffc46b" opacity=".08"/>` + pines(H, 8, '#07120f', 13, 180, 270),
  meadow: () => sky('md', '#060d1f', '#14254a', '#1a2a33') + stars(31, 140, 520) + moon('md', 300, 120, 16) +
    `<path d="M0 600Q120 560 230 585T${W} 570V${H}H0Z" fill="#14262a"/>` +
    `<g stroke="#2a4a3c" stroke-width="2" stroke-linecap="round">` + Array.from({ length: 70 }, (_, i) => { const x = (i * 53) % W, y = 640 + (i * 37) % 200, h = 20 + (i * 13) % 40; return `<path d="M${x} ${y}q${(i % 5) - 2} ${-h / 2} ${(i % 7) - 3} ${-h}"/>`; }).join('') + `</g>` +
    `<g fill="#e9f5a0">` + Array.from({ length: 12 }, (_, i) => `<circle cx="${(i * 71) % W}" cy="${560 + (i * 47) % 180}" r="1.6" opacity="${0.35 + (i % 3) * 0.2}"/>`).join('') + `</g>`,
};

export function sceneArt(id: SceneId, cls = 'art'): string {
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${ART[id]()}</svg>`;
}

const ICONS: Record<string, string> = {
  forest: 'M12 2L6 10H9L4 17H20L15 10H18ZM12 17V22',
  rain: 'M8 3Q2 12 8 14Q14 12 8 3ZM17 8Q12 16 17 18Q22 16 17 8Z',
  ocean: 'M2 8Q6 5 12 8T22 8M2 13Q6 10 12 13T22 13M2 18Q6 15 12 18T22 18',
  stream: 'M5 3Q11 7 7 12T11 21M13 3Q19 7 15 12T19 21',
  wind: 'M3 8H15A3 3 0 1 0 12 5M3 12H19A3 3 0 1 1 16 15M3 16H11',
  fire: 'M12 2Q23 14 17 19Q10 25 5 16Q3 12 8 8L9 13Q13 9 12 2Z',
  crickets: 'M12 20V10M8 6Q12 2 16 6M6 10Q12 4 18 10M9 14H15',
  noise: 'M3 11V13M6.5 8V16M10 5V19M13.5 9V15M17 6V18M20.5 10V14',
  fan: 'M12 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3M12 10.5Q9.5 4 13.5 3Q16.5 5 12 10.5M13.4 12.6Q20 13.6 19.3 17.6Q16 19 13.4 12.6M10.6 12.6Q6.6 18 3.8 15.2Q4 11.6 10.6 12.6',
  birds: 'M3 13Q8 13 10 9Q12 5 16 6Q18 6.5 18.5 8L21 9L18.5 10Q18 17 11 18Q7 18.5 3 13ZM11 18V21M14 17.3V21M15.5 8.5h.01',
  owl: 'M6 4L9 6H15L18 4V14Q18 21 12 21Q6 21 6 14ZM9.5 8.5a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4M14.5 8.5a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4M12 12V14',
  thunder: 'M7 15H6A4 4 0 0 1 6.5 7A5.5 5.5 0 0 1 17 7.5A3.8 3.8 0 0 1 18 15H17M13 11L10 16H14L11 21',
  play: 'M7 4L20 12 7 20Z', pause: 'M8 5V19M16 5V19', plus: 'M12 4V20M4 12H20', check: 'M4 12L9 17 20 6',
  x: 'M6 6L18 18M18 6L6 18', back: 'M15 5L8 12L15 19', down: 'M5 9L12 16 19 9', next: 'M9 5L16 12 9 19',
  mix: 'M5 3V9M5 14V21M12 3V14M12 19V21M19 3V6M19 11V21M2 10H8M9 15H15M16 7H22',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l4 2',
  lib: 'M3 4H10V11H3ZM14 4H21V11H14ZM3 15H10V22H3ZM14 15H21V22H14Z',
  // Collection: a stack of cards (Saša 16.12.2026: not a heart, it reads as "favourite").
  stack: 'M4 10Q3 10 3 11V20Q3 21 4 21H15Q16 21 16 20V11Q16 10 15 10ZM6.5 7H18Q19 7 19 8V17.5M10 4H21Q22 4 22 5V14.5',
  star: 'M12 2L15 9L22 9.5L16.5 14L18.5 21L12 17L5.5 21L7.5 14L2 9.5L9 9Z',
  undo: 'M9 5L3 11 9 17M3 11H14Q21 11 21 19', redo: 'M15 5L21 11 15 17M21 11H10Q3 11 3 19',
  sparks: 'M11 4L13 10L19 12L13 14L11 20L9 14L3 12L9 10ZM19 2.5V6.5M17 4.5H21M19.5 17.5V20.5M18 19H21',
  ban: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M6 6L18 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  stop: 'M6 6H18V18H6Z',
  moon: 'M20 15A8 8 0 1 1 9 4A6.5 6.5 0 0 0 20 15Z',
  gear: 'M10 2H14L14.6 4.5L16 5.2L18.3 4L21 6.9L19.8 9L20.4 10.1L22 10.6V14L19.8 14.8L19.1 16.2L20.1 18.4L17.5 20.8L15.2 19.5L14 20L13.4 22H10L9.3 19.8L8 19.2L5.7 20.4L3.2 17.7L4.4 15.5L3.9 14L2 13.4V10L4.1 9.3L4.7 7.9L3.6 5.8L6.3 3.3L8.4 4.5L9.5 4Z M15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0',
};

export function icon(name: string, filled = false): string {
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONS[name] ?? ''}"${filled ? ' fill="currentColor"' : ''}/></svg>`;
}

export const sourceIcon = (id: SourceId) => icon(ICONS[id] ? id : 'noise');

/** Icon tint: every noise wears its own colour (R52). */
const TINTS: Partial<Record<SourceId, string>> = { fire: '#ffb27a', fan: '#b9c8f2', white: '#e6eef3', pink: '#f2a9c6', brown: '#d2a27a', green: '#8fdcaa', birds: '#f0d58a', owl: '#cdb7e8', thunder: '#a9b9d6' };
export const sourceTint = (id: SourceId) => TINTS[id] ?? '#8cdbd3';
