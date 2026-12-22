// The «Catalog» tab of the collection (R13, R57): shelves of ready-made
// compositions to listen to for half a minute and to add.

import { CATALOG, sample, shelfLight, SHELVES, type CatalogId, type CatalogItem, type Shelf } from '../model/catalog.ts';
import type { Recipe } from '../model/recipe.ts';
import type { Season } from '../model/surroundings.ts';
import { Trial, type TrialHost } from '../session/trial.ts';
import { icon, sourceIcon, sourceTint } from './art.ts';
import { sourceName, t } from './i18n.ts';
import { scenePicture } from './scene.ts';

/** How long an item is listened to, seconds, and how it goes. */
export const SAMPLE_SECONDS = 30;
const SAMPLE_FADE = 3;
/** From one item to the next. */
const SAMPLE_GLIDE = 1.5;
/** Cards of a closed shelf. */
const FEW = 2;

export interface CatalogHost extends TrialHost {
  season(): Season;
  /** The composition made from the item, if it is there. */
  made(it: CatalogItem): string | null;
  add(it: CatalogItem): void;
  open(id: string): void;
  /** «30 min», «All night». */
  length(minutes: number): string;
  sheet(title: string, body: string, bind: (s: HTMLElement) => void): void;
  closeSheet(): void;
  journal(event: string, data: Record<string, unknown>): void;
  render(): void;
  /** Accelerated scale of the tests. */
  speed: number;
}

export const itemName = (it: CatalogItem): string => t(`catalog.${it.id}`);

export class Catalog {
  private readonly open = new Set<Shelf>();
  private readonly trial: Trial;
  private item: CatalogItem | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly host: CatalogHost) { this.trial = new Trial(host); }

  /** What plays instead of the open composition. */
  get playing(): Recipe | null { return this.trial.recipe; }
  /** Its name, for the lock screen. */
  get title(): string { return this.item ? itemName(this.item) : ''; }

  private done(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.item = null;
  }
  leave(fade?: number): void { this.done(); this.trial.leave(fade); }
  forget(): void { this.done(); this.trial.forget(); }
  sessionChanged(): void { this.trial.sessionChanged(); if (!this.trial.recipe) this.done(); }

  private listen(it: CatalogItem): void {
    if (this.item === it && this.trial.sounding) { this.leave(); return; }
    this.done();
    this.item = it;
    this.trial.play(sample(it.recipe), SAMPLE_GLIDE);
    this.host.journal('catalog-listen', { item: it.id });
    this.timer = setTimeout(() => { this.leave(SAMPLE_FADE); this.host.render(); }, SAMPLE_SECONDS * 1000 / this.host.speed);
  }

  private show(it: CatalogItem): void {
    const made = this.host.made(it);
    this.host.sheet(itemName(it), `<div class="cat-pic">${this.picture(it)}</div><p>${t(`catalog.${it.id}.note`)}</p>
      <div class="cat-parts">${it.recipe.layers.map(l => `<div style="--c:${sourceTint(l.source)};--v:${l.level}%">${sourceIcon(l.source)}<span>${sourceName(l.source)}<i></i></span><em>${l.level}%</em></div>`).join('')}</div>
      <p class="mini cat-time">${icon('clock')}<span>${this.host.length(it.recipe.timer.minutes)}. ${t(made ? 'catalog.have' : 'catalog.free')}</span></p>
      <div class="row"><button id="catListen" data-id="${it.id}"></button><button class="mint" id="catOk">${t(made ? 'share.open' : 'catalog.add')}</button></div>`, s => {
      s.querySelector<HTMLButtonElement>('#catListen')!.onclick = () => { this.listen(it); this.host.render(); };
      s.querySelector<HTMLButtonElement>('#catOk')!.onclick = () => {
        this.host.closeSheet();
        if (made) {
          // The preview's session would play it by the timer of another one.
          this.leave();
          this.host.open(made);
        } else { this.host.add(it); this.host.render(); }
      };
      this.paint();
    });
  }

  /** The button of the open sheet follows the sound. */
  paint(): void {
    const b = document.querySelector<HTMLButtonElement>('.sheet #catListen');
    if (b) b.textContent = t(this.on(b.dataset.id as CatalogId) ? 'own.quiet' : 'catalog.listen');
  }

  private on(id: CatalogId): boolean { return this.item?.id === id && this.trial.sounding; }

  click(target: Element): boolean {
    const b = target.closest<HTMLElement>('[data-cat-act]');
    if (!b) return false;
    const { catAct: act, value } = b.dataset;
    if (act === 'shelf') {
      const s = value as Shelf;
      if (!this.open.delete(s)) this.open.add(s);
    } else {
      const it = CATALOG.find(i => i.id === value)!;
      if (act === 'show') { this.show(it); return true; }
      this.listen(it);
    }
    this.host.render();
    return true;
  }

  private picture(it: CatalogItem): string { return scenePicture(it.recipe.scene, shelfLight(it.shelf), this.host.season(), 'thumb'); }

  private card(it: CatalogItem): string {
    const on = this.on(it.id), name = itemName(it), parts = it.recipe.layers.map(l => sourceName(l.source)).join(', ');
    return `<div class="cat-card ${on ? 'on' : ''}"><button class="tile" data-cat-act="show" data-value="${it.id}">${this.picture(it)}
      <span class="tile-name">${name}<span class="cat-what" role="img" aria-label="${parts}">${it.recipe.layers.map(l => `<i style="--c:${sourceTint(l.source)}">${sourceIcon(l.source)}</i>`).join('')}</span></span></button>
      ${this.host.made(it) ? `<span class="cat-have" role="img" aria-label="${t('catalog.inside')}">${icon('check')}</span>` : ''}
      <button class="cat-try" data-cat-act="listen" data-value="${it.id}" aria-label="${t(on ? 'own.quiet' : 'catalog.listen')}: ${name}">${icon(on ? 'pause' : 'play', !on)}</button></div>`;
  }

  html(): string {
    return SHELVES.map(s => {
      const all = CATALOG.filter(i => i.shelf === s), full = this.open.has(s);
      return `<section class="cat-shelf"><div class="cat-head"><h3>${t(`shelf.${s}`)}</h3><button data-cat-act="shelf" data-value="${s}" aria-expanded="${full}">${full ? t('catalog.less') : t('catalog.more', { n: all.length - FEW }) + ' ›'}</button></div>
        <p class="mini">${t(`shelf.${s}.note`)}</p><div class="tiles">${(full ? all : all.slice(0, FEW)).map(i => this.card(i)).join('')}</div></section>`;
    }).join('') + `<p class="mini center">${t('catalog.offline')}</p>`;
  }
}
