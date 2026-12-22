// The map of sounds (R43, R44): a tab of the mixer. The listener is in the
// middle; a dragged icon changes the side and the distance; only the chosen
// moving sound shows its path. The audio thread owns the movement: the map
// follows its phase (03-Architecture §05) and draws only while it is visible.

import { phaseIds, type CoreStatus } from '../audio/protocol.ts';
import type { SoundId } from '../audio/sources.ts';
import {
  cleanPlace, defaultPlace, drawnPath, EDGE, goesBack, INNER, isAround, isLoop, kindOf, movesItself, pathPoint, periodOf, PHASE, phaseNear, placeAt,
  ROUTES, shiftPath, within, type Place, type Point, type Route,
} from '../audio/space.ts';
import type { Layer, Recipe } from '../model/recipe.ts';
import { sourceIcon, sourceTint } from './art.ts';
import { escape } from './dom.ts';
import { sourceName, t, type MessageKey } from './i18n.ts';

export interface MapHost {
  /** What sounds now: the original while comparing. */
  recipe(): Recipe;
  /** One undoable change; undefined = the sound's own way. */
  place(source: SoundId, place: Place | undefined, what: string): void;
  hold(source: SoundId, at: Point | null): void;
  phase(source: SoundId, phase: number): void;
  playing(): boolean;
  asleep(source: SoundId): boolean;
  /** A finger is on the map: nothing may be redrawn under it. */
  busy(on: boolean): void;
  render(): void;
  seconds(n: number): string;
}

const GLYPH: Record<Route, string> = {
  circle: 'M15 3a7 7 0 1 1-6 3.4M9 2.5V6.8H13.2', arc: 'M4 16Q15-3 26 16M26 16L25.6 11M26 16L21.4 14', pass: 'M3 10H27M22 5.5L27 10L22 14.5',
  near: 'M26 3L13 13M13 13V7.6M13 13H18.6M7 16.5h.01', far: 'M10 14L24 4M24 4H18.4M24 4V9.4M6 17h.01',
};
/** A touch that moves less is a tap, px. */
const SLOP = 5;
const isRoute = (m: string): m is Route => (ROUTES as readonly string[]).includes(m);
const placeOf = (l: Layer): Place => l.place ?? defaultPlace(l.source);

interface Drag {
  source: SoundId;
  pointer: number;
  from: Point;
  /** Icon's middle minus the finger. */
  offset: Point;
  /** Where the icon was. */
  start: Point;
  place: Place;
  /** Now under the finger; null until it has really moved. */
  at: Point | null;
  /** The place while moving: the path goes along with the finger. */
  next: Place;
  line: Point[] | null;
}

export class SoundMap {
  private chosen: SoundId | null = null;
  /** The next stroke over the map draws a path for the chosen sound. */
  private drawing = false;
  private drag: Drag | null = null;
  private readonly u = new Map<SoundId, number>();
  /** Until then a status may still tell the phase from before our change. */
  private guard = 0;
  private frame = 0;
  private last = 0;
  private said = 0;
  private shown: { place: Place; back: boolean; line: number } | null = null;

  constructor(private readonly root: HTMLElement, private readonly host: MapHost) {
    root.addEventListener('pointerdown', e => this.down(e));
    addEventListener('pointermove', e => this.move(e));
    addEventListener('pointerup', e => this.up(e, true));
    addEventListener('pointercancel', e => this.up(e, false));
  }

  private layer(source = this.chosen, r = this.host.recipe()): Layer | undefined {
    return r.layers.find(l => l.source === source);
  }

  private select(r: Recipe): Layer | undefined {
    const now = this.layer(this.chosen, r);
    if (now) return now;
    this.drawing = false;
    const first = r.layers.find(l => l.on && kindOf(l.source, placeOf(l))) ?? r.layers.find(l => l.on) ?? r.layers[0];
    this.chosen = first?.source ?? null;
    return first;
  }

  // ---------- html ----------
  html(r: Recipe): string {
    const l = this.select(r);
    if (!l) return `<p class="mini">${t('mixer.empty')}</p>`;
    const pins = r.layers.map(x => `<button class="pin ${x === l ? 'sel' : ''} ${x.on ? '' : 'off'}" style="--c:${sourceTint(x.source)}" data-pin="${x.source}" aria-pressed="${x === l}" aria-label="${escape(sourceName(x.source))}"><i>${sourceIcon(x.source)}</i></button>`).join('');
    this.shown = null;
    return `<div class="map ${this.drawing ? 'drawing' : ''}" id="map">
      <svg class="field" viewBox="-100 -100 200 200" aria-hidden="true"><defs><radialGradient id="mapfield"><stop offset="0" stop-color="#1b4354"/><stop offset=".42" stop-color="#143341"/><stop offset="1" stop-color="#0c1f2b"/></radialGradient></defs>
       <circle r="99" fill="url(#mapfield)" stroke="#ffffff26" stroke-width=".6"/><circle r="70" fill="none" stroke="#ffffff14" stroke-width=".6"/><circle r="${INNER * 100}" fill="#8cdbd30f" stroke="#8cdbd340" stroke-width=".6"/>
       <text class="side" x="-94" y="2">${t('map.left')}</text><text class="side" x="94" y="2" text-anchor="end">${t('map.right')}</text>
       <g id="mapPath"></g>
       <g fill="none" stroke="#eff7fa" stroke-width="1.3" stroke-linecap="round"><circle r="5.6" fill="#24505f"/><path d="M-5.6-1q-2 1 0 2.6M5.6-1q2 1 0 2.6M-1.4-5.5L0-8.2L1.4-5.5"/></g></svg>
      ${pins}</div>
     <p class="mini maphint" id="mapHint">${t(!this.drawing ? 'map.hint' : placeOf(l).move === 'draw' ? 'map.redraw' : 'map.draw.hint')}</p>
     ${this.card(l)}`;
  }

  private card(l: Layer): string {
    const id = l.source, p = placeOf(l), name = escape(sourceName(id));
    const mode = this.drawing ? 'draw' : isRoute(p.move) ? 'route' : p.move;
    const modes = ['still', ...(movesItself(id) ? ['auto'] : []), 'route', 'draw'];
    return `<div class="mapcard glass"><div class="head"><div class="name"><span class="srcicon" style="--c:${sourceTint(id)}">${sourceIcon(id)}</span>${name}<span class="mini" id="mapWhere">${this.words(l)}</span></div>
       <span class="pct" id="pct-${id}">${l.on ? l.level + '%' : t('mixer.off')}</span></div>
      <input type="range" min="0" max="100" value="${l.level}" data-level="${id}" aria-label="${t('mixer.level', { name })}" aria-valuetext="${l.level}%">
      <div class="moves ${modes.length > 3 ? 'four' : ''}" role="group" aria-label="${t('map.moves')}">${modes.map(m => `<button data-map="${m}" aria-pressed="${m === mode}">${t(('map.' + m) as MessageKey)}</button>`).join('')}</div>
      ${mode === 'route' ? `<div class="routes">${ROUTES.map(r => `<button data-route="${r}" aria-pressed="${p.move === r}"><svg viewBox="0 0 30 20" aria-hidden="true"><path d="${GLYPH[r]}"/></svg>${t(('map.' + r) as MessageKey)}</button>`).join('')}</div>` : ''}
      ${kindOf(id, p) ? `<label class="mapspeed"><span>${t('map.speed')}</span><input type="range" min="0" max="100" value="${p.speed}" id="mapSpeed" aria-label="${t('map.speed')}: ${name}" aria-valuetext="${this.period(l)}"></label>` : ''}
      <div class="under"><span class="mini" id="mapPeriod">${this.period(l)}</span><button data-map="reset" ${l.place ? '' : 'hidden'}>${t('map.reset')}</button></div></div>`;
  }

  private period(l: Layer): string {
    const p = placeOf(l), id = l.source, kind = kindOf(id, p);
    if (!kind) return t('map.fixed');
    const s = periodOf(id, p);
    return kind === 'perch' ? t('map.perch', { t: this.host.seconds(Math.round(s / 4)) }) : t(isLoop(id, p) ? 'map.loop' : 'map.there', { t: this.host.seconds(s) });
  }

  private words(l: Layer): string {
    if (this.host.asleep(l.source)) return t('mixer.asleep');
    const p = placeOf(l), d = this.drag?.source === l.source ? this.drag.at : null;
    if (d ? Math.hypot(d[0], d[1]) < INNER : isAround(l.source, p)) return t('map.around');
    const [x, y] = d ?? this.at(l, p), r = Math.hypot(x, y);
    const side = x < -0.55 ? 'map.left' : x < -0.18 ? 'map.leftish' : x > 0.55 ? 'map.right' : x > 0.18 ? 'map.rightish' : 'map.middle';
    return t(side) + ', ' + t(r < 0.55 ? 'map.close' : r < 0.78 ? 'map.away' : 'map.distant');
  }

  // ---------- movement ----------
  private phaseOf(id: SoundId): number { return this.u.get(id) ?? PHASE; }
  private at(l: Layer, p: Place): Point {
    const out: [number, number] = [0, 0];
    placeAt(l.source, p, this.phaseOf(l.source), out);
    return out;
  }

  /** Phases as the audio thread has them, a few times a second. */
  status(s: CoreStatus): void {
    if (performance.now() < this.guard) return;
    phaseIds(s).forEach((id, k) => {
      if (!id) return;
      const phase = s.phases[k], now = this.phaseOf(id);
      const off = phase - now - Math.round(phase - now);
      // Messages come unevenly: small differences are smoothed away.
      this.u.set(id, this.frame && Math.abs(off) < 0.02 ? (now + off * 0.25 + 1) % 1 : phase);
    });
  }

  private setPhase(id: SoundId, phase: number): void {
    this.u.set(id, phase);
    this.guard = performance.now() + 400;
    this.host.phase(id, phase);
  }

  /** After each redraw of the panel: runs while the map is on the screen. */
  wake(): void {
    if (this.frame || !this.root.querySelector('#map')) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(now => this.tick(now));
  }

  private tick(now: number): void {
    const map = this.root.querySelector<HTMLElement>('.panel.open #map');
    if (!map) { this.frame = 0; return; }
    const dt = Math.min(0.25, Math.max(0, now - this.last) / 1000), r = this.host.recipe(), R = map.clientWidth / 2;
    this.last = now;
    if (this.host.playing()) {
      for (const l of r.layers) {
        const p = placeOf(l);
        if (kindOf(l.source, p) && this.drag?.source !== l.source) this.u.set(l.source, (this.phaseOf(l.source) + dt / periodOf(l.source, p)) % 1);
      }
    }
    // All around: seats on a small ring, none of them beside the listener's ears.
    const seated = r.layers.filter(l => isAround(l.source, placeOf(l)) && !(this.drag?.source === l.source && this.drag.at));
    for (const pin of map.querySelectorAll<HTMLElement>('.pin')) {
      const l = this.layer(pin.dataset.pin as SoundId, r);
      pin.classList.toggle('gone', !l);
      if (!l) continue;
      let p: Point;
      const seat = seated.indexOf(l);
      if (this.drag?.source === l.source && this.drag.at) p = this.drag.at;
      else if (seat >= 0) { const w = Math.PI * (0.5 + 2 * seat / seated.length); p = [0.285 * Math.cos(w), 0.285 * Math.sin(w)]; }
      else p = this.at(l, placeOf(l));
      pin.style.transform = `translate(${(p[0] * R).toFixed(2)}px,${(p[1] * R).toFixed(2)}px)`;
    }
    this.path(map, this.layer(this.chosen, r));
    if (now - this.said > 250) {
      this.said = now;
      const l = this.layer(this.chosen, r), where = this.root.querySelector('#mapWhere');
      if (l && where) { const w = this.words(l); if (where.textContent !== w) where.textContent = w; }
    }
    this.frame = requestAnimationFrame(x => this.tick(x));
  }

  /** Dashes and arrows only for the chosen moving sound; on the way back the arrows turn. */
  private path(map: HTMLElement, l: Layer | undefined): void {
    const g = map.querySelector('#mapPath');
    if (!g) return;
    if (!l) { g.replaceChildren(); this.shown = null; return; }
    const id = l.source, d = this.drag?.source === id ? this.drag : null, p = d?.at && !d.line ? d.next : placeOf(l), line = d?.line ?? null;
    const back = goesBack(id, p, this.phaseOf(id)), count = line?.length ?? 0;
    if (this.shown && this.shown.place === p && this.shown.back === back && this.shown.line === count) return;
    this.shown = { place: p, back, line: count };
    const text = (q: readonly Point[]) => 'M' + q.map(v => (v[0] * 100).toFixed(1) + ' ' + (v[1] * 100).toFixed(1)).join('L');
    let dash = '', arrows = '';
    if (line) dash = line.length > 1 ? text(line) : '';
    else if (kindOf(id, p)) {
      const n = 96, q: Point[] = [];
      for (let i = 0; i <= n; i++) { const out: [number, number] = [0, 0]; pathPoint(id, p, i / n, out); q.push(out); }
      dash = text(q);
      const s = back ? -1 : 1;
      for (const u of [0.17, 0.5, 0.83]) {
        const i = Math.round(u * n), a = q[i - 2], b = q[i + 2], w = Math.atan2((b[1] - a[1]) * s, (b[0] - a[0]) * s) * 180 / Math.PI;
        arrows += `<path class="arrow" d="M-3.2-3.6L2.4 0L-3.2 3.6" transform="translate(${(q[i][0] * 100).toFixed(1)} ${(q[i][1] * 100).toFixed(1)}) rotate(${w.toFixed(1)})"/>`;
      }
    }
    g.innerHTML = dash ? `<g fill="none" stroke="${sourceTint(id)}" stroke-linecap="round" stroke-linejoin="round"><path d="${dash}" stroke-width="1.1" stroke-dasharray="1.2 4.2" opacity=".8"/><g stroke-width="1.7">${arrows}</g></g>` : '';
  }

  // ---------- hands ----------
  private spot(e: PointerEvent): Point {
    const b = this.root.querySelector('#map')!.getBoundingClientRect(), R = b.width / 2 || 1;
    return [(e.clientX - b.left - R) / R, (e.clientY - b.top - R) / R];
  }

  private choose(id: SoundId): void {
    if (id === this.chosen) return;
    this.chosen = id;
    this.drawing = false;
    // In place: the icon under the finger must stay the same element.
    const l = this.layer()!, map = this.root.querySelector('#map');
    if (!map) return;
    map.classList.remove('drawing');
    for (const pin of map.querySelectorAll<HTMLElement>('.pin')) {
      pin.classList.toggle('sel', pin.dataset.pin === id);
      pin.setAttribute('aria-pressed', String(pin.dataset.pin === id));
    }
    this.root.querySelector('#mapHint')!.textContent = t('map.hint');
    this.root.querySelector('.mapcard')!.outerHTML = this.card(l);
  }

  private down(e: PointerEvent): void {
    const target = e.target as Element;
    if (this.drag || e.button > 0 || !target.closest('#map')) return;
    const from = this.spot(e), pin = target.closest<HTMLElement>('.pin');
    if (pin) {
      const id = pin.dataset.pin as SoundId;
      this.choose(id);
      const l = this.layer(id);
      if (!l) return;
      const p = placeOf(l), b = this.root.querySelector(`[data-pin="${id}"] i`)!.getBoundingClientRect(), m = this.root.querySelector('#map')!.getBoundingClientRect(), R = m.width / 2 || 1;
      const start: Point = [(b.left + b.width / 2 - m.left - R) / R, (b.top + b.height / 2 - m.top - R) / R];
      this.drag = { source: id, pointer: e.pointerId, from, offset: [start[0] - from[0], start[1] - from[1]], start, place: p, at: null, next: p, line: null };
    } else if (this.drawing && this.chosen && Math.hypot(from[0], from[1]) < 1) {
      const l = this.layer()!, at = within(from);
      this.drag = { source: this.chosen, pointer: e.pointerId, from, offset: [0, 0], start: from, place: placeOf(l), at, next: placeOf(l), line: [at] };
      this.host.hold(this.chosen, at);
    } else return;
    this.host.busy(true);
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    if (!this.root.querySelector('#map')) { this.up(e, false); return; }
    const f = this.spot(e);
    if (!d.line && !d.at && Math.hypot(f[0] - d.from[0], f[1] - d.from[1]) * this.root.querySelector('#map')!.clientWidth / 2 < SLOP) return;
    const at = within([f[0] + d.offset[0], f[1] + d.offset[1]]);
    d.at = at;
    if (d.line) {
      const q = d.line[d.line.length - 1];
      if (Math.hypot(at[0] - q[0], at[1] - q[1]) > 0.025) d.line.push(at);
    } else d.next = this.moved(d, at);
    this.host.hold(d.source, at);
  }

  /** The place after a drag: the path goes along. */
  private moved(d: Drag, at: Point): Place {
    const p = d.place, by: Point = [at[0] - d.start[0], at[1] - d.start[1]];
    switch (kindOf(d.source, p)) {
      case null: return { ...p, move: 'still', at: Math.hypot(at[0], at[1]) < INNER ? null : within(at, EDGE) };
      case 'draw': return { ...p, path: shiftPath(p.path!, by) };
      case 'flit': case 'perch': return { ...p, at: within([p.at![0] + by[0], p.at![1] + by[1]], INNER) };
      default: return { ...p, at: within(at, EDGE) };
    }
  }

  private up(e: PointerEvent, done: boolean): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    this.host.busy(false);
    this.shown = null;
    if (d.line) {
      const drawn = done ? drawnPath(d.line) : null;
      if (drawn) {
        this.drawing = false;
        this.change(d.source, { move: 'draw', at: null, speed: d.place.speed, path: drawn.path, ...(drawn.loop ? { loop: true as const } : {}) }, 0, 'draw');
      }
    } else if (d.at && done) {
      const next = cleanPlace(d.source, d.next) ?? defaultPlace(d.source);
      this.change(d.source, d.next, kindOf(d.source, next) ? phaseNear(d.source, next, d.at, this.phaseOf(d.source)) : null, 'drag');
    }
    if (d.at) this.host.hold(d.source, null);
    this.host.render();
  }

  private change(id: SoundId, p: Place, phase: number | null, what: string): void {
    this.host.place(id, cleanPlace(id, p), what);
    if (phase !== null) this.setPhase(id, phase);
  }

  /** Buttons of the map; true when it was one. */
  click(target: Element): boolean {
    const b = target.closest<HTMLElement>('[data-pin],[data-map],[data-route]');
    if (!b) return false;
    if (b.dataset.pin) { this.choose(b.dataset.pin as SoundId); return true; }
    const l = this.layer();
    if (!l) return true;
    const id = l.source, p = placeOf(l), around = isAround(id, p), at = this.at(l, p), speed = p.speed;
    const here = around ? null : within(at, EDGE);
    if (b.dataset.route) {
      const next: Place = { move: b.dataset.route as Route, at: here ?? [-0.5, -0.5], speed };
      this.change(id, next, phaseNear(id, next, at, 0), b.dataset.route);
    } else {
      const mode = b.dataset.map!;
      this.drawing = mode === 'draw';
      if (mode === 'still' && p.move !== 'still') this.change(id, { move: 'still', at: here, speed: defaultPlace(id).speed }, null, mode);
      else if (mode === 'auto' && p.move !== 'auto') { const own = { ...defaultPlace(id), speed }; this.change(id, own, phaseNear(id, own, at, 0), mode); }
      else if (mode === 'route' && !isRoute(p.move)) this.change(id, { move: 'circle', at: here ?? [-0.5, -0.5], speed }, 0, mode);
      else if (mode === 'reset') this.change(id, defaultPlace(id), PHASE, mode);
    }
    this.host.render();
    // The buttons are below the map: on a small screen it may have scrolled away.
    if (this.drawing) this.root.querySelector('#map')?.scrollIntoView({ block: 'nearest' });
    return true;
  }

  /** The speed slider moves: only its words change, the slider stays under the finger. */
  speed(): void {
    const l = this.layer();
    if (!l) return;
    const text = this.period(l), out = this.root.querySelector('#mapPeriod');
    if (out) out.textContent = text;
    this.root.querySelector('#mapSpeed')?.setAttribute('aria-valuetext', text);
  }
  get source(): SoundId | null { return this.chosen; }

  /** Arrow keys move the icon in hand. */
  key(e: KeyboardEvent): void {
    const pin = (e.target as Element).closest<HTMLElement>('.pin');
    const by = ({ ArrowLeft: [-0.08, 0], ArrowRight: [0.08, 0], ArrowUp: [0, -0.08], ArrowDown: [0, 0.08] } as Record<string, Point>)[e.key];
    if (!pin || !by || this.drag) return;
    e.preventDefault();
    const id = pin.dataset.pin as SoundId, l = this.layer(id);
    if (!l) return;
    this.chosen = id;
    const p = placeOf(l), around = isAround(id, p);
    // Out of the inner circle and back in with one press.
    const start = around ? [by[0] * 4.5, by[1] * 4.5] as Point : this.at(l, p);
    const at = within([start[0] + by[0], start[1] + by[1]]);
    const next = this.moved({ source: id, pointer: 0, from: start, offset: [0, 0], start, place: p, at, next: p, line: null }, Math.hypot(at[0], at[1]) < EDGE && !around ? [0, 0] : within(at, around ? EDGE : 0));
    this.change(id, next, kindOf(id, next) ? phaseNear(id, next, at, this.phaseOf(id)) : null, 'key');
    this.host.render();
    this.root.querySelector<HTMLElement>(`[data-pin="${id}"]`)?.focus({ preventScroll: true });
  }
}
