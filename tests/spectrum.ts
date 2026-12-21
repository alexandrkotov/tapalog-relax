// Long-term spectrum of a rendered signal, for the noise and loudness tests.
import { RATE } from '../src/audio/nature.ts';

export const FFT = 4096;

/** Averaged power per bin (Hann window, half overlap); the sum is the mean square. */
export function spectrum(x: Float32Array): Float64Array {
  const out = new Float64Array(FFT / 2);
  const win = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT));
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  let blocks = 0;
  for (let at = 0; at + FFT <= x.length; at += FFT / 2, blocks++) {
    for (let i = 0; i < FFT; i++) { re[i] = x[at + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < FFT / 2; k++) out[k] += re[k] * re[k] + im[k] * im[k];
  }
  const scale = 2 / (blocks * FFT * FFT * 0.375);
  return out.map(v => v * scale);
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2;
        const tr = re[q] * c - im[q] * s, ti = re[q] * s + im[q] * c;
        re[q] = re[p] - tr; im[q] = im[p] - ti;
        re[p] += tr; im[p] += ti;
      }
    }
  }
}

export const db = (power: number) => 10 * Math.log10(power);

/** Power between two frequencies, dB. */
export function band(s: Float64Array, from: number, to: number): number {
  let sum = 0;
  for (let k = Math.ceil(from * FFT / RATE); k < to * FFT / RATE; k++) sum += s[k];
  return db(sum);
}

/** A-weighted level, dB: close to how loud a quiet sound seems. */
export function loudness(s: Float64Array): number {
  let sum = 0;
  for (let k = 1; k < s.length; k++) {
    const f2 = (k * RATE / FFT) ** 2;
    const a = 1.2589 * 12194 ** 2 * f2 * f2 / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
    sum += s[k] * a * a;
  }
  return db(sum);
}
