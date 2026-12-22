// «About»: other programs of the author, where the sounds and the pictures
// come from, what iPhone does not let the app do, and licences.

import dijkstra from '../../node_modules/dijkstrajs/LICENSE.md?raw';
import qrcode from '../../node_modules/qrcode/license?raw';
import type { SourceId } from '../audio/sources.ts';
import type { Lang } from '../model/settings.ts';
import { icon } from './art.ts';
import { escape } from './dom.ts';
import { lang, sourceName, t } from './i18n.ts';

/** The page of a program in the language of the interface, or in English where there is none (checked 22.12.2026). */
export const PROGRAMS = [
  { id: 'tapalog', name: 'Tapalog', art: 'picture', url: (l: Lang) => 'https://tapalog.com/' + (l === 'ru' || l === 'uk' ? l + '/' : '') },
  { id: 'reader', name: 'Tapalog Reader', art: 'book', url: (l: Lang) => 'https://alexandrkotov.github.io/tapalog-reader/guide/capabilities.html?lang=' + (l === 'ru' ? 'ru' : 'en') },
  { id: 'garage', name: 'Tapalog Garage', art: 'box', url: (l: Lang) => 'https://tapalog.com/garage/' + (l === 'en' ? '' : l + '/') },
] as const;

/** Recordings, all CC0 (docs/ASSETS.md): author and number on Freesound. */
const RECORDINGS: [SourceId, string][] = [
  ['forest', 'Pjkasinski3 · Freesound 171699'], ['birds', 'richwise · 811988, billox30 · 771263'],
  ['owl', 'BlueDelta · 367964, Elanor1995 · 688869'], ['fan', 'FansAreCoolAndRelaxing16 · 843484'],
];
const LICENCES: [string, string][] = [['qrcode', qrcode], ['dijkstrajs', dijkstra.replaceAll('```', '')]];

export interface AboutFacts { rows: [string, string][]; build: string; service: string }

export function aboutHtml({ rows, build, service }: AboutFacts): string {
  return `<div class="about-top"><img src="./icon-192.png" alt="" draggable="false"><b>Tapalog Relax</b><span class="mini">${t('about.what')}</span></div>
    <div class="glass"><dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${escape(v)}</dd>`).join('')}</dl><p class="mini">${t('about.privacy')}</p></div>
    <h3>${t('about.programs')}</h3>
    <div class="glass about-rows">${PROGRAMS.map(p => `<a class="about-link" href="${p.url(lang())}" target="_blank" rel="noopener noreferrer">${icon(p.art)}<span><b>${p.name}</b><span class="mini">${t(`about.${p.id}`)}</span></span>${icon('out')}</a>`).join('')}</div>
    <p class="mini center">${t('about.browser')}</p>
    <h3>${t('about.sounds')}</h3>
    <div class="glass about-rows">${RECORDINGS.map(([id, who]) => `<p>${sourceName(id)}<span class="mini">${who}</span></p>`).join('')}<p><span class="mini">${t('about.licence')}</span></p></div>
    <h3>${t('about.pictures')}</h3><div class="glass"><p>${t('about.ai')}</p></div>
    <h3>${t('about.know')}</h3><div class="glass"><ul class="about-know"><li>${t('about.know.clock')}</li><li>${t('about.know.call')}</li><li>${t('about.know.auto')}</li></ul></div>
    <details class="glass" id="licences"><summary>${t('about.code')}</summary><p class="mini">${t('about.codeNote')}</p>${LICENCES.map(([name, text]) => `<b>${name}</b><pre class="log">${escape(text.trim())}</pre>`).join('')}</details>
    <button class="about-build" data-act="build">${t('settings.build', { b: build })}</button>${service}`;
}

/** The tools for checks are for us: five quick taps on the build show them, on this phone only. */
export const TAPS = 5;
const TAP_MS = 1500;
const KEY = 'tr.service';
export class ServiceDoor {
  private taps = 0;
  private last = 0;
  constructor(private readonly store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, private readonly now: () => number = Date.now) {}

  get open(): boolean { return this.store.getItem(KEY) === '1'; }
  /** True when this tap has opened it. */
  tap(): boolean {
    const now = this.now();
    this.taps = now - this.last < TAP_MS ? this.taps + 1 : 1;
    this.last = now;
    if (this.taps < TAPS || this.open) return false;
    this.taps = 0;
    this.store.setItem(KEY, '1');
    return true;
  }
  close(): void { this.taps = 0; this.store.removeItem(KEY); }
}
