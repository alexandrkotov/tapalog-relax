// The microphone and sound files (R14). The microphone is asked for only by a
// tap on «Record» and is let go as soon as the recording ends.

import { RATE } from '../audio/nature.ts';
import { audioSession } from '../audio/engine.ts';

/** A longer file would not fit in the phone's memory once unpacked. */
export const FILE_MINUTES = 10;
const FILE_BYTES = 120e6;
/** When the length cannot be told beforehand. */
const BLIND_BYTES = 20e6;

export type FileProblem = 'unreadable' | 'long';
export class CaptureError extends Error {
  constructor(readonly why: FileProblem, detail = '') { super(why + (detail && ': ' + detail)); }
}

/** One channel at the engine's rate. */
export async function decode(blob: Blob): Promise<Float32Array<ArrayBuffer>> {
  try {
    const b = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
    const out = b.getChannelData(0).slice(), n = b.numberOfChannels;
    for (let c = 1; c < n; c++) { const d = b.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i]; }
    if (n > 1) for (let i = 0; i < out.length; i++) out[i] /= n;
    return out;
  } catch (error) { throw new CaptureError('unreadable', String(error)); }
}

/** Seconds, or null where the player does not tell. */
function lengthOf(file: Blob): Promise<number | null> {
  return new Promise(resolve => {
    const a = document.createElement('audio'), url = URL.createObjectURL(file);
    const done = (s: number | null) => { clearTimeout(timer); a.removeAttribute('src'); URL.revokeObjectURL(url); resolve(s); };
    const timer = setTimeout(() => done(null), 3000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    a.src = url;
  });
}

export async function readSoundFile(file: File): Promise<Float32Array<ArrayBuffer>> {
  if (file.size > FILE_BYTES) throw new CaptureError('long');
  const s = await lengthOf(file);
  if (s === null ? file.size > BLIND_BYTES : s > FILE_MINUTES * 60) throw new CaptureError('long');
  return decode(file);
}

export class Recording {
  private readonly parts: Blob[] = [];
  private readonly began = performance.now();
  private readonly buffer = new Float32Array(1024);
  private readonly analyser: AnalyserNode;
  private readonly recorder: MediaRecorder;
  /** All of it, once it has stopped; null when nothing came. */
  readonly result: Promise<Blob | null>;

  private constructor(private readonly stream: MediaStream, private readonly ctx: AudioContext) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(stream).connect(this.analyser);
    this.recorder = new MediaRecorder(stream);
    this.recorder.ondataavailable = e => { if (e.data.size) this.parts.push(e.data); };
    this.result = new Promise(resolve => {
      const end = () => { this.release(); resolve(this.parts.length ? new Blob(this.parts, { type: this.recorder.mimeType }) : null); };
      this.recorder.onstop = end;
      this.recorder.onerror = end;
    });
    // A call or the system takes the microphone away: what there is, is kept.
    for (const t of stream.getTracks()) t.onended = () => this.stop();
    this.recorder.start();
  }

  /** Straight from a tap. Rejects when the microphone is refused or missing. */
  static async start(): Promise<Recording> {
    audioSession('play-and-record');
    let stream: MediaStream | null = null;
    // Before the question: iOS starts a context only from the tap itself.
    const ctx = new AudioContext();
    void ctx.resume().catch(() => {});
    try {
      // As it sounds: what helps a phone call would eat the rain.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      return new Recording(stream, ctx);
    } catch (error) {
      stream?.getTracks().forEach(t => t.stop());
      void ctx.close().catch(() => {});
      audioSession('playback');
      throw error;
    }
  }

  get seconds(): number { return (performance.now() - this.began) / 1000; }
  /** 0…1 now. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.buffer);
    let sum = 0;
    for (const v of this.buffer) sum += v * v;
    return Math.sqrt(sum / this.buffer.length);
  }
  stop(): void { if (this.recorder.state !== 'inactive') this.recorder.stop(); }
  private release(): void {
    for (const t of this.stream.getTracks()) { t.onended = null; t.stop(); }
    void this.ctx.close().catch(() => {});
    audioSession('playback');
  }
}
