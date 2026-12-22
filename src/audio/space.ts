// The map of sounds (R43, R44): where each sound is and how it moves. Pure
// functions of a place and a phase: the audio thread pans by them and the map
// draws the same path, so the icon and the sound never part.
//
// Points are inside the unit circle around the listener: x grows to the right,
// y grows backwards (down on the screen).

import { smoothstep } from './nature.ts';
import { isOwn, type SoundId } from './sources.ts';

export type Point = readonly [number, number];
export const ROUTES = ['circle', 'arc', 'pass', 'near', 'far'] as const;
export type Route = (typeof ROUTES)[number];
export const MOVES = ['still', 'auto', ...ROUTES, 'draw'] as const;
export type Move = (typeof MOVES)[number];

export interface Place {
  move: Move;
  /** Where it stays, or what the path goes through; null = all around the listener. */
  at: Point | null;
  /** 0…100. */
  speed: number;
  /** Drawn by hand, evenly spaced. */
  path?: readonly Point[];
  /** The drawn path closes: round and round instead of there and back. */
  loop?: true;
}

/** Inside this circle a sound comes from all around, as it was made. */
export const INNER = 0.42;
/** The farthest place. */
export const OUTER = 0.93;
/** A sound put just outside the inner circle stands here: its icon does not touch the edge. */
export const EDGE = 0.5;
export const SPEED = 50;
export const PATH_POINTS = 48;
/** Phase of every path in a new engine. */
export const PHASE = 0.12;

/** How a sound moves by itself (R44); the others stay all around until moved. */
type Own = 'pass' | 'flit' | 'perch' | 'roll';
const OWN: Partial<Record<SoundId, { kind: Own; at: Point }>> = {
  wind: { kind: 'pass', at: [0, -0.66] },
  birds: { kind: 'flit', at: [0.42, -0.52] },
  owl: { kind: 'perch', at: [0.32, 0.62] },
  thunder: { kind: 'roll', at: [-0.72, 0.42] },
};
export const movesItself = (id: SoundId): boolean => OWN[id] !== undefined;
/** Sounds with a way of their own were balanced by ear at its middle, not beside the listener. */
const REACH = 1.65;

const STILL: Place = { move: 'still', at: null, speed: SPEED };
const AUTO = Object.fromEntries(Object.entries(OWN).map(([id, own]) => [id, { move: 'auto', at: own!.at, speed: SPEED }])) as Partial<Record<SoundId, Place>>;
/** Always the same object for a sound; never changed in place. */
export const defaultPlace = (id: SoundId): Place => AUTO[id] ?? STILL;

/** Pulled into the ring between lo and OUTER. */
export function within(p: Point, lo = 0): Point {
  const r = Math.hypot(p[0], p[1]);
  if (r < 1e-6) return lo > 0 ? [0, -lo] : [0, 0];
  const k = Math.min(OUTER, Math.max(lo, r)) / r;
  return [p[0] * k, p[1] * k];
}

type Kind = Route | Own | 'draw';
/** What the path is like; null = no movement. */
export function kindOf(id: SoundId, p: Place): Kind | null {
  if (p.move === 'still') return null;
  if (p.move === 'auto') return OWN[id]?.kind ?? null;
  if (p.move === 'draw') return p.path ? 'draw' : null;
  return p.move;
}

/** All around: the sound as it was made, without a side. */
export const isAround = (id: SoundId, p: Place): boolean => p.at === null && kindOf(id, p) === null;

/** Round and round; the others go there and back. */
export function isLoop(id: SoundId, p: Place): boolean {
  const k = kindOf(id, p);
  return k === 'circle' || k === 'flit' || (k === 'draw' && p.loop === true);
}

/** Seconds for one round, or for there and back. */
export function periodOf(id: SoundId, p: Place): number {
  return Math.round(120 * Math.pow(0.125, p.speed / 100)) * (kindOf(id, p) === 'perch' ? 3 : 1);
}

const TAU = Math.PI * 2;
const NOWHERE: Point = [0, -0.7];
type Out = [number, number] | Float64Array;

function ring(out: Out, x: number, y: number, lo: number): void {
  const r = Math.hypot(x, y) || 1e-6, k = Math.min(OUTER, Math.max(lo, r)) / r;
  out[0] = x * k;
  out[1] = y * k;
}

/** Point of the path at u, 0…1, into out: nothing is allocated on the audio thread. */
export function pathPoint(id: SoundId, p: Place, u: number, out: Out): void {
  const a = p.at ?? NOWHERE, kind = kindOf(id, p);
  const r = Math.min(OUTER, Math.max(INNER + 0.08, Math.hypot(a[0], a[1]))), g = Math.atan2(a[1], a[0]);
  let q = r, w = g;
  switch (kind) {
    case 'circle': w = g + u * TAU; break;
    case 'arc': w = g + (u - 0.5) * 2.2; break;
    case 'near': q = OUTER - (OUTER - INNER - 0.04) * u; break;
    case 'far': q = INNER + 0.04 + (OUTER - INNER - 0.04) * u; break;
    // Thunder comes nearer but never close (R53).
    case 'roll': q = OUTER - 0.31 * u; break;
    case 'flit':
      q = Math.max(INNER + 0.17, Math.min(OUTER - 0.11, r)) + 0.11 * Math.sin(2 * u * TAU);
      w = g + 0.55 * Math.sin(u * TAU);
      break;
    case 'pass': {
      const y = Math.max(-0.8, Math.min(0.8, a[1])), x = Math.sqrt(OUTER * OUTER - y * y);
      out[0] = -x + 2 * x * u;
      out[1] = y;
      return;
    }
    case 'perch': {
      // Three places around its middle one.
      const x = Math.min(1.999999, u * 2), first = x < 1, f = first ? x : x - 1;
      const x0 = first ? a[0] - 0.45 : a[0], y0 = first ? a[1] + 0.1 : a[1];
      const x1 = first ? a[0] : a[0] + 0.55, y1 = first ? a[1] : a[1] - 0.2;
      ring(out, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, INNER + 0.08);
      return;
    }
    case 'draw': {
      const path = p.path!, n = path.length - 1, x = Math.min(n - 1e-6, Math.max(0, u * n)), i = Math.floor(x), f = x - i;
      ring(out, path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f, 0);
      return;
    }
    default:
      out[0] = p.at ? a[0] : 0;
      out[1] = p.at ? a[1] : 0;
      return;
  }
  out[0] = q * Math.cos(w);
  out[1] = q * Math.sin(w);
}

/** Phase 0…1 → where on the path. There and back turns softly; the owl sits, then changes its place. */
export function along(id: SoundId, p: Place, phase: number): number {
  if (isLoop(id, p)) return phase;
  const e = phase < 0.5 ? 2 * phase : 2 - 2 * phase;
  if (kindOf(id, p) !== 'perch') return 0.25 * e + 0.75 * smoothstep(e);
  const x = e * 2, i = Math.min(1, Math.floor(x));
  return (i + smoothstep(Math.max(0, Math.min(1, (x - i - 0.42) / 0.16)))) / 2;
}

/** On the way back: the arrows turn. */
export const goesBack = (id: SoundId, p: Place, phase: number): boolean => !isLoop(id, p) && phase >= 0.5;

export function placeAt(id: SoundId, p: Place, phase: number, out: Out): void {
  pathPoint(id, p, along(id, p, phase), out);
}

/** The phase nearest to a point, without a change of direction: a moved sound goes on from the finger. */
export function phaseNear(id: SoundId, p: Place, to: Point, phase: number): number {
  const loop = isLoop(id, p), lo = !loop && phase >= 0.5 ? 0.5 : 0, len = loop ? 1 : 0.5, at: [number, number] = [0, 0];
  let best = Infinity, found = phase;
  for (let i = 0; i < 400; i++) {
    const u = lo + len * i / 400;
    placeAt(id, p, u, at);
    const d = Math.hypot(at[0] - to[0], at[1] - to[1]);
    if (d < best - 1e-9) { best = d; found = u; }
  }
  return found;
}

/** 1 beside the listener, less with the distance. */
export const loudAt = (r: number): number => 1 / (1 + 1.5 * Math.max(0, (r - INNER) / (1 - INNER)));

/** How alike the two channels of a sound are, measured: 1 = the same sound in both. */
const ALIKE: Partial<Record<SoundId, number>> = { forest: 1, rain: 1, ocean: 1, fire: 0.9, fan: 0.8, crickets: 0.4, birds: 1, owl: 1, thunder: 0.6 };

/**
 * Gains of a sound at x, y into out[k…k+3]: left→left, right→left,
 * left→right, right→right. Nothing of either channel is lost at a side, and
 * the power stays the same from left to right.
 */
export function spread(id: SoundId, around: boolean, x: number, y: number, out: Float64Array, k: number): void {
  const reach = OWN[id] ? REACH : 1;
  if (around) {
    out[k] = out[k + 3] = reach;
    out[k + 1] = out[k + 2] = 0;
    return;
  }
  const a = Math.min(1, Math.abs(x)) * Math.PI / 2, moved = Math.sin(a), kept = Math.cos(a);
  const g = reach * loudAt(Math.hypot(x, y)) / Math.sqrt(1 + (ALIKE[id] ?? (isOwn(id) ? 1 : 0)) * moved);
  // To the left: the right channel moves over to the left one, and the other way round.
  out[k] = x <= 0 ? g : g * kept;
  out[k + 3] = x <= 0 ? g * kept : g;
  out[k + 1] = x < 0 ? g * moved : 0;
  out[k + 2] = x > 0 ? g * moved : 0;
}

// ---------- stored places ----------
const round3 = (x: number) => Math.round(x * 1000) / 1000 || 0;
const point = (x: unknown, lo = 0): Point | null => {
  if (!Array.isArray(x) || x.length !== 2 || !x.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
  const p = within([x[0], x[1]], lo);
  return [round3(p[0]), round3(p[1])];
};

/** A valid place; undefined for the sound's own default, so untouched recipes stay as they were. */
export function cleanPlace(id: SoundId, x: unknown): Place | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const raw = x as Partial<Place>, own = defaultPlace(id);
  if (!(MOVES as readonly unknown[]).includes(raw.move)) return undefined;
  let move = raw.move as Move;
  const speed = typeof raw.speed === 'number' && Number.isFinite(raw.speed) ? Math.round(Math.max(0, Math.min(100, raw.speed))) : SPEED;
  const path = move === 'draw' && Array.isArray(raw.path) && raw.path.length >= 2 && raw.path.length <= PATH_POINTS + 1 ? raw.path.map(q => point(q)) : null;
  if (move === 'auto' && !movesItself(id)) move = 'still';
  let at = point(raw.at);
  if (at && Math.hypot(at[0], at[1]) < INNER) at = null;
  if (move !== 'still' && move !== 'draw') at ??= own.at ?? [-0.5, -0.5];
  const p: Place = { move, at, speed };
  if (path && path.every(q => q !== null)) {
    p.path = path as Point[];
    if (raw.loop === true) p.loop = true;
  } else if (move === 'draw') p.move = 'still';
  return JSON.stringify(p) === JSON.stringify(own) ? undefined : p;
}

/** The whole drawing by d, as far as it fits: it never bends at the edge. */
export function shiftPath(path: readonly Point[], d: Point): Point[] {
  const fits = (k: number) => path.every(p => Math.hypot(p[0] + d[0] * k, p[1] + d[1] * k) <= OUTER + 1e-9);
  let k = 1;
  if (!fits(1)) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
    k = lo;
  }
  return path.map(p => [p[0] + d[0] * k, p[1] + d[1] * k]);
}

/** A finger's line → an even, soft path; ends that nearly meet close it. Null when too short. */
export function drawnPath(line: readonly Point[]): { path: Point[]; loop: boolean } | null {
  let l = line.map(p => within(p));
  const step = [0];
  for (let i = 1; i < l.length; i++) step.push(step[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
  if (l.length < 3 || step[step.length - 1] < 0.25) return null;
  const last = l[l.length - 1], gap = Math.hypot(l[0][0] - last[0], l[0][1] - last[1]);
  const loop = gap < 0.22 && step[step.length - 1] > 0.8;
  if (loop) { l = [...l, l[0]]; step.push(step[step.length - 1] + gap); }
  const n = PATH_POINTS, total = step[step.length - 1];
  let q: Point[] = [];
  for (let i = 0, j = 0; i <= n; i++) {
    const s = total * i / n;
    while (j < l.length - 2 && step[j + 1] < s) j++;
    const f = (s - step[j]) / (step[j + 1] - step[j] || 1);
    q.push([l[j][0] + (l[j + 1][0] - l[j][0]) * f, l[j][1] + (l[j + 1][1] - l[j][1]) * f]);
  }
  for (let k = 0; k < 4; k++) {
    q = q.map((p, i) => {
      const a = q[i - 1] ?? (loop ? q[n - 1] : null), b = q[i + 1] ?? (loop ? q[1] : null);
      return a && b ? [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4] : p;
    });
  }
  return { path: q, loop };
}

/** Places of the sounds of one composition; a source that is not in it keeps its last place while it fades. */
export type Places = Partial<Record<SoundId, Place>>;
