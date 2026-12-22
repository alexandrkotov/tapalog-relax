// «Create an atmosphere» (R39–R41): made-up mixes to listen to, keep and edit,
// and which sounds to offer more often or never. While it is listened to, a
// mix plays instead of the open composition, which itself does not change.

import { SOURCE_IDS, type SourceId } from '../audio/sources.ts';
import { compose, KINDS, MadeHistory, setTaste, tasteOf, usedBy, type Kind, type Preferences, type Taste } from '../model/composer.ts';
import type { Recipe, TimerConfig } from '../model/recipe.ts';
import type { SessionState } from '../session/session.ts';
import { icon, sourceIcon, sourceTint } from './art.ts';
import { escape } from './dom.ts';
import { lang, sourceName, sourceNote, t, type MessageKey } from './i18n.ts';

/** The fade-in of a mix that is only listened to, seconds. */
const TRY_ATTACK = 2;

export interface AtmosphereHost {
  stored(): unknown;
  store(history: { kind: Kind; list: unknown[]; at: number }): void;
  preferences(): Preferences;
  setPreferences(p: Preferences): void;
  /** The timer of the open composition: a made-up mix takes it over. */
  timer(): TimerConfig;
  state(): SessionState;
  /** Play or pause, straight from the tap. */
  toggle(): void;
  pause(): void;
  stop(): void;
  /** What plays has changed. */
  apply(glide: boolean): void;
  has(id: string): boolean;
  /** Into the collection; returns the id. */
  save(name: string, recipe: Recipe): string;
  open(id: string): void;
  journal(event: string, data: Record<string, unknown>): void;
  render(): void;
  /** A still picture of a scene. */
  picture(scene: Recipe['scene']): string;
  /** The sheet with a sound's preferences. */
  sound(id: SourceId): void;
}

const ACTIVE: readonly SessionState[] = ['preparing', 'playing', 'paused', 'interrupted'];
const ICONS: Record<Kind, [() => string, string]> = {
  calm: [() => icon('moon'), '#a9c8f2'], cozy: [() => sourceIcon('fire'), sourceTint('fire')],
  alive: [() => sourceIcon('birds'), sourceTint('birds')], any: [() => icon('sparks'), '#bcf4d6'],
};
const listOf = (names: string[]): string => {
  try { return new Intl.ListFormat(lang(), { type: 'conjunction' }).format(names); } catch { return names.join(', '); }
};
/** A mix is called by its sounds: «Fire, rain and owl». */
export const mixName = (r: Recipe): string => listOf(r.layers.map((l, k) => k ? sourceName(l.source).toLocaleLowerCase(lang()) : sourceName(l.source)));

export class Atmosphere {
  private history = new MadeHistory();
  /** The exclusions leave nothing to choose from. */
  private empty = false;
  /** The mix that is listened to now, and what was there before it. */
  private trial: { recipe: Recipe; before: 'silence' | 'paused' | 'playing' } | null = null;

  constructor(private readonly host: AtmosphereHost, private readonly random: () => number = Math.random) {}

  load(): void { this.history = new MadeHistory(this.host.stored()); }

  /** What plays instead of the open composition. */
  get playing(): Recipe | null { return this.trial?.recipe ?? null; }
  /** The mix on the screen, heard or not. */
  get shown(): Recipe | undefined { return this.empty ? undefined : this.history.now?.recipe; }

  private get active(): boolean { return ACTIVE.includes(this.host.state()); }

  /** The screen opens: there is always something to look at. */
  enter(): void { if (this.empty || !this.history.now) this.make(); }

  /** The screen closes: what was before comes back. */
  leave(): void {
    const was = this.trial;
    if (!was) return;
    if (!this.active) { this.trial = null; return; }
    if (was.before === 'silence') { this.host.stop(); this.trial = null; return; }
    if (was.before === 'paused') this.host.pause();
    this.trial = null;
    this.host.apply(true);
  }

  /** Another composition was opened: it takes over as it is. */
  forget(): void { this.trial = null; }

  /** The session has ended by itself or could not start. */
  sessionChanged(): void { if (this.trial && !this.active) this.trial = null; }

  private withTimer(r: Recipe): Recipe {
    const timer = this.host.timer();
    return { ...r, timer: { ...timer, attack: Math.min(timer.attack, TRY_ATTACK) } };
  }

  private follow(): void {
    const now = this.history.now;
    if (!this.trial || !now) return;
    this.trial.recipe = this.withTimer(now.recipe);
    this.host.apply(true);
  }

  private keep(): void {
    const { kind, list, at } = this.history;
    this.host.store({ kind, list, at });
  }

  private make(): void {
    const { kind, list } = this.history;
    const recipe = compose(kind, this.host.preferences(), this.random, list.map(m => m.recipe));
    this.empty = !recipe;
    if (recipe) {
      this.history.add({ kind, recipe });
      this.follow();
    } else this.leave();
    this.host.journal('atmosphere', { kind, mix: recipe && Object.fromEntries(recipe.layers.map(l => [l.source, l.level])), kept: this.history.list.length });
    this.keep();
  }

  private play(): void {
    const now = this.history.now;
    if (!now) return;
    if (this.trial && this.active) { this.host.toggle(); return; }
    const state = this.host.state();
    this.trial = { recipe: this.withTimer(now.recipe), before: !this.active ? 'silence' : state === 'paused' || state === 'interrupted' ? 'paused' : 'playing' };
    if (this.active) this.host.apply(true);
    if (state !== 'playing' && state !== 'preparing') this.host.toggle();
  }

  /** The composition made from the mix on the screen; made when it is not there yet. */
  private saved(): string | null {
    const now = this.history.now;
    if (!now) return null;
    if (now.saved && this.host.has(now.saved)) return now.saved;
    now.saved = this.host.save(mixName(now.recipe), { ...now.recipe, timer: { ...this.host.timer() } });
    this.keep();
    return now.saved;
  }

  taste(id: SourceId, taste: Taste): void {
    this.host.setPreferences(setTaste(this.host.preferences(), id, taste));
    this.host.journal('sound-taste', { source: id, taste: taste ?? 'none' });
  }

  click(target: Element): boolean {
    const b = target.closest<HTMLButtonElement>('[data-atm]');
    if (!b) return false;
    if (b.disabled) return true;
    const value = b.dataset.value!;
    switch (b.dataset.atm) {
      case 'kind': this.history.kind = value as Kind; this.make(); break;
      case 'more': this.make(); break;
      case 'step': if (this.history.step(Number(value))) { this.follow(); this.keep(); } break;
      case 'play': this.play(); break;
      case 'save': this.saved(); break;
      case 'open': { const id = this.saved(); if (id) this.host.open(id); return true; }
      case 'sound': this.host.sound(value as SourceId); return true;
      case 'restore': {
        const back = usedBy(this.history.kind), p = this.host.preferences();
        this.host.setPreferences({ ...p, excluded: p.excluded.filter(id => !back.includes(id)) });
        this.make();
        break;
      }
    }
    this.host.render();
    return true;
  }

  html(): string {
    const { history: hs } = this, m = hs.now, p = this.host.preferences(), state = this.host.state();
    const kinds = KINDS.map(k => `<button data-atm="kind" data-value="${k}" aria-pressed="${hs.kind === k}" style="--c:${ICONS[k][1]}">${ICONS[k][0]()}<b>${t(('atm.' + k) as MessageKey)}</b><span class="mini">${t(('atm.' + k + '.note') as MessageKey)}</span></button>`).join('');
    const prefs = `<button class="glass wide" data-act="go" data-to="taste">${icon('star')} ${t('atm.taste')}</button>`;
    const start = `<div class="kinds">${kinds}</div>`;
    if (this.empty || !m) {
      const out = usedBy(hs.kind).filter(id => p.excluded.includes(id));
      return `${start}<section class="made glass none" role="status"><h3>${t('atm.none')}</h3><p class="mini">${t('atm.noneNote', { names: listOf(out.map(id => sourceName(id).toLocaleLowerCase(lang()))) })}</p>
       <button class="mint" data-atm="restore">${t('atm.restore')}</button><button data-act="go" data-to="taste">${t('atm.choose')}</button></section>${prefs}`;
    }
    const on = !!this.trial && (state === 'playing' || state === 'preparing');
    const kept = !!m.saved && this.host.has(m.saved);
    return `${start}<section class="made"><div class="pic">${this.host.picture(m.recipe.scene)}</div>
      <div class="made-top"><h3 id="madeName" aria-live="polite">${escape(mixName(m.recipe))}</h3><button class="play" data-atm="play" aria-label="${t(on ? 'player.pause' : 'player.play')}" ${state === 'preparing' ? 'disabled' : ''}>${icon(on ? 'pause' : 'play', !on)}</button></div>
      <div class="parts">${m.recipe.layers.map(l => { const taste = tasteOf(p, l.source); return `<button data-atm="sound" data-value="${l.source}" style="--c:${sourceTint(l.source)};--v:${l.level}%" aria-label="${sourceName(l.source)}, ${l.level}%">${sourceIcon(l.source)}<span>${sourceName(l.source)}</span><i></i><span class="badge">${taste ? icon(taste === 'excluded' ? 'ban' : 'star', taste === 'favourite') : ''}</span></button>`; }).join('')}</div>
      <div class="two"><button data-atm="save" ${kept ? 'disabled' : ''}>${t(kept ? 'atm.saved' : 'save.ok')}</button><button data-atm="open">${t('atm.edit')}</button></div></section>
     <div class="past"><button class="icon round" data-atm="step" data-value="-1" aria-label="${t('atm.prev')}" ${hs.can(-1) ? '' : 'disabled'}>${icon('back')}</button>
      <button class="mint" data-atm="more">${t('atm.more')}</button><button class="icon round" data-atm="step" data-value="1" aria-label="${t('atm.next')}" ${hs.can(1) ? '' : 'disabled'}>${icon('next')}</button></div>
     <p class="mini count" id="madeCount">${t('atm.of', { n: hs.at + 1, all: hs.list.length })}</p>${prefs}`;
  }

  /** Every sound with its mark: more often, never, or neither. */
  tasteHtml(): string {
    const p = this.host.preferences();
    return `<p class="mini center">${t('taste.note')}</p><div class="soundgrid">${SOURCE_IDS.map(id => {
      const taste = tasteOf(p, id);
      return `<button class="soundtile ${taste === 'excluded' ? 'no' : ''}" data-atm="sound" data-value="${id}" style="--c:${sourceTint(id)}"><span class="orb">${sourceIcon(id)}</span><b>${sourceName(id)}</b>
       <span class="mini">${taste ? t(taste === 'excluded' ? 'taste.ban' : 'taste.often') : sourceNote(id)}</span>${tasteMark(p, id)}</button>`;
    }).join('')}</div>`;
  }
}

/** The corner mark on a sound's tile. */
export function tasteMark(p: Preferences, id: SourceId): string {
  const taste = tasteOf(p, id);
  return taste ? `<span class="taste ${taste}" role="img" aria-label="${t(taste === 'excluded' ? 'taste.ban' : 'taste.often')}">${icon(taste === 'excluded' ? 'ban' : 'star', taste === 'favourite')}</span>` : '';
}
