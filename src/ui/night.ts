// Night clock (R29–R31, R33, R49, R50): black screen or dimmed scene, hours
// and minutes only, steady colon, a slow small drift. Gestures act on the
// session; one tap always shows the way back, whatever gestures are off.
// The clock lives in the app while the screen is on: iOS never shows it over
// the system lock screen, and the sound under that lock is a separate matter.

import type { Journal } from '../platform/journal.ts';
import { charging, ScreenKeeper } from '../platform/wakelock.ts';
import { CLOCK_COLORS, CLOCK_STEPS, clockPercent, type AppSettings, type NightAfter } from '../model/settings.ts';
import { HOLD_STOP_FADE, type Session } from '../session/session.ts';
import { h } from './dom.ts';
import { t } from './i18n.ts';

/** Hours and minutes in the reader's hour cycle, without seconds or AM/PM (R31). */
/** Hours and minutes; without a locale in the phone's own 12/24-hour format,
 *  whatever the language of the app. */
export function clockText(date: Date, locale?: string): string {
  const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).formatToParts(date);
  const hour = parts.find(p => p.type === 'hour')?.value ?? String(date.getHours());
  const minute = parts.find(p => p.type === 'minute')?.value ?? String(date.getMinutes()).padStart(2, '0');
  return hour + ':' + minute;
}

/** Opacity of the digits for a brightness percent: 0 hides them (R31). */
export function digitOpacity(percent: number): number {
  return percent <= 0 ? 0 : Math.sqrt(percent / 100);
}

export interface NightHost {
  session: Session;
  journal: Journal;
  keeper: ScreenKeeper;
  settings(): AppSettings;
  save(): void;
  /** Master changed by the horizontal gesture: send it to the engine. */
  masterChanged(): void;
  sceneArt(): string;
  closed(): void;
}

const DOUBLE_MS = 330;
const HOLD_MS = 2000;
const MOVE_PX = 8;
const STEP_PX = 18;

/** R30: does the clock keep the screen on while nothing sounds? «Auto» only on reported charging. */
export function keepsClock(after: NightAfter, charging: boolean | null): boolean {
  return after === 'keep' || (after === 'auto' && charging === true);
}

export class NightClock {
  private el: HTMLElement | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private buttonsTimer: ReturnType<typeof setTimeout> | null = null;
  private tapTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTap = 0;
  private drag: { x: number; y: number; level: number; master: number; moved: boolean; state: string; held: boolean } | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private lastState = '';
  private themeBefore = '';
  /** Opened from the settings preview: closing returns there. */
  preview = false;

  constructor(private readonly host: NightHost) {}

  get open(): boolean {
    return !!this.el;
  }

  show(why: 'idle' | 'preview'): void {
    if (this.el) return;
    const st = this.host.settings();
    this.preview = why === 'preview';
    const el = h('div', { id: 'night', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('night.title') });
    el.innerHTML = `${st.night.mode === 'scene' ? `<div class="night-bg">${this.host.sceneArt()}</div>` : ''}
      <div class="digits" aria-hidden="true"></div>
      <p class="night-msg" aria-live="polite"></p>
      <div class="night-buttons" hidden></div>
      <button class="sr" data-night="exit">${t('night.exit')}</button>`;
    document.body.append(el);
    this.el = el;
    document.documentElement.classList.add('night-on');
    const meta = document.querySelector('meta[name="theme-color"]');
    this.themeBefore = meta?.getAttribute('content') ?? '';
    meta?.setAttribute('content', '#000000');
    this.bind(el);
    this.paint();
    this.drift();
    this.timers.push(setInterval(() => this.paint(), 5000), setInterval(() => this.drift(), 60000));
    this.lastState = this.host.session.state;
    this.unsubscribe = this.host.session.onChange(() => this.sessionChanged());
    void this.host.keeper.keep(true, 'night-' + why);
    this.host.journal.add('night-open', { why, mode: st.night.mode, level: st.night.level, percent: clockPercent(st.night.level), session: this.host.session.state });
    if (!st.night.guideSeen) this.guide();
  }

  close(): void {
    if (!this.el) return;
    for (const id of this.timers) clearInterval(id);
    this.timers = [];
    for (const id of [this.flashTimer, this.buttonsTimer, this.tapTimer, this.holdTimer]) if (id) clearTimeout(id);
    this.unsubscribe?.();
    this.el.remove();
    this.el = null;
    document.documentElement.classList.remove('night-on');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', this.themeBefore || '#07121c');
    void this.host.keeper.keep(false, 'night-close');
    this.host.journal.add('night-close', { session: this.host.session.state });
    this.host.closed();
  }

  /** Settings changed while open (colour, level, background). */
  paint(): void {
    const el = this.el;
    if (!el) return;
    const n = this.host.settings().night;
    const digits = el.querySelector<HTMLElement>('.digits')!;
    digits.textContent = clockText(new Date());
    const color = CLOCK_COLORS[n.color] ?? CLOCK_COLORS[0];
    const op = digitOpacity(clockPercent(n.level));
    digits.style.color = color;
    digits.style.opacity = String(op);
    el.style.setProperty('--night-color', color);
    const bg = el.querySelector<HTMLElement>('.night-bg');
    if (bg) bg.style.opacity = String(n.bg / 100);
  }

  /** Slow small shift so the same pixels are not lit all night (R31). */
  private drift(): void {
    const d = this.el?.querySelector<HTMLElement>('.digits');
    if (!d) return;
    const x = Math.round((Math.random() * 2 - 1) * 10), y = Math.round((Math.random() * 2 - 1) * 14);
    d.style.transform = `translate(${x}px, ${y}px)`;
  }

  private flash(text: string): void {
    const m = this.el?.querySelector<HTMLElement>('.night-msg');
    if (!m) return;
    m.textContent = text;
    m.classList.add('on');
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => m.classList.remove('on'), 3200);
  }

  private buttons(): void {
    const b = this.el?.querySelector<HTMLElement>('.night-buttons');
    if (!b) return;
    const s = this.host.session, n = this.host.settings().night;
    const extra = s.state === 'playing' || s.state === 'paused' || s.state === 'interrupted'
      ? `<button data-night="extend">${t('player.extend')}</button><button data-night="stop">${t('player.stop')}</button>`
      : s.state === 'ended' ? `<button data-night="again">${t('night.again')}</button>` : '';
    b.innerHTML = `<button data-night="exit">${t('night.exit')}</button>${extra}`;
    b.hidden = false;
    // Dim like the digits, but never invisible: this is the way out at 0 %.
    b.style.opacity = String(Math.max(0.35, digitOpacity(clockPercent(n.level))));
    if (this.buttonsTimer) clearTimeout(this.buttonsTimer);
    this.buttonsTimer = setTimeout(() => { b.hidden = true; }, 6000);
  }

  private guide(): void {
    const el = this.el;
    if (!el) return;
    const g = this.host.settings().night.gestures;
    const box = h('div', { class: 'night-guide', role: 'note' });
    box.innerHTML = `<h3>${t('night.guide.title')}</h3><ul>
      <li>${t('night.guide.tap')}</li>
      ${g.double ? `<li>${t('night.guide.double')}</li>` : ''}
      ${g.vertical ? `<li>${t('night.guide.vertical')}</li>` : ''}
      ${g.horizontal ? `<li>${t('night.guide.horizontal')}</li>` : ''}
      ${g.hold ? `<li>${t('night.guide.hold')}</li>` : ''}</ul>
      <button data-night="guide-ok">${t('night.guide.ok')}</button>`;
    el.append(box);
  }

  /** Show the guide again from the settings (R50). */
  showGuide(): void {
    const seen = this.host.settings().night.guideSeen;
    if (!this.el) this.show('preview');
    // show() adds the guide itself only the first time.
    if (seen || this.el?.querySelectorAll('.night-guide').length === 0) this.guide();
  }

  private sessionChanged(): void {
    const s = this.host.session;
    if (s.state === this.lastState) return;
    const was = this.lastState;
    this.lastState = s.state;
    if (s.state === 'ended' && (was === 'playing' || was === 'paused' || was === 'interrupted')) void this.silent('night-end');
    // No sound for now (a pause from the lock screen, headphones in the case,
    // a call): the clock follows «After the timer» instead of lighting a
    // silent room all night (iPhone, 20.12.2026). Back to playing: held again.
    else if ((s.state === 'paused' || s.state === 'interrupted') && was === 'playing') void this.silent('night-pause');
    else if (s.state === 'playing' && (was === 'paused' || was === 'interrupted')) void this.host.keeper.keep(true, 'night-resume');
  }

  /** R30: after the timer — allow locking, keep the clock, or keep it only on confirmed charging. */
  private async silent(ev: 'night-end' | 'night-pause'): Promise<void> {
    const after = this.host.settings().night.after;
    const power = after === 'auto' ? await charging() : null;
    const keep = keepsClock(after, power);
    // The sound may have come back while charging() was answering.
    if (ev === 'night-pause' && this.host.session.state === 'playing') return;
    this.host.journal.add(ev, { after, charging: power, keep });
    if (!keep) await this.host.keeper.keep(false, ev);
  }

  private act(what: string): void {
    const s = this.host.session;
    switch (what) {
      case 'exit': this.close(); break;
      case 'extend': s.extend(); this.flash(t('night.extended')); break;
      case 'stop': s.stop(HOLD_STOP_FADE); this.flash(t('night.stopped')); break;
      case 'again': this.again(); break;
      case 'guide-ok': {
        this.el?.querySelector('.night-guide')?.remove();
        const st = this.host.settings();
        if (!st.night.guideSeen) { st.night.guideSeen = true; this.host.save(); }
        break;
      }
    }
    if (what !== 'exit' && what !== 'guide-ok') this.el?.querySelector<HTMLElement>('.night-buttons')?.setAttribute('hidden', '');
  }

  /** R49: the clock keeps the screen dark; the night repeat starts quietly. */
  private again(): void {
    const s = this.host.session;
    if (s.active) return;
    void s.startNight();
    this.flash(t('night.againDone'));
    void this.host.keeper.keep(true, 'night-again');
  }

  private bind(el: HTMLElement): void {
    el.addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-night]');
      if (b) { e.stopPropagation(); this.act(b.dataset.night!); }
    });
    el.addEventListener('pointerdown', e => {
      if ((e.target as Element).closest('button, .night-guide')) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const st = this.host.settings();
      // The gesture is decided by the state at the start of the touch (03-Architecture §04).
      this.drag = { x: e.clientX, y: e.clientY, level: st.night.level, master: st.master, moved: false, state: this.host.session.state, held: false };
      if (this.holdTimer) clearTimeout(this.holdTimer);
      if (st.night.gestures.hold && this.host.session.active) {
        this.holdTimer = setTimeout(() => {
          if (!this.drag || this.drag.moved) return;
          this.drag.held = true;
          this.host.journal.add('night-gesture', { g: 'hold' });
          this.host.session.stop(HOLD_STOP_FADE);
          this.flash(t('night.stopped'));
        }, HOLD_MS);
      }
    });
    el.addEventListener('pointermove', e => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = d.y - e.clientY;
      if (!d.moved && Math.hypot(dx, dy) < MOVE_PX) return;
      d.moved = true;
      if (this.holdTimer) { clearTimeout(this.holdTimer); this.holdTimer = null; }
      const st = this.host.settings();
      if (Math.abs(dy) >= Math.abs(dx)) {
        if (!st.night.gestures.vertical) return;
        const level = Math.max(0, Math.min(CLOCK_STEPS - 1, d.level + Math.round(dy / STEP_PX)));
        if (level !== st.night.level) {
          st.night.level = level;
          this.paint();
          this.flash(t('night.brightness', { n: clockPercent(level) }));
        }
      } else {
        if (!st.night.gestures.horizontal) return;
        const master = Math.round(Math.max(0, Math.min(100, d.master + dx / 3)));
        if (master !== st.master) {
          st.master = master;
          this.host.masterChanged();
          this.flash(t('night.volume', { n: master }));
        }
      }
    });
    const end = (cancel: boolean) => {
      const d = this.drag;
      this.drag = null;
      if (this.holdTimer) { clearTimeout(this.holdTimer); this.holdTimer = null; }
      if (!d || cancel) return;
      const st = this.host.settings();
      if (d.moved) {
        if (st.night.level !== d.level || st.master !== d.master) {
          this.host.journal.add('night-gesture', { g: st.night.level !== d.level ? 'vertical' : 'horizontal', level: st.night.level, master: st.master });
          this.host.save();
        }
        return;
      }
      if (d.held) return;
      const now = performance.now();
      if (now - this.lastTap < DOUBLE_MS && st.night.gestures.double) {
        this.lastTap = 0;
        if (this.tapTimer) { clearTimeout(this.tapTimer); this.tapTimer = null; }
        this.double(d.state);
        return;
      }
      this.lastTap = now;
      if (this.tapTimer) clearTimeout(this.tapTimer);
      // One tap shows the dim buttons, the way back included (R50).
      this.tapTimer = setTimeout(() => { this.tapTimer = null; this.buttons(); }, st.night.gestures.double ? DOUBLE_MS + 10 : 0);
    };
    el.addEventListener('pointerup', () => end(false));
    el.addEventListener('pointercancel', () => end(true));
  }

  /** Double tap: +15 min while a session runs, «Sleep again» after the end — never both. */
  private double(state: string): void {
    this.host.journal.add('night-gesture', { g: 'double', state });
    if (state === 'playing' || state === 'paused' || state === 'interrupted') {
      this.host.session.extend();
      this.flash(t('night.extended'));
    } else if (state === 'ended') {
      // R49: only after a session ended, never as a first start from the preview.
      this.again();
    }
  }
}
