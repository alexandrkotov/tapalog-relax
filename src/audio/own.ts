// Own sounds (R14, R26): what the user recorded or chose becomes a loop that
// sits level with the built-in sounds. Pure functions, so tests run them.

import { RATE } from './nature.ts';

/** Seconds: the longest piece that is kept, the shortest that can go round. */
export const OWN_MAX = 180;
export const OWN_MIN = 3;
/** The end melts into the beginning over this time. */
export const OWN_JOIN = 1.5;
/** Weighted level of the fan recording (src/assets/fan.wav): both start at 50 %. */
export const OWN_LEVEL = 0.04;
/** Quiet recordings are raised, but not so far that only hiss is heard. */
const MOST = 30;
/** Above the knee a knock or a click is rounded off: it must not startle a sleeper. */
const KNEE = 0.35, TOP = 0.6;

export const joinFrames = (frames: number): number => Math.min(Math.round(OWN_JOIN * RATE), Math.floor(frames / 4));

/** Loudness as the ear takes it: low rumble counts for little, pauses not at all. */
export function earLevel(pcm: Float32Array): number {
  const c = Math.exp(-2 * Math.PI * 400 / RATE), block = Math.round(0.4 * RATE), powers: number[] = [];
  let x1 = 0, y1 = 0, y2 = 0, sum = 0, n = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = c * (y1 + pcm[i] - x1), b = c * (y2 + a - y1);
    x1 = pcm[i]; y1 = a; y2 = b;
    sum += b * b;
    if (++n === block || i === pcm.length - 1) { powers.push(sum / n); sum = n = 0; }
  }
  const mean = (l: number[]) => l.reduce((p, q) => p + q, 0) / (l.length || 1);
  const all = mean(powers);
  return Math.sqrt(mean(powers.filter(p => p >= all / 10)));
}

const soften = (x: number): number => {
  const a = Math.abs(x);
  return a <= KNEE ? x : Math.sign(x) * (KNEE + (TOP - KNEE) * Math.tanh((a - KNEE) / (TOP - KNEE)));
};

/** The piece from…to (seconds) as a seamless loop: shorter than the piece by the join. */
export function makeLoop(pcm: Float32Array, from: number, to: number): Int16Array<ArrayBuffer> {
  const at = Math.max(0, Math.round(from * RATE)), piece = pcm.slice(at, Math.max(at, Math.round(to * RATE)));
  // Without the constant offset some microphones add, and what lies below hearing.
  const h = 1 - Math.exp(-2 * Math.PI * 20 / RATE);
  let dc = 0;
  for (let i = 0, n = Math.min(piece.length, RATE); i < n; i++) dc += piece[i] / n;
  for (let i = 0; i < piece.length; i++) { dc += (piece[i] - dc) * h; piece[i] -= dc; }
  const join = joinFrames(piece.length), n = piece.length - join;
  for (let i = 0; i < join; i++) {
    const w = (i + 0.5) / join * Math.PI / 2;
    piece[i] = piece[i] * Math.sin(w) + piece[n + i] * Math.cos(w);
  }
  const loop = piece.subarray(0, n), level = earLevel(loop), gain = level > 1e-6 ? Math.min(MOST, OWN_LEVEL / level) : 1;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(soften(loop[i] * gain) * 32767);
  return out;
}
