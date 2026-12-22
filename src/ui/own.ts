// «Own sounds» (R14, R26): record or choose a file, trim, name, save. A panel
// of its own over the library; the main strip with Play is hidden meanwhile,
// because nothing else may sound while the microphone or the preview is on.

import { joinFrames, makeLoop, OWN_MAX, OWN_MIN } from '../audio/own.ts';
import { audioSession } from '../audio/engine.ts';
import { RATE } from '../audio/nature.ts';
import { OWN_ART, OWN_NAME, type OwnArt, type OwnSounds } from '../model/own.ts';
import type { OwnId } from '../audio/sources.ts';
import { CaptureError, FILE_MINUTES, readSoundFile, decode, Recording } from '../platform/capture.ts';
import { icon } from './art.ts';
import { escape } from './dom.ts';
import { t, type MessageKey } from './i18n.ts';

export interface OwnHost {
  sounds(): OwnSounds;
  /** Saved: into the composition and back to the library. */
  saved(id: OwnId): void;
  /** Away from here. */
  leave(): void;
  render(): void;
  /** The screen must not lock while it records. */
  awake(on: boolean): void;
  megabytes(bytes: number): string;
  journal(event: string, data?: Record<string, unknown>): void;
}

type Stage = 'new' | 'denied' | 'asking' | 'record' | 'reading' | 'trim' | 'saving';
/** 65.2 → «1:05»: whole seconds that have passed. */
export const mmss = (s: number): string => { const n = Math.floor(s + 1e-6); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };

export class OwnScreen {
  private stage: Stage = 'new';
  private message = '';
  private pcm = new Float32Array(0);
  private from = 0;
  private to = 0;
  private name = '';
  private art: OwnArt = 'mic';
  /** Recorded here: it is nowhere else. */
  private recorded = false;
  private recording: Recording | null = null;
  /** A late answer from the microphone or a file of an earlier visit is dropped. */
  private visit = 0;
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private playing: 'loop' | 'join' | null = null;
  private startedAt = 0;
  private offset = 0;
  private frame = 0;
  private bars: number[] = [];
  /** The panel is redrawn only by a new stage: not under a finger or a keyboard. */
  stale = true;

  constructor(private readonly root: HTMLElement, private readonly host: OwnHost) {
    // A hidden page gets no sound from the microphone.
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.recording?.stop(); this.halt(); } });
  }

  get isRecording(): boolean { return this.recording !== null || this.stage === 'asking'; }

  private show(stage: Stage, message = ''): void {
    this.stage = stage;
    this.message = message;
    this.stale = true;
    this.host.render();
  }

  enter(): void { this.reset(); this.stale = true; }

  /** Something would be lost: ask first. */
  mayLeave(): boolean {
    if (this.stage === 'saving') return false;
    const loses = this.stage === 'record' || (this.stage === 'trim' && this.recorded);
    return !loses || confirm(t('own.dropAsk'));
  }

  /** Lets go of the microphone, the preview and the memory. */
  reset(): void {
    if (this.stage === 'new' && !this.pcm.length && !this.ctx) { this.message = ''; return; }
    this.visit++;
    const r = this.recording;
    this.recording = null;
    r?.stop();
    this.host.awake(false);
    this.halt();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pcm = new Float32Array(0);
    this.stage = 'new';
    this.message = '';
    this.recorded = false;
    this.stale = true;
  }

  // ---------- html ----------
  html(): string {
    this.stale = false;
    const head = (title: MessageKey, back = true) => `<div class="phead">${back ? `<button class="icon" data-own="back" aria-label="${t('nav.back')}">${icon('back')}</button>` : '<span></span>'}<h2>${t(title)}</h2><span></span></div>`;
    const warn = this.message ? `<p class="glass warnline" role="alert">${escape(this.message)}</p>` : '';
    switch (this.stage) {
      case 'new': return `${head('own.new')}${warn}
        <button class="way" data-own="record"><span class="orb">${icon('mic')}</span><span><b>${t('own.record')}</b><span class="mini">${t('own.recordNote')}</span></span></button>
        <button class="way" data-own="file"><span class="orb">${icon('file')}</span><span><b>${t('own.file')}</b><span class="mini">${t('own.fileNote')}</span></span></button>
        <p class="mini center">${t('own.limits', { n: OWN_MAX / 60 })}</p>`;
      case 'denied': return `${head('own.new')}<div class="glass stacked" role="alert"><b>${t('own.denied')}</b><p class="mini">${t('own.deniedNote')}</p></div>
        <button class="wide mint big" data-own="file">${t('own.file')}</button><button class="wide" data-own="record">${t('own.again')}</button>`;
      case 'asking': case 'reading': case 'saving': return `${head(this.stage === 'asking' ? 'own.record' : this.stage === 'reading' ? 'own.new' : 'own.trim', false)}<p class="mini center" role="status">${t(`own.${this.stage}`)}</p>`;
      case 'record': return `${head('own.recording', false)}<div class="rec"><time>0:00</time><div class="level" aria-hidden="true"></div>
        <button class="stopbtn" data-own="stop" aria-label="${t('own.stop')}"><i></i></button><p class="mini center">${t('own.recordHint')}</p></div><button class="wide" data-own="back">${t('save.cancel')}</button>`;
      case 'trim': {
        const listen = (k: 'loop' | 'join', key: MessageKey) => `<button data-own="${k}" aria-pressed="${this.playing === k}">${t(this.playing === k ? 'own.quiet' : key)}</button>`;
        const hand = (id: string, key: MessageKey) => `<button class="hand" id="${id}" role="slider" aria-label="${t(key)}" aria-valuemin="0" aria-valuemax="${Math.floor(this.length)}"></button>`;
        return `${head('own.trim')}${warn}
        <div class="wave" id="wave"><div class="cuts"><canvas aria-hidden="true"></canvas><div class="cut" id="cutA"></div><div class="cut" id="cutB"></div></div><div class="playhead" id="playhead" hidden></div>${hand('handA', 'own.from')}${hand('handB', 'own.to')}</div>
        <div class="between mini"><span id="tA"></span><b id="tLen"></b><span id="tB"></span></div>
        <div class="row listen">${listen('loop', 'own.listen')}${listen('join', 'own.listenJoin')}</div>
        <p class="mini">${t('own.joinNote')}</p>
        <label class="stack">${t('save.name')}<input id="ownName" maxlength="${OWN_NAME}" value="${escape(this.name)}" autocomplete="off"></label>
        <div class="arts" role="group" aria-label="${t('own.icon')}">${OWN_ART.map(a => `<button data-own="art" data-v="${a}" aria-pressed="${this.art === a}" aria-label="${t(`own.art.${a}`)}">${icon(a)}</button>`).join('')}</div>
        <button class="wide mint big" data-own="save">${t('save.ok')}</button>`;
      }
    }
  }

  /** After the panel has been drawn. */
  wake(): void {
    if (this.stage !== 'trim' || !this.root.querySelector('#wave')) return;
    this.draw();
    this.root.querySelector<HTMLInputElement>('#ownName')!.oninput = e => { this.name = (e.target as HTMLInputElement).value; };
    this.hand('#handA', true);
    this.hand('#handB', false);
  }

  /** True when the tap was on a button of this screen. */
  click(target: Element): boolean {
    const el = target.closest<HTMLElement>('[data-own]');
    if (!el) return false;
    switch (el.dataset.own) {
      case 'back': this.back(); break;
      case 'record': void this.record(); break;
      case 'stop': this.recording?.stop(); break;
      case 'file': this.pickFile(); break;
      case 'loop': case 'join': this.play(el.dataset.own); break;
      case 'art':
        this.art = el.dataset.v as OwnArt;
        for (const b of this.root.querySelectorAll('[data-own="art"]')) b.setAttribute('aria-pressed', String(b === el));
        break;
      case 'save': void this.save(); break;
    }
    return true;
  }

  back(): void {
    if (this.stage === 'new' || this.stage === 'denied') { this.host.leave(); return; }
    if (!this.mayLeave()) return;
    this.reset();
    this.show('new');
  }

  // ---------- recording ----------
  private async record(): Promise<void> {
    const visit = ++this.visit;
    this.halt();
    this.show('asking');
    let r: Recording;
    try { r = await Recording.start(); }
    catch (error) {
      this.host.journal('own-record-fail', { error: (error as Error).name, message: String((error as Error).message ?? error) });
      if (visit === this.visit) this.show('denied');
      return;
    }
    if (visit !== this.visit) { r.stop(); return; }
    this.recording = r;
    this.bars = [];
    this.host.awake(true);
    this.host.journal('own-record');
    this.show('record');
    let last = 0;
    const step = (now: number) => {
      if (this.recording !== r) return;
      this.frame = requestAnimationFrame(step);
      if (now - last < 70) return;
      last = now;
      this.meter(r);
      if (r.seconds >= OWN_MAX) r.stop();
    };
    this.frame = requestAnimationFrame(step);
    // Also with the drawing stopped (a hidden page) nothing runs on.
    const limit = setTimeout(() => r.stop(), (OWN_MAX + 1) * 1000);
    const blob = await r.result;
    clearTimeout(limit);
    if (this.recording !== r) return;
    this.recording = null;
    cancelAnimationFrame(this.frame);
    this.host.awake(false);
    await this.take(blob ? decode(blob) : Promise.reject(new CaptureError('unreadable', 'empty')), t('own.recorded'), true);
  }

  private meter(r: Recording): void {
    this.bars.push(r.level());
    if (this.bars.length > 40) this.bars.shift();
    const time = this.root.querySelector('.rec time'), level = this.root.querySelector('.rec .level');
    if (time) time.textContent = mmss(r.seconds);
    if (level) level.innerHTML = this.bars.map(v => `<i style="height:${Math.min(84, 4 + 84 * Math.pow(v * 3, 0.6)).toFixed(0)}px"></i>`).join('');
  }

  // ---------- a file ----------
  private pickFile(): void {
    document.getElementById('ownFile')?.remove();
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'ownFile';
    input.accept = 'audio/*,.m4a,.mp3,.wav,.aac';
    input.hidden = true;
    input.onchange = () => {
      const f = input.files?.[0];
      input.remove();
      if (f) void this.take(readSoundFile(f), f.name.replace(/\.[^.]+$/, '').slice(0, OWN_NAME), false);
    };
    document.body.append(input);
    input.click();
  }

  private async take(data: Promise<Float32Array<ArrayBuffer>>, name: string, recorded: boolean): Promise<void> {
    const visit = ++this.visit;
    this.halt();
    this.show('reading');
    try {
      const pcm = await data;
      if (visit !== this.visit) return;
      this.host.journal('own-in', { recorded, seconds: Math.round(pcm.length / RATE * 10) / 10 });
      if (pcm.length < OWN_MIN * RATE) { this.show('new', t('own.short', { n: OWN_MIN })); return; }
      this.pcm = pcm;
    } catch (error) {
      this.host.journal('own-in-fail', { recorded, message: String(error) });
      if (visit !== this.visit) return;
      this.show('new', error instanceof CaptureError && error.why === 'long' ? t('own.long', { n: FILE_MINUTES }) : t(recorded ? 'own.badRecording' : 'own.unreadable'));
      return;
    }
    this.from = 0;
    this.to = Math.min(OWN_MAX, this.length);
    this.name = name;
    this.art = 'mic';
    this.recorded = recorded;
    this.show('trim');
  }

  // ---------- trimming ----------
  private get length(): number { return this.pcm.length / RATE; }

  private hand(id: string, first: boolean): void {
    const el = this.root.querySelector<HTMLElement>(id)!, wave = this.root.querySelector<HTMLElement>('#wave')!;
    el.onpointerdown = e => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.halt();
      const box = wave.getBoundingClientRect(), off = e.clientX - (box.left + (first ? this.from : this.to) / this.length * box.width);
      el.onpointermove = m => this.cut(first, (m.clientX - off - box.left) / box.width * this.length);
      el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
    };
    el.onkeydown = e => {
      const by = ({ ArrowLeft: -0.5, ArrowDown: -0.5, ArrowRight: 0.5, ArrowUp: 0.5 } as Record<string, number>)[e.key];
      if (!by) return;
      e.preventDefault();
      this.halt();
      this.cut(first, (first ? this.from : this.to) + by);
    };
  }

  private cut(first: boolean, at: number): void {
    if (first) this.from = Math.max(0, this.to - OWN_MAX, Math.min(at, this.to - OWN_MIN));
    else this.to = Math.min(this.length, this.from + OWN_MAX, Math.max(at, this.from + OWN_MIN));
    this.place();
  }

  private draw(): void {
    const c = this.root.querySelector<HTMLCanvasElement>('#wave canvas')!, w = c.clientWidth, height = c.clientHeight, d = Math.min(3, devicePixelRatio || 1), n = Math.max(1, Math.floor(w / 4)), g = c.getContext('2d')!;
    const tops: number[] = [], step = this.pcm.length / n;
    for (let i = 0; i < n; i++) { let m = 0; for (let k = Math.floor(i * step); k < (i + 1) * step; k += 3) m = Math.max(m, Math.abs(this.pcm[k] ?? 0)); tops.push(m); }
    const top = Math.max(1e-4, ...tops);
    c.width = w * d;
    c.height = height * d;
    g.scale(d, d);
    g.fillStyle = '#8cdbd3';
    tops.forEach((m, i) => { const v = Math.max(2, m / top * (height - 24)); g.fillRect(i * 4 + 1, (height - v) / 2, 2.5, v); });
    this.place();
  }

  private place(): void {
    const $ = (s: string) => this.root.querySelector<HTMLElement>(s)!, a = this.from / this.length * 100, b = this.to / this.length * 100;
    if (!$('#wave')) return;
    $('#handA').style.left = a + '%';
    $('#handB').style.left = b + '%';
    $('#cutA').style.width = a + '%';
    $('#cutB').style.width = 100 - b + '%';
    for (const [id, s] of [['#handA', this.from], ['#handB', this.to]] as const) { $(id).setAttribute('aria-valuenow', s.toFixed(1)); $(id).setAttribute('aria-valuetext', mmss(s)); }
    $('#tA').textContent = mmss(this.from);
    $('#tB').textContent = mmss(this.to);
    $('#tLen').textContent = `${mmss(this.to - this.from)} · ${this.host.megabytes((this.to - this.from) * RATE * 2)}`;
  }

  // ---------- preview ----------
  /** Just as it will sound later: the same loop, the same level. */
  private play(kind: 'loop' | 'join'): void {
    const same = this.playing === kind;
    this.halt();
    if (same) return;
    audioSession('playback');
    this.ctx ??= new AudioContext();
    void this.ctx.resume().catch(() => {});
    const loop = makeLoop(this.pcm, this.from, this.to), b = this.ctx.createBuffer(1, loop.length, RATE), d = b.getChannelData(0);
    for (let i = 0; i < loop.length; i++) d[i] = loop[i] / 32768;
    const s = this.source = this.ctx.createBufferSource();
    s.buffer = b;
    s.loop = true;
    s.connect(this.ctx.destination);
    // The join is where the loop starts again: three seconds before it.
    this.offset = kind === 'join' ? Math.max(0, loop.length / RATE - 3) : 0;
    this.startedAt = this.ctx.currentTime;
    s.start(0, this.offset);
    this.playing = kind;
    this.buttons();
    const tick = () => {
      const head = this.root.querySelector<HTMLElement>('#playhead');
      if (!this.playing || !this.ctx || !head) return;
      this.frame = requestAnimationFrame(tick);
      const n = Math.round((this.to - this.from) * RATE), len = (n - joinFrames(n)) / RATE;
      head.hidden = false;
      head.style.left = (this.from + (this.offset + this.ctx.currentTime - this.startedAt) % len) / this.length * 100 + '%';
    };
    this.frame = requestAnimationFrame(tick);
  }

  halt(): void {
    if (!this.source) return;
    try { this.source.stop(); } catch { /* it had ended */ }
    this.source.disconnect();
    this.source = null;
    this.playing = null;
    cancelAnimationFrame(this.frame);
    const head = this.root.querySelector<HTMLElement>('#playhead');
    if (head) head.hidden = true;
    this.buttons();
  }

  private buttons(): void {
    for (const [kind, key] of [['loop', 'own.listen'], ['join', 'own.listenJoin']] as const) {
      const b = this.root.querySelector(`[data-own="${kind}"]`);
      if (!b) continue;
      b.setAttribute('aria-pressed', String(this.playing === kind));
      b.textContent = t(this.playing === kind ? 'own.quiet' : key);
    }
  }

  private async save(): Promise<void> {
    if (this.stage !== 'trim') return;
    this.halt();
    this.show('saving');
    try {
      const pcm = makeLoop(this.pcm, this.from, this.to), sound = await this.host.sounds().add(this.name || t('own.recorded'), this.art, pcm);
      this.host.journal('own-save', { id: sound.id, seconds: Math.round(sound.seconds * 10) / 10, recorded: this.recorded });
      this.stage = 'new';
      this.reset();
      this.host.saved(sound.id);
    } catch (error) {
      this.host.journal('own-save-fail', { message: String(error) });
      this.show('trim', t('own.saveFail'));
    }
  }
}
