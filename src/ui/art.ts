// Icons of the interface and the sounds, drawn on a 24 × 24 grid.

import { isOwn, type SoundId, type SourceId } from '../audio/sources.ts';
import { ownSound } from '../model/own.ts';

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
  // Own sounds (R14).
  mic: 'M12 3.5a3 3 0 0 1 3 3V11a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6',
  file: 'M6 3h8l4 4v14H6ZM14 3v4h4M9.5 16.5v-5l5-1v5M9.5 16.5a1.5 1.5 0 1 1-1.5-1.5M14.5 15.5a1.5 1.5 0 1 1-1.5-1.5',
  home: 'M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-6h4v6', leaf: 'M5 19C5 9 11 4 20 4C20 14 15 19 8 18M5 21C7 15 10 12 14 9.5',
  drop: 'M12 3.5C8 9 6 12 6 15a6 6 0 0 0 12 0C18 12 16 9 12 3.5Z', heart: 'M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9C20 15 12 20 12 20Z',
  train: 'M7 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM5 11h14M8.5 14h.01M15.5 14h.01M8 17l-2 4M16 17l2 4',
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
  share: 'M12 15V4M8 7.5 12 3.5l4 4M7 11H5.5v9h13v-9H17',
  menu: 'M4 7H20M4 12H20M4 17H13', reload: 'M19 12a7 7 0 1 1-3-5.7M16 2.5V6.5H12',
  download: 'M12 3.5V15M7.5 10.5 12 15l4.5-4.5M4.5 16v4h15v-4', addbox: 'M6 3.5H18Q20.5 3.5 20.5 6V18Q20.5 20.5 18 20.5H6Q3.5 20.5 3.5 18V6Q3.5 3.5 6 3.5ZM12 8V16M8 12H16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  stop: 'M6 6H18V18H6Z',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11V16.5M12 7.5V7.6', out: 'M9 5H5V19H19V15M13 5H19V11M19 5L11 13',
  picture: 'M4 5H20V19H4ZM4 16L9 11L13 15L16 12.5L20 16M15.5 8.5a1 1 0 1 0 .1 0',
  book: 'M12 6C10 4.5 7 4 4 4.5V18.5C7 18 10 18.5 12 20C14 18.5 17 18 20 18.5V4.5C17 4 14 4.5 12 6ZM12 6V20',
  box: 'M4 8L12 4L20 8V17L12 21L4 17ZM4 8L12 12L20 8M12 12V21',
  landscape: 'M3 19L9.5 9L14 16L16.5 12.5L21 19ZM17 4.5a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4',
  'sky-clear': 'M12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M12 2V4M12 20V22M2 12H4M20 12H22M5 5L6.4 6.4M17.6 17.6L19 19M19 5L17.6 6.4M6.4 17.6L5 19',
  'sky-clouds': 'M7 18H6A4 4 0 0 1 6.5 10A5.5 5.5 0 0 1 17 10.5A3.8 3.8 0 0 1 18 18Z',
  'sky-rain': 'M7 14H6A4 4 0 0 1 6.5 6A5.5 5.5 0 0 1 17 6.5A3.8 3.8 0 0 1 18 14H7M8 17L7 20.5M12.5 17L11.5 20.5M17 17L16 20.5',
  'sky-snow': 'M12 3V21M4.2 7.5L19.8 16.5M19.8 7.5L4.2 16.5M9.5 4.5L12 7L14.5 4.5M9.5 19.5L12 17L14.5 19.5',
  'sky-fog': 'M4 8H17M7 12H21M3 16H15M18 16H20',
  moon: 'M20 15A8 8 0 1 1 9 4A6.5 6.5 0 0 0 20 15Z',
  gear: 'M10 2H14L14.6 4.5L16 5.2L18.3 4L21 6.9L19.8 9L20.4 10.1L22 10.6V14L19.8 14.8L19.1 16.2L20.1 18.4L17.5 20.8L15.2 19.5L14 20L13.4 22H10L9.3 19.8L8 19.2L5.7 20.4L3.2 17.7L4.4 15.5L3.9 14L2 13.4V10L4.1 9.3L4.7 7.9L3.6 5.8L6.3 3.3L8.4 4.5L9.5 4Z M15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0',
};

export function icon(name: string, filled = false): string {
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONS[name] ?? ''}"${filled ? ' fill="currentColor"' : ''}/></svg>`;
}

export const sourceIcon = (id: SoundId) => icon(isOwn(id) ? ownSound(id)?.art ?? 'mic' : ICONS[id] ? id : 'noise');

/** Icon tint: every noise wears its own colour (R52). */
const TINTS: Partial<Record<SourceId, string>> = { fire: '#ffb27a', fan: '#b9c8f2', white: '#e6eef3', pink: '#f2a9c6', brown: '#d2a27a', green: '#8fdcaa', birds: '#f0d58a', owl: '#cdb7e8', thunder: '#a9b9d6' };
export const sourceTint = (id: SoundId) => (isOwn(id) ? '#ffc7a0' : TINTS[id] ?? '#8cdbd3');
