// Sharing a composition (R17, T05). The whole recipe is inside the link, after
// «#»: a browser never sends that part to a server. Only names of sounds that
// ship with the app can get in: own recordings stay on the phone. The same text is the
// QR code. A file is a .trelax backup with one composition.

import { isSourceId, SOURCE_IDS } from '../audio/sources.ts';
import type { Point } from '../audio/space.ts';
import { BACKUP_APP, BACKUP_VERSION, type Backup } from './backup.ts';
import { cleanRecipe, isSceneId, withoutOwn, type Layer, type Recipe } from './recipe.ts';

/** Raised only when an older app could not read the link rightly. */
export const SHARE_VERSION = 1;
/** A longer text is no link of ours (15 sounds with drawn paths take 7000). */
const MAX_LENGTH = 20_000;

export interface Shared { name: string; recipe: Recipe }

const toBase64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64 = (s: string) => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)));

/** A drawn path as whole numbers: the first point, then steps. */
function packPath(path: readonly Point[]): number[] {
  const out: number[] = [];
  let x = 0, y = 0;
  for (const p of path) {
    const nx = Math.round(p[0] * 1000), ny = Math.round(p[1] * 1000);
    out.push(nx - x, ny - y);
    x = nx; y = ny;
  }
  return out;
}
function unpackPath(q: unknown): Point[] | undefined {
  if (!Array.isArray(q) || q.length % 2 || !q.every(v => Number.isFinite(v))) return undefined;
  const out: Point[] = [];
  let x = 0, y = 0;
  for (let i = 0; i < q.length; i += 2) { x += q[i] as number; y += q[i + 1] as number; out.push([x / 1000, y / 1000]); }
  return out;
}

/** «1.» and the recipe: the part of the link after #c=. */
export function encodeShare({ name, recipe }: Shared): string {
  const r = cleanRecipe(withoutOwn(recipe)), { timer: m } = r;
  const layers = r.layers.map(({ source, level, on, every, place: p }: Layer) => {
    const l: unknown[] = [source, level, on ? 1 : 0, every ?? null, p ? [p.move, p.at, p.speed, ...(p.path ? [packPath(p.path), p.loop ? 1 : 0] : [])] : null];
    while (l.at(-1) === null) l.pop();
    return l;
  });
  return SHARE_VERSION + '.' + toBase64(JSON.stringify([name.trim().slice(0, 80), r.scene, layers, [m.minutes, m.attack, m.fade, m.fadeType, m.nature ? 1 : 0], r.dynamics]));
}

export const shareLink = (shared: Shared, base: string): string => {
  const u = new URL('./', base);
  u.search = '';
  u.hash = 'c=' + encodeShare(shared);
  return u.href;
};

export type ReadShare =
  /** none: no link of ours in the text. */
  | { ok: false; why: 'none' | 'damaged' | 'newer' }
  /** unknown: sounds this version does not have. */
  | { ok: true; shared: Shared; unknown: number };

/** Finds the recipe in a link, or in a whole message with a link in it. */
export function readShare(text: string): ReadShare {
  const m = text.length <= MAX_LENGTH && /#c=(\d{1,3})\.([\w-]*)/.exec(text);
  if (!m) return { ok: false, why: 'none' };
  if (Number(m[1]) > SHARE_VERSION) return { ok: false, why: 'newer' };
  const damaged = { ok: false, why: 'damaged' } as const;
  let x: unknown;
  try { x = JSON.parse(fromBase64(m[2])); } catch { return damaged; }
  if (!Array.isArray(x)) return damaged;
  const [name, scene, layers, timer, dynamics] = x as unknown[];
  if (!isSceneId(scene) || !Array.isArray(layers) || layers.length > 100) return damaged;
  let unknown = 0;
  const raw = layers.flatMap(l => {
    if (!Array.isArray(l) || !isSourceId(l[0])) { unknown++; return []; }
    const [source, level, on, every, p] = l as unknown[];
    const place = Array.isArray(p) ? { move: p[0], at: p[1], speed: p[2], path: unpackPath(p[3]), loop: p[4] === 1 } : undefined;
    return [{ source, level, on: on === 1, every, place }];
  });
  const m2 = Array.isArray(timer) ? { minutes: timer[0], attack: timer[1], fade: timer[2], fadeType: timer[3], nature: timer[4] === 1 } : undefined;
  return { ok: true, unknown: Math.min(unknown, SOURCE_IDS.length), shared: { name: (typeof name === 'string' && name.trim().slice(0, 80)) || '…', recipe: cleanRecipe({ scene, layers: raw, timer: m2, dynamics }) } };
}

/** One composition as a .trelax file. A scene goes as a composition of its own, so it never takes the place of the scene there. */
export function shareFile({ name, recipe }: Shared, id: string, build: string, now = Date.now()): Backup {
  return { app: BACKUP_APP, version: BACKUP_VERSION, created: now, build, settings: {}, compositions: [{ id, name, recipe: withoutOwn(recipe), created: now, updated: now }] };
}
