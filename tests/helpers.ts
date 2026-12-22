import { readFileSync } from 'node:fs';
import { CALLS, type CallsId } from '../src/audio/episodes.ts';
import { LOOPS } from '../src/audio/sources.ts';
import { readForest, readLoop, RATE } from '../src/audio/nature.ts';

export const ROOT = new URL('../', import.meta.url);

export function forest(): Int16Array {
  const file = readFileSync(new URL('p0/greenfield.wav', ROOT));
  return readForest(Uint8Array.from(file).buffer);
}

export function fan(): Int16Array {
  const file = readFileSync(new URL('src/assets/fan.wav', ROOT));
  return readLoop(Uint8Array.from(file).buffer, LOOPS.fan, 'fan');
}

export function calls(id: CallsId): Int16Array {
  const file = readFileSync(new URL(`src/assets/${id}.wav`, ROOT));
  return readLoop(Uint8Array.from(file).buffer, CALLS[id].frames, id, 1);
}

export interface P0Module {
  rate: number;
  render(length: number, levels: number[], random?: () => number, recording?: Int16Array | null): ArrayBuffer;
  envelope(t: number, length: number): number;
}

/** The untouched P0 renderer, loaded at runtime (plain JS module). */
export async function p0(): Promise<P0Module> {
  const url = new URL('p0/mix.mjs', ROOT).href;
  return (await import(/* @vite-ignore */ url)) as P0Module;
}

export const sec = (s: number) => Math.round(s * RATE);
