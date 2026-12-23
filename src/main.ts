// Tapalog Relax · P2 "First evening": scenes, player, mixer, library,
// collection with drafts, timer, settings, four languages, offline set.
import './ui/styles.css';
import { AudioEngine, type OutputMode } from './audio/engine.ts';
import { FADE_TYPES, fadeCurve, gainAt, type Plan } from './audio/envelope.ts';
import { CATEGORIES, isOwn, OWN_LAYERS, SOURCE_IDS, SOURCES, startLevel, type Category, type OwnId, type SoundId, type SourceId } from './audio/sources.ts';
import { builtinId, Collection } from './model/collection.ts';
import { EVERY_AUTO, EVERY_STEPS, GAP_CHOICES, gapOf, isEpisodic, type Every, type Gap } from './audio/episodes.ts';
import { DYNAMICS, keeperOf, MARKS, sleepGain, type Dynamics } from './audio/sleep.ts';
import { ALL_NIGHT, ATTACKS, audible, DURATIONS, gapsOf, mixOf, ownLayers, placesOf, sameRecipe, withoutOwn, type Recipe } from './model/recipe.ts';
import { IdbRepository, MemoryRepository, type Repository } from './model/repository.ts';
import { quickExample } from './model/scenes.ts';
import { IdbOwnStore, MemoryOwnStore, OWN_NAME, ownSound, OwnSounds, type OwnSound } from './model/own.ts';
import { absentSounds, BACKUP_MAX_BYTES, backupHead, backupParts, backupSounds, chosen, makeBackup, mergeSettings, planRestore, readBackup, type Backup, type PlanItem } from './model/backup.ts';
import { readShare, shareFile, shareLink, type Shared } from './model/share.ts';
import { cleanSettings, CLOCK_COLORS, CLOCK_STEPS, clockPercent, detectLang, GESTURES, LANGS, NIGHT_AFTER, NIGHT_MODES, SETTINGS_META, type AppSettings, type Gesture, type NightAfter, type NightMode } from './model/settings.ts';
import { installPlace, shareWay, siteLanguage } from './model/install.ts';
import { Journal } from './platform/journal.ts';
import { setupOffline, type BuildManifest, type OfflineControl, type OfflineState } from './platform/offline.ts';
import { deviceFacts, setNowPlaying, standalone, keepStorage, watchPlatform } from './platform/platform.ts';
import { planFor, Session, type SessionInput } from './session/session.ts';
import type { TrialHost } from './session/trial.ts';
import { ScreenKeeper } from './platform/wakelock.ts';
import { SoundMap } from './ui/map.ts';
import { Atmosphere, tasteMark } from './ui/atmosphere.ts';
import { Catalog, itemName } from './ui/catalog.ts';
import { aboutHtml, ServiceDoor } from './ui/about.ts';
import { Support, supportLink } from './model/support.ts';
import { addFrom, madeFrom } from './model/catalog.ts';
import { tasteOf, type Taste } from './model/composer.ts';
import { cleanPlace, defaultPlace } from './audio/space.ts';
import { clockText, digitOpacity, NightClock } from './ui/night.ts';
import { OwnScreen } from './ui/own.ts';
import { icon, sourceIcon, sourceTint } from './ui/art.ts';
import { pictures, ready, scenePicture, sceneStage } from './ui/scene.ts';
import { cleanLook, envOf, MOTIONS, motionOf, SEASONS, TIMES, WEATHERS, type Env, type Look, type Motion } from './model/surroundings.ts';
import { $, clock, escape, h } from './ui/dom.ts';
import { DICTS, lang, sceneName, setLang, sourceName, sourceNote, t, type MessageKey } from './ui/i18n.ts';

declare const __BUILD__: string;
declare const __RELEASE__: boolean;
export const BUILD = __BUILD__;

/** Panels slide up over the player; the player stays on the page below (R09). */
const PANELS = ['mixer', 'library', 'timer', 'scene', 'own'] as const;
type PanelScreen = (typeof PANELS)[number];
const isPanel = (s: Screen): s is PanelScreen => (PANELS as readonly string[]).includes(s);
type Screen = 'gallery' | 'player' | 'mixer' | 'library' | 'timer' | 'scene' | 'own' | 'collection' | 'settings' | 'atmosphere' | 'taste' | 'about';
/** Meta record with the last made-up mixes (R40). */
const MADE_META = 'atmosphere';
/** When the last backup was saved (R16). */
const BACKUP_META = 'backup';

const store = localStorage;
const journal = new Journal(store);
const service = new ServiceDoor(store);
const support = new Support(store, supportLink(document.querySelector<HTMLMetaElement>('meta[name="support-link"]')?.content));
const params = new URLSearchParams(location.search);
const speed = Math.max(1, Math.min(240, Number(params.get('speed')) || 1));
const engine = new AudioEngine('direct');
const root = $('#app');

let col: Collection;
let settings: AppSettings;
let session: Session;
let currentId = builtinId('lake');
let screen: Screen = 'gallery';
let backTo: Screen = 'player';
let galleryPick = currentId;
let sounds: OwnSounds;
let category: Category | 'all' | 'own' = 'all';
let collectionTab: 'mine' | 'catalog' = 'mine';
let comparing = false;
let mixerTab: 'list' | 'map' = 'list';
let dragging = false;
/** One undo step per slider stroke (R38), taken when the value first moves. */
let strokeMarked = false;
let keyHeld = false;
let offline: OfflineState = 'checking';
let offlineDetail = '';
let manifest: BuildManifest | null = null;
let offlineControl: OfflineControl | null = null;
let pcAvailable = false;
let applyUpdate: (() => void) | null = null;
let shownStage = '';
let keeper: ScreenKeeper;
let night: NightClock;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

const current = (): Recipe => col.working(currentId);
const nameOf = (id: string): string => {
  const c = col.get(id);
  return c ? (c.builtin ? sceneName(c.builtin) : c.name ?? '…') : '…';
};
const input = (): SessionInput => {
  const r = atmosphere.playing ?? catalog.playing ?? (comparing ? col.original(currentId) : current());
  return { mix: mixOf(r), gaps: gapsOf(r), dynamics: r.dynamics, places: placesOf(r), master: settings.master, timer: r.timer, balance: settings.balance, autoResume: settings.resumeAfterCall };
};
const saveSettings = () => col.putMeta(SETTINGS_META, settings);
const apply = (glide: boolean | number = 0) => session.mixChanged(glide);
const layersText = (r: Recipe) => r.layers.filter(l => l.on && l.level > 0).map(l => sourceName(l.source)).join(' · ');

// ---------- boot ----------
async function openRepository(): Promise<Repository> {
  // Private modes and damaged profiles can refuse or hang: fall back to memory.
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('IndexedDB timeout')), 4000));
  try {
    if (!('indexedDB' in self)) throw new Error('no IndexedDB');
    return await Promise.race([IdbRepository.open(), timeout]);
  } catch (error) {
    journal.add('storage-fallback', { message: String(error) });
    return new MemoryRepository();
  }
}

/** Own sounds have a database of their own: without it the rest works as before. */
async function openSounds(): Promise<OwnSounds> {
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('IndexedDB timeout')), 4000));
  try { return await Promise.race([IdbOwnStore.open().then(store => OwnSounds.open(store)), timeout]); }
  catch (error) {
    journal.add('own-storage-fallback', { message: String(error) });
    return OwnSounds.open(new MemoryOwnStore());
  }
}

// iOS home-screen app with a translucent status bar: iOS makes the page window
// one status-bar height shorter than the screen (879 of 926 pt on the test
// iPhone) and leaves a native strip below it. A page cannot draw there:
// stretching the app to the screen height only hid its bottom under the
// strip (P2 recheck). So the app keeps the window height, and its lower edge
// fades into the strip's colour so the edge does not read as a cut.
function fitScreen(): { inner: number; screen: number; short: boolean } {
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const gap = window.screen.height - innerHeight;
  const short = standalone && innerHeight > innerWidth && gap > 0 && gap < 100;
  document.documentElement.classList.toggle('short-window', short);
  return { inner: innerHeight, screen: window.screen.height, short };
}

async function boot(): Promise<void> {
  journal.add('app-open', { build: BUILD, speed, online: navigator.onLine, ...deviceFacts() });
  let fit = fitScreen();
  journal.add('viewport', fit);
  // iOS may shorten the window after the start without a resize event (seen on
  // the iPhone, 21.12.2026: no fade at the edge), so its size is watched too.
  const refit = () => {
    const now = fitScreen();
    if (now.inner !== fit.inner || now.short !== fit.short) journal.add('viewport', now);
    fit = now;
  };
  addEventListener('resize', refit);
  addEventListener('pageshow', refit);
  document.addEventListener('visibilitychange', refit);
  new ResizeObserver(refit).observe(document.querySelector('main')!);
  const [repo, own] = await Promise.all([openRepository(), openSounds()]);
  sounds = own;
  engine.ownPcm = id => sounds.pcm(id);
  col = await Collection.open(repo, (error, what) => {
    journal.add('write-error', { what, message: String(error) });
    notice(t('notice.writeFail', { what }), 'warn', undefined, true);
  });
  settings = cleanSettings(col.meta[SETTINGS_META]);
  // From a page of the site: go on in its language, unless one was chosen here.
  // The icon has the same address for good, so there only the first start counts.
  const siteLang = siteLanguage(location.search);
  if (siteLang && settings.language === 'auto' && (!standalone() || !col.meta[SETTINGS_META])) { settings.language = siteLang; saveSettings(); }
  atmosphere.load();
  setLang(settings.language === 'auto' ? detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]) : settings.language);
  engine.setMode(settings.outputMode);
  session = new Session(engine, journal, store, input, speed);
  engine.on(m => {
    session.handle(m);
    if (m.type === 'status') map.status(m.status);
  });
  watchPlatform(journal, session);
  keeper = new ScreenKeeper(journal);
  night = new NightClock({
    session, journal, keeper,
    settings: () => settings,
    save: saveSettings,
    masterChanged: () => apply(),
    // Always by night: its brightness is set for a dark picture.
    sceneArt: () => scenePicture(current().scene, 'night', envNow().season),
    closed: () => {
      if (night.preview) { screen = 'settings'; }
      render();
      armIdle();
    },
  });

  if (col.has(settings.current)) currentId = settings.current!;
  galleryPick = currentId;
  // R04, R25: restore the last composition and its draft, never the sound.
  screen = settings.started ? 'player' : 'gallery';
  journal.add('restore', { composition: currentId, draft: col.dirty(currentId), storage: col.storage, lang: lang() });

  if (sounds.list().length || col.list().some(c => !c.builtin)) void keepStorage(journal);
  if (repo.kind === 'memory') notice(t('notice.storageFail'), 'warn', undefined, true);
  if (session.previous) {
    const p = session.previous;
    notice(t('notice.previous', { t: clock(p.t), end: clock(p.end) }), 'warn');
  }
  if (speed > 1) notice(t('notice.speed', { n: speed }), 'warn');
  if (!isSecureContext) notice(t('notice.insecure'), 'warn', undefined, true);

  let lastLive = 0, pendingLive = false, prevState = session.state;
  session.onChange(() => {
    if (session.state !== prevState) {
      prevState = session.state;
      if (session.state === 'ended' && session.endReason === 'timer') support.finished();
      atmosphere.sessionChanged();
      catalog.sessionChanged();
      // Play came from the lock screen: the preview makes room.
      if (session.active) ownScreen.halt();
      if (session.state !== 'playing' && comparing) stopCompare();
      render();
      return;
    }
    const now = performance.now();
    if (now - lastLive > 200) { lastLive = now; live(); }
    else if (!pendingLive) { pendingLive = true; setTimeout(() => { pendingLive = false; lastLive = performance.now(); live(); }, 200); }
  });

  offlineControl = setupOffline(journal, {
    onState(state, detail, m) {
      offline = state; offlineDetail = detail ?? '';
      if (m) manifest = m;
      if (state === 'incomplete') notice(t('offline.needed', { files: offlineDetail }), 'warn', [t('offline.restore'), () => void offlineControl?.restore()]);
      renderBadge();
      if (screen === 'about') render();
    },
    onUpdateReady(fn) {
      applyUpdate = fn;
      notice(t('notice.update'), '', [t('notice.updateBtn'), () => {
        if (session.active) notice(t('notice.finishFirst'), 'warn'); else applyUpdate?.();
      }]);
    },
  }, () => !session.active);

  addEventListener('online', () => { checkPc(); void offlineControl?.verify(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (comparing) stopCompare(); void col.flush(); }
    else { checkPc(); live(); clockScene(); offlineControl?.refresh(); }
  });
  addEventListener('pagehide', () => { void col.flush(); });
  addEventListener('blur', () => { if (comparing) stopCompare(); });
  // R29: the night clock comes after 30 s without a touch during a session.
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'input', 'wheel']) document.addEventListener(ev, armIdle, { capture: true, passive: true });
  setInterval(clockScene, 60_000);
  let idleState = session.state;
  session.onChange(() => { if (session.state !== idleState) { idleState = session.state; armIdle(); } });
  render();
  armIdle();
  // R28: once, on opening the app, never next to a session.
  if (support.invite()) notice(t('support.invite'), '', [t('support.open'), () => { window.open(support.link!, '_blank', 'noopener,noreferrer'); }]);
  // A link opened from a message or a QR code; also while the app is open.
  openLink();
  addEventListener('hashchange', openLink);
  // From the button «Install» on the site: the steps at once.
  if (siteLang && place() !== 'none' && !document.querySelector('.sheet')) installSheet();
}

function armIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  // The open clock and a recording hold the screen themselves.
  if (!col || night.open || ownScreen.isRecording) return;
  // Only while it sounds: a paused phone may lock as usual.
  const sounding = () => session.state === 'playing' || session.state === 'preparing';
  if (settings.night.mode === 'autolock' || !sounding()) { void keeper.keep(false, 'idle-off'); return; }
  // Auto-Lock can be as short as this wait (30 s): without the lock the phone
  // locks before the clock comes.
  void keeper.keep(true, 'idle-wait');
  // The accelerated test scale shortens the wait too (?speed=).
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (night.open) return;
    // From any screen, over an open sheet too: a phone put down in the settings
    // went black instead (iPhone, 22.12.2026). Closing the clock returns there.
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input,textarea,select')) document.activeElement.blur();
    night.show('idle');
  }, Math.max(500, 30000 / speed));
}

/** R33: a short tap feel where the platform has it; never with the night clock. */
function buzz(): void {
  if (settings.haptics && !night?.open && 'vibrate' in navigator) navigator.vibrate(10);
}

// ---------- navigation and composition switching ----------
function go(next: Screen): void {
  if (screen === 'own' && next !== 'own' && !ownScreen.mayLeave()) return;
  if (comparing) stopCompare();
  if (next === 'gallery') galleryPick = currentId;
  if (next === 'atmosphere') atmosphere.enter();
  else if (next !== 'taste') atmosphere.leave();
  if (next !== 'collection') catalog.leave();
  if (next === 'own') ownScreen.enter();
  if (screen === 'player' || screen === 'mixer') backTo = screen;
  screen = next;
  checkPc();
  document.querySelectorAll('#toasts [data-passing]').forEach(n => n.remove());
  render();
  root.querySelector(isPanel(next) ? '.pbody' : '.view')?.scrollTo(0, 0);
}

/** Switch composition: glide while playing (R05), keep pause and the timer. */
function switchTo(id: string, play = false): void {
  if (!col.has(id)) return;
  if (comparing) stopCompare();
  atmosphere.forget();
  catalog.forget();
  const changed = id !== currentId;
  currentId = id;
  settings.current = id;
  settings.started = true;
  saveSettings();
  if (changed) {
    journal.add('composition', { id, scene: current().scene, draft: col.dirty(id), session: session.state });
    if (session.active) apply(true);
  }
  // Must stay synchronous inside the tap: Play unlocks audio on iOS.
  if (play && !session.active) {
    if (session.nothingToPlay) nothingToPlay();
    void session.toggle();
  }
  render();
}

function neighbour(step: number): string {
  const list = col.list();
  const i = list.findIndex(c => c.id === currentId);
  return list[(i + step + list.length) % list.length].id;
}

// ---------- edits ----------
function edit(fn: (r: Recipe) => void, record = true): void {
  col.edit(currentId, fn, record);
  apply();
}

function toggleLayer(source: SoundId): void {
  edit(r => {
    const l = r.layers.find(x => x.source === source);
    if (l) l.on = !l.on;
  });
  const l = current().layers.find(x => x.source === source);
  journal.add('layer', { source, on: l?.on, level: l?.level });
}

function removeLayer(source: SoundId): void {
  edit(r => { r.layers = r.layers.filter(l => l.source !== source); });
  journal.add('layer-remove', { source, from: 'mixer' });
}

function libraryTap(source: SoundId): void {
  const has = current().layers.some(l => l.source === source);
  if (!has && isOwn(source) && ownLayers(current()).length >= OWN_LAYERS) { notice(t('own.limit', { n: OWN_LAYERS }), 'warn'); return; }
  edit(r => {
    if (has) r.layers = r.layers.filter(l => l.source !== source);
    else r.layers.push({ source, level: startLevel(source), on: true });
  });
  journal.add(has ? 'layer-remove' : 'layer-add', { source });
}

function startCompare(): void {
  if (comparing || !col.dirty(currentId)) return;
  comparing = true;
  journal.add('compare', { on: true });
  apply(0.8);
  const b = root.querySelector<HTMLElement>('#compare');
  if (b) { b.classList.add('on'); b.firstElementChild!.textContent = t('mixer.comparing'); }
  root.querySelector('#tracks')?.classList.add('comparing');
}

function stopCompare(): void {
  if (!comparing) return;
  comparing = false;
  journal.add('compare', { on: false });
  apply(0.8);
  const b = root.querySelector<HTMLElement>('#compare');
  if (b) { b.classList.remove('on'); b.firstElementChild!.textContent = t('mixer.compare'); }
  root.querySelector('#tracks')?.classList.remove('comparing');
}

// ---------- the map of sounds (R43, R44) ----------
const map = new SoundMap(root, {
  recipe: () => (comparing ? col.original(currentId) : current()),
  place: (source, place, what) => {
    edit(r => {
      const l = r.layers.find(x => x.source === source);
      if (!l) return;
      if (place) l.place = place; else delete l.place;
    });
    journal.add('place', { source, by: what, move: place?.move ?? 'own', at: place?.at ?? undefined, speed: place?.speed });
  },
  hold: (source, at) => engine.hold(source, at),
  phase: (source, phase) => engine.setPhase(source, phase),
  playing: () => session.state === 'playing',
  asleep: source => asleep(source),
  busy: on => { dragging = on; },
  render: () => render(),
  seconds: n => t('timer.sec', { n }),
});

// ---------- listening before keeping ----------
const trialHost: TrialHost = {
  timer: () => current().timer,
  state: () => session.state,
  toggle: () => { buzz(); void session.toggle(); },
  pause: () => session.pause('user'),
  stop: fade => { session.stop(fade); session.clear(); },
  apply: glide => apply(glide),
};
/** A name that is not in the collection yet: «Rain 2». */
function freeName(name: string): string {
  const taken = new Set(col.list().map(c => nameOf(c.id)));
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}
function openInPlayer(id: string): void { switchTo(id); screen = 'player'; render(); root.querySelector('.view')?.scrollTo(0, 0); }

// ---------- «Create an atmosphere» (R39–R41) ----------
const atmosphere = new Atmosphere({
  ...trialHost,
  stored: () => col.meta[MADE_META],
  store: history => col.putMeta(MADE_META, history),
  preferences: () => settings.sounds,
  setPreferences: p => { settings.sounds = p; saveSettings(); },
  has: id => col.has(id),
  save: (name, recipe) => {
    // Two mixes of the same sounds stay apart in the collection.
    const free = freeName(name), c = col.create(free, recipe);
    journal.add('atmosphere-save', { id: c.id });
    notice(t('notice.savedNew', { name: free }));
    return c.id;
  },
  open: openInPlayer,
  journal: (event, data) => journal.add(event, data),
  render: () => render(),
  picture: scene => still(scene),
  sound: id => soundSheet(id),
});

// ---------- catalog (R13, R57) ----------
const catalog = new Catalog({
  ...trialHost,
  season: () => envNow().season,
  made: it => madeFrom(col, it, itemName(it)),
  add: it => {
    const name = freeName(itemName(it)), id = addFrom(col, it, name);
    journal.add('catalog-add', { item: it.id, id });
    notice(t('share.added', { name }));
  },
  open: openInPlayer,
  length: n => lengthText(n),
  sheet: (title, body, bind) => sheet(title, body, bind),
  closeSheet: () => closeSheet(),
  journal: (event, data) => journal.add(event, data),
  render: () => render(),
  speed,
});

/** R41: a sound's preferences and where it comes from. */
function soundSheet(id: SoundId): void {
  if (isOwn(id)) { ownSheet(id); return; }
  const taste = tasteOf(settings.sounds, id), fav = taste === 'favourite', ban = taste === 'excluded';
  const origin = (['forest', 'birds', 'owl', 'fan'].includes(id) ? 'library.origin.' + id : 'taste.synth') as MessageKey;
  const option = (value: Exclude<Taste, null>, on: boolean, art: string, name: MessageKey, note: MessageKey) =>
    `<button class="option" data-x="${value}" aria-pressed="${on}">${art}<span>${t(name)}<small>${t(note)}</small></span></button>`;
  sheet(sourceName(id), `<p class="mini">${sourceNote(id)}</p>
    ${option('favourite', fav, icon('star', fav), fav ? 'taste.favOn' : 'taste.fav', fav ? 'taste.favOff' : 'taste.favNote')}
    ${option('excluded', ban, icon('ban'), ban ? 'taste.banOn' : 'taste.ban', ban ? 'taste.banOff' : 'taste.banNote')}
    <p class="mini">${t(origin)}</p>`, s => {
    for (const b of s.querySelectorAll<HTMLButtonElement>('[data-x]')) b.onclick = () => {
      const pick = b.dataset.x as Exclude<Taste, null>;
      atmosphere.taste(id, taste === pick ? null : pick);
      closeSheet();
      render();
    };
  });
}

// ---------- own sounds (R14, R26) ----------
const ownScreen = new OwnScreen(root, {
  sounds: () => sounds,
  saved: id => {
    const name = ownSound(id)!.name, room = ownLayers(current()).length < OWN_LAYERS;
    if (room) { edit(r => { r.layers.push({ source: id, level: startLevel(id), on: true }); }); journal.add('layer-add', { source: id }); }
    category = 'own';
    go('library');
    notice(t(room ? 'own.added' : 'own.kept', { name, n: OWN_LAYERS }));
  },
  leave: () => go('library'),
  render: () => render(),
  awake: on => { void keeper.keep(on, 'record'); if (!on) armIdle(); },
  megabytes: bytes => mb(bytes),
  journal: (event, data) => journal.add(event, data),
});

function newSound(): void {
  if (session.active) {
    sheet(t('own.new'), `<p>${t('own.stopFirst')}</p><div class="row"><button data-close>${t('save.cancel')}</button><button class="mint" id="ownStop">${t('player.stop')}</button></div>`, s => {
      s.querySelector<HTMLButtonElement>('#ownStop')!.onclick = () => { closeSheet(); session.stop(); newSound(); };
    });
    return;
  }
  go('own');
}

function ownSheet(id: OwnId): void {
  const s = ownSound(id);
  if (!s) return;
  sheet(s.name, `<button class="option" data-x="rename">${t('own.rename')}</button><button class="option danger" data-x="delete">${t('own.delete')}</button>`, box => {
    box.querySelector<HTMLButtonElement>('[data-x="rename"]')!.onclick = () => askName(t('own.rename'), s.name, name => {
      void sounds.rename(id, name).then(render, error => { journal.add('write-error', { what: 'own', message: String(error) }); notice(t('notice.writeFail', { what: s.name }), 'warn'); });
    }, OWN_NAME);
    box.querySelector<HTMLButtonElement>('[data-x="delete"]')!.onclick = () => deleteSheet(s);
  });
}

/** R26: what will miss the sound is said before it goes. */
function deleteSheet(s: OwnSound): void {
  const uses = col.using(s.id);
  sheet(t('own.deleteAsk', { name: s.name }), `${uses.length ? `<p>${t('own.usedIn')}</p><ul class="uses">${uses.map(c => `<li>${escape(nameOf(c.id))}</li>`).join('')}</ul><p class="mini">${t('own.usedNote')}</p>` : `<p class="mini">${t('own.unused')}</p>`}
    <p class="mini">${t('own.deleteNote')}</p><div class="row"><button data-close>${t('own.keep')}</button><button class="danger" id="ownDelete">${t('own.delete')}</button></div>`, box => {
    const ok = box.querySelector<HTMLButtonElement>('#ownDelete')!;
    ok.onclick = () => { ok.disabled = true; void deleteOwn(s, uses.length); };
  });
}

async function deleteOwn(s: OwnSound, uses: number): Promise<void> {
  if (comparing) stopCompare();
  try {
    await col.dropSource(s.id);
    apply();
    await sounds.remove([s.id]);
  } catch (error) {
    journal.add('own-delete-fail', { id: s.id, message: String(error) });
    closeSheet();
    notice(t('own.deleteFail'), 'warn');
    render();
    return;
  }
  engine.forget(s.id);
  journal.add('own-delete', { id: s.id, uses });
  closeSheet();
  notice(t('own.deleted', { name: s.name }));
  render();
}

// ---------- rendering ----------
function render(): void {
  if (!col) return;
  // Some other way led out of it: nothing may keep listening or playing.
  if (screen !== 'own') ownScreen.reset();
  const recipe = current();
  paintScene();
  const base = isPanel(screen) ? 'player' : screen;
  const view = { gallery: galleryHtml, player: playerHtml, collection: collectionHtml, settings: settingsHtml, atmosphere: atmosphereHtml, taste: tasteHtml, about: aboutScreen }[base]();
  const old = root.querySelector('.view');
  const keep = old && old.getAttribute('data-screen') === base ? old.scrollTop : 0;
  const v = root.querySelector<HTMLElement>('.view') ?? root.appendChild(h('div', { class: 'view' }));
  v.setAttribute('data-screen', base);
  v.className = 'view ' + (base === 'player' ? 'clear' : 'dim');
  // Redrawing must not throw a keyboard user off the control in hand.
  const a = document.activeElement as HTMLElement | null, held = a && v.contains(a) && a.tagName === 'BUTTON' && a.matches(':focus-visible') ? controlKey(a) : '';
  v.innerHTML = view;
  v.scrollTop = keep;
  if (held) v.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
  renderPanel();
  catalog.paint();
  if (screen === 'settings') paintPreview();
  live();
  if (audible(recipe)) document.querySelector('#toasts [data-key="silent"]')?.remove();
  const tried = atmosphere.playing ?? catalog.playing;
  if (tried) setNowPlaying(catalog.title || t('atm.title'), layersText(tried));
  else setNowPlaying(nameOf(currentId), layersText(recipe) || 'Tapalog Relax');
}

// The panel over the player: a strip that shows and controls what plays (R51),
// then the mixer, the library, the timer or the scene.
let closing: ReturnType<typeof setTimeout> | null = null;
function renderPanel(): void {
  let p = root.querySelector<HTMLElement>('.panel');
  const kind = isPanel(screen) ? screen : null;
  if (!kind) {
    if (!p || !p.classList.contains('open')) return;
    const from = p.dataset.screen;
    p.classList.remove('open');
    p.inert = true;
    p.style.transform = '';
    p.removeAttribute('data-screen');
    root.querySelector('.scrim')!.classList.remove('on');
    root.querySelector<HTMLElement>('.view')!.inert = false;
    root.querySelector<HTMLElement>(`.dock [data-to="${from}"]`)?.focus({ preventScroll: true });
    // The content leaves with the panel, after it has slid away.
    closing = setTimeout(() => { closing = null; p!.querySelector('.pbody')!.replaceChildren(); }, 400);
    return;
  }
  if (!p) {
    root.append(h('div', { class: 'scrim', 'data-act': 'go', 'data-to': 'player' }));
    p = root.appendChild(h('section', { class: 'panel', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }));
    p.innerHTML = `<div class="grabzone"><div class="grab"></div><div class="np">
      <button class="pp" data-act="play" id="npPlay"></button><button class="icon step" data-act="prev" id="npPrev">${icon('back')}</button><div class="np-text"><b id="npName"></b><span class="mini" id="npInfo"><span></span><time></time></span></div>
      <button class="icon step" data-act="next" id="npNext">${icon('next')}</button><button class="icon" data-act="go" data-to="player" id="npClose">${icon('down')}</button></div></div><div class="pbody"></div>`;
    dragToClose(p);
    void p.offsetHeight; // start below the edge, so the first opening slides too
  }
  if (closing) { clearTimeout(closing); closing = null; }
  const opening = !p.classList.contains('open');
  const body = p.querySelector<HTMLElement>('.pbody')!;
  const label = t(({ mixer: 'dock.mixer', library: 'dock.sounds', timer: 'dock.timer', scene: 'dock.scene', own: 'own.new' } as const)[kind]);
  // A slider under the finger is never replaced.
  if (!(p.dataset.screen === kind && (dragging || (kind === 'own' && !ownScreen.stale)))) {
    const keep = p.dataset.screen === kind ? body.scrollTop : 0;
    const cats = body.querySelector('.scroll')?.scrollLeft ?? 0;
    // Redrawing must not throw a keyboard user off the control in hand.
    const a = document.activeElement as HTMLElement | null;
    const held = a && body.contains(a) && a.tagName !== 'SELECT' && a.matches(':focus-visible') ? controlKey(a) : '';
    body.innerHTML = { mixer: mixerHtml, library: libraryHtml, timer: timerHtml, scene: sceneHtml, own: () => ownScreen.html() }[kind]();
    body.scrollTop = keep;
    body.querySelector('.scroll')?.scrollTo(cats, 0);
    if (held) body.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
    if (kind === 'own') {
      ownScreen.wake();
      // The button that led here is gone: the keyboard stays in the panel.
      if (!p.contains(document.activeElement)) p.focus({ preventScroll: true });
    }
  }
  p.dataset.screen = kind;
  p.setAttribute('aria-label', label);
  p.classList.toggle('tall', kind === 'library');
  p.classList.toggle('scene', kind === 'scene');
  p.classList.toggle('own', kind === 'own');
  p.querySelector('#npName')!.textContent = nameOf(currentId);
  for (const [id, key] of [['#npClose', 'nav.close'], ['#npPrev', 'player.prev'], ['#npNext', 'player.next']] as const) p.querySelector(id)!.setAttribute('aria-label', t(key));
  p.inert = false;
  p.classList.add('open');
  root.querySelector('.scrim')!.classList.add('on');
  root.querySelector<HTMLElement>('.view')!.inert = true;
  if (opening) p.focus({ preventScroll: true });
  map.wake();
}

const controlKey = (el: HTMLElement): string => el.id ? '#' + el.id
  : Object.entries(el.dataset).map(([k, v]) => `[data-${k}="${CSS.escape(v ?? '')}"]`).join('');

/** Pull the top strip down to put the panel away; a short pull springs back. */
function dragToClose(p: HTMLElement): void {
  const zone = p.querySelector<HTMLElement>('.grabzone')!;
  let from: { y: number; at: number } | null = null;
  zone.addEventListener('pointerdown', e => {
    if ((e.target as Element).closest('button')) return;
    from = { y: e.clientY, at: e.timeStamp };
    p.style.transition = 'none';
    try { zone.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  zone.addEventListener('pointermove', e => {
    if (from) p.style.transform = `translateY(${Math.max(0, e.clientY - from.y)}px)`;
  });
  const end = (e: PointerEvent) => {
    if (!from) return;
    const d = e.clientY - from.y, flick = d > 30 && d / Math.max(1, e.timeStamp - from.at) > 0.5;
    from = null;
    p.style.transition = '';
    p.style.transform = '';
    if (e.type === 'pointerup' && (d > 90 || flick)) go('player');
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
}

const calmer = matchMedia('(prefers-reduced-motion:reduce)');
/** The mix on the screen: what is made up there, else the open composition. */
const onScreen = (): Recipe => (screen === 'atmosphere' || screen === 'taste' ? atmosphere.shown : undefined) ?? current();
const envNow = (r = onScreen()): Env => envOf(settings.look, r.layers.filter(l => l.on && l.level > 0).map(l => l.source), new Date());
const motionNow = (): Motion => motionOf(settings.look, calmer.matches);
/** A small still picture in the light of the hour. */
const still = (scene: Recipe['scene'], cls?: string): string => { const e = envNow(); return scenePicture(scene, e.time, e.season, cls); };

/** Redraw the background when something in it has changed; true if it has. */
function paintScene(): boolean {
  const { scene } = onScreen(), env = envNow(), motion = motionNow();
  const key = JSON.stringify([scene, env, motion]);
  if (key === shownStage) return false;
  shownStage = key;
  const bg = root.querySelector<HTMLElement>('.bg') ?? root.insertBefore(h('div', { class: 'bg' }), root.firstChild);
  const layer = h('div', { class: 'bg-layer' });
  layer.innerHTML = sceneStage(scene, env, motion);
  bg.append(layer);
  void ready(pictures(scene, env.time, env.season)).then(() => {
    requestAnimationFrame(() => layer.classList.add('in'));
    // The layers below leave after the cross-fade.
    setTimeout(() => { while (layer.previousElementSibling) layer.previousElementSibling.remove(); }, 1600);
  });
  return true;
}

/** «Auto» follows the clock while the app stays open. */
function clockScene(): void {
  if (!document.hidden && paintScene() && screen === 'scene') render();
}

// R06–R08: the picture only. The sounds never change from here.
function sceneHtml(): string {
  const look = settings.look, env = envNow(), motion = motionNow();
  const choice = (k: keyof Look, v: string, text: MessageKey, on: boolean, art = '') => `<button data-act="look" data-k="${k}" data-v="${v}" aria-pressed="${on}">${art}<span>${t(text)}</span></button>`;
  const row = (title: MessageKey, now: MessageKey | null, body: string) =>
    `<div class="lookrow" role="group" aria-label="${t(title)}"><p class="mini"><span>${t(title)}</span>${now ? `<b>${t('look.now', { x: t(now).toLowerCase() })}</b>` : ''}</p>${body}</div>`;
  const follows = look.weather === 'sounds';
  return (onScreen().scene === 'fireplace' ? `<p class="mini">${t('look.inside')}</p>` : '') + row('look.time', look.time === 'auto' ? `time.${env.time}` : null,
      `<div class="pick five">${(['auto', ...TIMES] as const).map(v => choice('time', v, v === 'auto' ? 'look.auto' : `time.${v}`, look.time === v)).join('')}</div>`) +
    row('look.season', look.season === 'auto' ? `season.${env.season}` : null,
      `<div class="pick five">${(['auto', ...SEASONS] as const).map(v => choice('season', v, v === 'auto' ? 'look.auto' : `season.${v}`, look.season === v)).join('')}</div>`) +
    row('look.weather', follows ? `weather.${env.weather}` : null,
      `<div class="pick">${choice('weather', 'sounds', 'look.sounds', follows)}</div>
       <div class="pick five tall">${WEATHERS.map(v => choice('weather', v, `weather.${v}`, look.weather === v, icon('sky-' + v))).join('')}</div>
       <p class="mini">${t(follows ? 'look.follows' : 'look.free')}</p>`) +
    row('look.motion', null,
      `<div class="pick three">${MOTIONS.map(v => choice('motion', v, `motion.${v}`, motion === v)).join('')}</div>
       ${look.motion === 'auto' && calmer.matches ? `<p class="mini">${t('look.reduced')}</p>` : ''}`);
}

const head = (title: string, back: Screen | null = 'player') =>
  `<header class="bar">${back ? `<button class="icon" data-act="go" data-to="${back}" aria-label="${t('nav.back')}">${icon('back')}</button>` : '<span></span>'}
   <h2>${escape(title)}</h2><button class="icon" data-act="go" data-to="player" aria-label="${t('nav.close')}">${icon('x')}</button></header>`;

function galleryHtml(): string {
  const scenes = col.list().filter(c => c.builtin);
  const fav = settings.favourite && col.has(settings.favourite) ? settings.favourite : null;
  return `<header class="top"><span></span><small class="brand">TAPALOG RELAX</small>
     ${settings.started ? `<button class="icon" data-act="go" data-to="player" aria-label="${t('nav.close')}">${icon('x')}</button>` : '<span></span>'}</header>
   <h1>${t('gallery.title')}</h1><p class="mini">${t('gallery.sub')}</p>
   ${installEntry()}
   ${fav ? favChip(fav) : ''}
   <div class="tiles">${scenes.map(c => tile(c.id, c.id === galleryPick, 'pick')).join('')}</div>
   ${settings.started ? '' : `<button class="wide glass" data-act="quick">${icon('rain')} ${t('gallery.quick')}</button>`}
   <button class="mint big sticky" data-act="open">${t('gallery.open')}</button>`;
}

function tile(id: string, chosen: boolean, act: string): string {
  const dirty = col.dirty(id), fav = settings.favourite === id;
  return `<button class="tile ${chosen ? 'chosen' : ''}" data-act="${act}" data-id="${escape(id)}" aria-pressed="${chosen}">
    ${still(col.working(id).scene, 'thumb')}
    <span class="tile-name">${dirty ? `<i class="dot" role="img" aria-label="${t('collection.changed')}"></i>` : ''}${escape(nameOf(id))}</span>
    ${fav ? `<span class="fav" role="img" aria-label="${t('collection.favMark')}">${icon('star', true)}</span>` : ''}
  </button>`;
}

function favChip(id: string): string {
  return `<button class="chip favchip" data-act="favplay" aria-label="${t('player.favourite')}: ${escape(nameOf(id))}">${icon('star', true)} ${escape(nameOf(id))} ${icon('play', true)}</button>`;
}

function playerHtml(): string {
  const r = current();
  const fav = settings.favourite && col.has(settings.favourite) && settings.favourite !== currentId ? settings.favourite : null;
  return `<header class="top"><button class="icon round" data-act="go" data-to="collection" aria-label="${t('player.collection')}">${icon('stack')}</button>
     <small class="brand">TAPALOG RELAX</small>
     <button class="icon round gear" data-act="go" data-to="settings" aria-label="${t('player.settings')}">${icon('gear')}</button></header>
   <section class="hero" id="hero">
    <small id="state" aria-live="polite"></small>
    <button class="title" data-act="go" data-to="gallery" aria-label="${t('player.changeScene')}: ${escape(nameOf(currentId))}">${escape(nameOf(currentId))}${col.dirty(currentId) ? `<i class="dot" role="img" aria-label="${t('collection.changed')}"></i>` : ''}</button>
    <p class="layers">${escape(layersText(r)) || t('player.silent')}</p>
    <div class="time" id="time"></div>
    <p class="sub" id="sub"></p>
   </section>
   ${fav ? `<div class="center">${favChip(fav)}</div>` : ''}
   <div class="center"><button class="chip" data-act="go" data-to="timer">${icon('clock')} <span id="timerChip">${lengthText(chipMinutes())}</span></button></div>
   <div class="transport">
    <button class="icon round" data-act="prev" aria-label="${t('player.prev')}">${icon('back')}</button>
    <button class="play" id="play" data-act="play"></button>
    <button class="icon round" data-act="next" aria-label="${t('player.next')}">${icon('next')}</button>
   </div>
   <div class="session-row" id="sessionRow">
    <button data-act="stop" id="stop">${t('player.stop')}</button><button data-act="extend" id="extend">${t('player.extend')}</button>
   </div>
   <nav class="dock glass">
    <button data-act="go" data-to="mixer">${icon('mix')}<span>${t('dock.mixer')}</span></button>
    <button data-act="go" data-to="library">${icon('lib')}<span>${t('dock.sounds')}</span></button>
    <button data-act="go" data-to="timer">${icon('clock')}<span>${t('dock.timer')}</span></button>
    <button data-act="go" data-to="scene">${icon('landscape')}<span>${t('dock.scene')}</span></button>
   </nav>`;
}

const lengthOf = (s: number): string => s < 60 ? t('timer.sec', { n: s }) : t('player.minutes', { n: s / 60 });
const gapText = ([a, b]: Gap): string => a >= 60 ? t('player.minutes', { n: a / 60 + '–' + b / 60 }) : b < 60 || b === 60 ? t('timer.sec', { n: a + '–' + b }) : lengthOf(a) + ' – ' + lengthOf(b);

/** How often an episodic sound comes (R45): automatic, four steps, or two bounds. */
function everyHtml(l: Recipe['layers'][number]): string {
  const id = l.source;
  if (!isEpisodic(id)) return '';
  const manual = Array.isArray(l.every), now = l.every === undefined ? 'auto' : manual ? 'manual' : String(l.every);
  const option = (value: string, text: string) => `<option value="${value}" ${value === now ? 'selected' : ''}>${text}</option>`;
  const [from, to] = gapOf(id, l.every);
  const bound = (side: 0 | 1, value: number) => `<select data-bound="${side}" data-src="${id}" aria-label="${sourceName(id)}: ${t(side ? 'every.to' : 'every.from')}">${GAP_CHOICES.map(s =>
    `<option value="${s}" ${s === value ? 'selected' : ''}>${lengthOf(s)}</option>`).join('')}</select>`;
  return `<label class="every"><span>${t('every.label')}</span><select data-every="${id}" aria-label="${sourceName(id)}: ${t('every.label')}">
      ${option('auto', t('every.auto') + ' · ' + gapText(EVERY_AUTO[id]))}
      ${EVERY_STEPS[id].map((g, k) => option(String(k), t(('every.' + k) as MessageKey) + ' · ' + gapText(g))).join('')}
      ${option('manual', t('every.manual'))}</select></label>
    ${manual ? `<div class="every bounds"><span>${t('every.from')}</span>${bound(0, from)}<span>${t('every.to')}</span>${bound(1, to)}</div>` : ''}`;
}

/** The offered values closest to a range, to start from when setting by hand. */
const nearest = (g: Gap): Gap => {
  const pick = (v: number) => GAP_CHOICES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  return [pick(g[0]), pick(g[1])];
};

function setEvery(source: SoundId, every: Every | undefined): void {
  edit(r => {
    const l = r.layers.find(x => x.source === source);
    if (!l) return;
    if (every === undefined) delete l.every;
    else l.every = every;
  });
  journal.add('every', { source, every: every ?? 'auto' });
  render();
}

/** This sound has fallen asleep in the running session (R47). */
function asleep(source: SoundId): boolean {
  const p = session.active ? session.status?.sleep ?? 0 : 0;
  return p > 0 && sleepGain(source, p, keeperOf(mixOf(current()))) < 0.02;
}

function mixerHtml(): string {
  const r = current();
  const dirty = col.dirty(currentId);
  const track = (l: Recipe['layers'][number]) => {
    const name = escape(sourceName(l.source));
    return `<div class="track glass ${l.on ? '' : 'off'}">
      <div class="head">
       <button class="toggle" data-act="toggle" data-src="${l.source}" aria-pressed="${l.on}" aria-label="${t(l.on ? 'mixer.on' : 'mixer.offLabel', { name })}">${icon(l.on ? 'check' : 'plus')}</button>
       <div class="name"><span class="srcicon" style="--c:${sourceTint(l.source)}">${sourceIcon(l.source)}</span>${name}<br><span class="mini">${l.on && asleep(l.source) ? t('mixer.asleep') : sourceNote(l.source)}</span></div>
       <span class="pct" id="pct-${l.source}">${l.on ? l.level + '%' : t('mixer.off')}</span>
       <button class="remove" data-act="remove" data-src="${l.source}" aria-label="${t('mixer.remove', { name })}">${icon('x')}</button>
      </div>
      <input type="range" min="0" max="100" value="${l.level}" data-level="${l.source}" aria-label="${t('mixer.level', { name })}" aria-valuetext="${l.level}%">
      ${everyHtml(l)}
     </div>`;
  };
  const tabs = `<div class="seg tabs">${(['list', 'map'] as const).map(k => `<button data-act="mtab" data-tab="${k}" aria-pressed="${mixerTab === k}">${t(('mixer.' + k) as MessageKey)}</button>`).join('')}</div>`;
  return (col.conflicts.has(currentId) ? `<p class="notice-inline">${t('mixer.conflict')}</p>` : '') + tabs + (mixerTab === 'map' ? map.html(r) :
    `<div class="glass master"><span>${t('mixer.master')}</span>
      <input type="range" id="master" min="0" max="100" value="${settings.master}" aria-label="${t('mixer.master')}" aria-valuetext="${settings.master}%"><output id="masterOut">${settings.master}%</output></div>
    <div id="tracks" class="tracks">${r.layers.length ? r.layers.map(track).join('') : `<p class="mini">${t('mixer.empty')}</p>`}</div>
    <button class="glass wide" data-act="go" data-to="library">${t('mixer.add')}</button>
    <div class="glass"><p class="mini">${t('dynamics.title')}</p>
     <div class="seg thirds">${DYNAMICS.map(d => `<button data-act="dynamics" data-kind="${d}" aria-pressed="${r.dynamics === d}">${t(('dynamics.' + d) as MessageKey)}</button>`).join('')}</div>
     <p class="mini seghint" id="dynamicsHint">${t(('dynamics.' + r.dynamics + '.note') as MessageKey)}</p></div>`) + `
    <div class="edit-row">
     <button class="icon round" data-act="undo" aria-label="${t('mixer.undo')}" ${col.canUndo(currentId) ? '' : 'disabled'}>${icon('undo')}</button>
     <div class="center" ${dirty ? '' : 'hidden'}><button class="chip compare" id="compare"><span>${t('mixer.compare')}</span></button><div class="hint">${t('mixer.compareHint')}</div></div>
     <button class="icon round" data-act="redo" aria-label="${t('mixer.redo')}" ${col.canRedo(currentId) ? '' : 'disabled'}>${icon('redo')}</button>
    </div>
    <div class="draft-row" ${dirty ? '' : 'hidden'}>
     <button class="mint" data-act="save">${t('mixer.save')}</button>
     <button data-act="saveNew">${t('mixer.saveNew')}</button>
     <button data-act="revert">${t('mixer.revert')}</button>
    </div>`;
}

function libraryHtml(): string {
  const r = current();
  const cats = ['all', 'own', ...CATEGORIES] as const, mine = sounds.list();
  const list = category === 'own' ? [] : SOURCE_IDS.filter(id => category === 'all' || SOURCES[id].categories.includes(category as Category));
  const sound = (id: SoundId) => {
    const on = r.layers.some(l => l.source === id), name = escape(sourceName(id));
    return `<button class="soundtile ${on ? 'chosen' : ''}" data-act="lib" data-src="${id}" style="--c:${sourceTint(id)}" aria-pressed="${on}" aria-label="${name}: ${on ? t('library.added') : t('library.add')}">
        <span class="mark">${icon(on ? 'check' : 'plus')}</span><span class="orb">${sourceIcon(id)}</span><b>${name}</b><span class="mini">${sourceNote(id)}</span>${isOwn(id) ? '' : tasteMark(settings.sounds, id)}</button>`;
  };
  const own = mine.map(o => `<div class="ownwrap">${sound(o.id)}<button class="icon own-more" data-act="ownMore" data-src="${o.id}" aria-label="${t('own.more')}: ${escape(o.name)}">${icon('more')}</button></div>`).join('');
  const add = `<button class="soundtile add" data-act="ownNew" style="--c:#8cdbd3"><span class="orb">${icon('plus')}</span><b>${t('own.add')}</b><span class="mini">${t('own.addNote')}</span></button>`;
  const tiles = category === 'own' ? add + own : list.map(sound).join('') + (category === 'all' ? own + add : '');
  return `<div class="scroll" role="tablist">${cats.map(c => `<button class="chip ${c === category ? 'on' : ''}" role="tab" aria-selected="${c === category}" data-act="cat" data-cat="${c}">${t(('cat.' + c) as MessageKey)}</button>`).join('')}</div>
    <div class="libhead"><p class="mini">${t('library.count', { n: r.layers.length })}</p>
     ${backTo === 'mixer' ? `<button class="chip back" data-act="go" data-to="mixer">${icon('back')} ${t('dock.mixer')}</button>` : ''}</div>
    <div class="soundgrid">${tiles}</div>
    ${category === 'own' ? `<p class="mini center">${mine.length ? t('own.store', { size: mb(sounds.bytes) }) : t('own.storeNone')}</p>` : libraryFoot()}`;
}
const libraryFoot = () => `<p class="mini center">${t('library.hold')}</p>
    <details class="origin mini"><summary>${t('library.origin')}</summary><p>${t('library.origin.forest')}</p><p>${t('library.origin.birds')}</p><p>${t('library.origin.owl')}</p><p>${t('library.origin.fan')}</p><p>${t('library.origin.synth')}</p></details>`;

function curveIcon(type: (typeof FADE_TYPES)[number]): string {
  let d = '';
  for (let k = 0; k <= 30; k++) d += (k ? 'L' : 'M') + (2 + k * 1.8).toFixed(1) + ' ' + (2 + (1 - fadeCurve(type, k / 30)) * 20).toFixed(1);
  return `<svg viewBox="0 0 58 24" aria-hidden="true"><path d="${d}"/></svg>`;
}

function timerHtml(): string {
  const r = current(), tm = r.timer, locked = session.active;
  const atMark = (share: number) => clock(Math.round(tm.minutes * 60 * share));
  const auto = Math.min(30, tm.minutes / 2);
  const fades = [1, 3, 5, 10, 15, 20, 30, 45].filter(x => x < tm.minutes);
  return `<div class="glass"><p class="mini">${t('timer.duration')}</p><div class="seg thirds">${DURATIONS.map(m =>
      `<button data-act="minutes" data-n="${m}" aria-pressed="${tm.minutes === m}" ${locked ? 'disabled' : ''}>${lengthText(m)}</button>`).join('')}</div>
     ${tm.minutes === ALL_NIGHT ? `<div class="nightnote" id="nightNote"><b>${t('timer.nightTitle')}</b><p class="mini">${t('timer.nightNote', { n: Math.round(planFor(tm).fade / 60) })}</p></div>` : ''}</div>
    <div class="glass">
     <label class="field">${t('timer.attack')}<select id="attack" ${locked ? 'disabled' : ''}>${ATTACKS.map(s =>
      `<option value="${s}" ${tm.attack === s ? 'selected' : ''}>${t('timer.sec', { n: s })}</option>`).join('')}</select></label>
     <label class="field">${t('timer.fadeLength')}<select id="fade" ${locked ? 'disabled' : ''}>
      <option value="auto" ${tm.fade === 'auto' ? 'selected' : ''}>${t('timer.auto', { t: clock(auto * 60) })}</option>
      ${fades.map(m => `<option value="${m}" ${tm.fade === m * 60 ? 'selected' : ''}>${t('player.minutes', { n: m })}</option>`).join('')}</select></label>
     <p class="mini">${t('timer.fadeType')}</p>
     <div class="seg curves">${FADE_TYPES.map(f =>
      `<button data-act="fadeType" data-type="${f}" aria-pressed="${tm.fadeType === f}" ${locked ? 'disabled' : ''}>${curveIcon(f)}${t(('fade.' + f) as MessageKey)}</button>`).join('')}</div>
     <svg class="graph" id="graph" viewBox="0 0 300 64" preserveAspectRatio="none" aria-hidden="true"></svg>
     <div class="legend"><span>0:00</span><span id="fadeAt"></span><span id="endAt"></span></div>
    </div>
    <div class="glass"><div class="line"><span>${t('nature.title')}</span><button class="tog ${tm.nature ? 'on' : ''}" data-act="nature" role="switch" aria-checked="${tm.nature}" aria-label="${escape(t('nature.title'))}" ${locked ? 'disabled' : ''}></button></div>
     <p class="mini" id="natureNote">${tm.nature ? t('nature.note', { birds: atMark(MARKS.start), quiet: atMark(MARKS.quiet), base: atMark(MARKS.base) }) : t('nature.off')}</p></div>
    ${locked ? `<button class="glass wide" data-act="extend">${t('player.extend')}</button>` : ''}
    <p class="mini">${t(locked ? 'timer.locked' : 'timer.help')}</p>
    <button class="mint big" data-act="go" data-to="player">${t('timer.done')}</button>`;
}

const atmosphereHtml = (): string => `<header class="bar"><button class="icon" data-act="go" data-to="collection" aria-label="${t('nav.back')}">${icon('back')}</button><h2 class="ask">${t('atm.ask')}</h2><span></span></header>` + atmosphere.html();
const tasteHtml = (): string => `<header class="bar"><button class="icon" data-act="go" data-to="atmosphere" aria-label="${t('nav.back')}">${icon('back')}</button><h2>${t('taste.title')}</h2><span></span></header>` + atmosphere.tasteHtml();

function collectionHtml(): string {
  const all = col.list();
  return head(t('collection.title')) +
    `<div class="seg" role="tablist">${(['mine', 'catalog'] as const).map(k => `<button role="tab" data-act="ctab" data-tab="${k}" aria-pressed="${collectionTab === k}">${t(k === 'mine' ? 'collection.mine' : 'collection.catalog')}</button>`).join('')}</div>` +
    (collectionTab === 'catalog' ? catalog.html() :
      `<button class="entry" data-act="go" data-to="atmosphere">${icon('sparks')}<span><b>${t('atm.title')}</b><span class="mini">${t('atm.sub')}</span></span>${icon('next')}</button>
      <div class="tiles">${all.map(c => `<div class="tilewrap">${tile(c.id, c.id === currentId, 'openc')}
        <button class="icon tilemore" data-act="more" data-id="${escape(c.id)}" aria-label="${t('collection.more')}: ${escape(nameOf(c.id))}">${icon('more')}</button></div>`).join('')}</div>
      <button class="wide" data-act="addShared">${t('share.add')}</button>`);
}

function settingsHtml(): string {
  const tog = (act: string, on: boolean, label: string, extra = '') =>
    `<div class="line">${label}<button class="tog ${on ? 'on' : ''}" data-act="${act}" ${extra} role="switch" aria-checked="${on}" aria-label="${escape(label)}"></button></div>`;
  return head(t('settings.title')) +
    `<h3>${t('settings.night')}</h3>${nightSettingsHtml()}
    <h3>${t('settings.sound')}</h3><div class="glass">
     ${tog('balance', settings.balance, t('settings.balance'))}
     <p class="mini">${t('settings.balanceHint')}</p>
     ${tog('resumeCall', settings.resumeAfterCall, t('settings.resumeAfterCall'))}
     <p class="mini">${t('settings.resumeAfterCallHint')}</p></div>
    <h3>${t('backup.title')}</h3><div class="glass stacked"><p class="mini">${t('backup.note')}</p>
     <p class="mini" id="backupLast">${lastBackup()}</p>
     <div class="buttons"><button data-act="backupSave">${t('backup.save')}</button><button data-act="backupOpen">${t('backup.restore')}</button></div></div>
    <h3>${t('settings.app')}</h3>
    <div class="glass"><p class="mini">${t('settings.language')}</p><div class="langs">${(['auto', ...LANGS] as const).map(l =>
      `<button data-act="lang" data-lang="${l}" aria-pressed="${settings.language === l}">${l === 'auto' ? t('lang.auto') : DICTS[l].langName}</button>`).join('')}</div></div>
    ${'vibrate' in navigator ? `<div class="glass">${tog('haptics', settings.haptics, t('settings.haptics'))}<p class="mini">${t('settings.hapticsHint')}</p></div>` : ''}
    <button class="entry plain" data-act="go" data-to="about">${icon('info')}<span><b>${t('about.title')}</b><span class="mini">${t('about.sub')}</span></span>${icon('next')}</button>
    ${support.link ? `<a class="entry plain" id="support" href="${escape(support.link)}" target="_blank" rel="noopener noreferrer">${icon('heart')}<span><b>${t('support.title')}</b><span class="mini">${t('support.note')}</span></span>${icon('out')}</a>` : ''}
    ${installEntry()}`;
}

/** The journal, the way to the PC and the sound output: for checks, behind five taps on the build. */
function serviceHtml(): string {
  const i = engine.info(), entries = journal.all().slice(-60).reverse();
  return `<details class="glass" id="check" open><summary>${t('settings.check')}</summary>
     <dl class="facts"><dt>${t('settings.output')}</dt><dd>${i.outputMode === 'direct' ? t('settings.outputA') : t('settings.outputB')}</dd>
      <dt>AudioContext</dt><dd>${escape(i.contextState)}${i.sampleRate ? ' · ' + i.sampleRate + ' Hz' : ''}</dd><dt>iOS audioSession</dt><dd>${escape(i.audioSession)}</dd></dl>
     <div class="seg">${(['direct', 'stream'] as OutputMode[]).map(m =>
      `<button data-act="mode" data-mode="${m}" aria-pressed="${settings.outputMode === m}" ${session.active ? 'disabled' : ''}>${m === 'direct' ? t('settings.outputA') : t('settings.outputB')}</button>`).join('')}</div>
     ${__RELEASE__ ? '' : `<p class="mini">${t('settings.outputHint')} <a href="./p0/">P0</a></p>`}
     <p class="mini">${t('settings.journal', { n: journal.all().length })}</p>
     <div class="buttons">
      <button data-act="share">${t('settings.share')}</button><button data-act="download">${t('settings.download')}</button>
      <button data-act="send" ${pcAvailable ? '' : 'hidden'}>${t('settings.send')}</button><button data-act="copy">${t('settings.copy')}</button>
      <button data-act="clear">${t('settings.clear')}</button><button data-act="serviceHide">${t('about.serviceHide')}</button>
     </div>
     <pre class="log">${escape(entries.map(e => line(e.ts, e.ev, e.data)).join('\n'))}</pre>
    </details>`;
}

function aboutScreen(): string {
  const size = offline === 'ready' && manifest?.bytes ? ' · ' + mb(manifest.bytes) : '';
  return head(t('about.title'), 'settings') + aboutHtml({
    rows: [[t('settings.offline'), offlineText() + size], [t('settings.storage'), t(col.storage === 'indexeddb' ? 'settings.storage.indexeddb' : 'settings.storage.memory')]],
    build: BUILD, service: service.open ? serviceHtml() : '',
  });
}

// R29–R31, R50: three cards with previews; the clock settings only when a clock is chosen.
function nightSettingsHtml(): string {
  const n = settings.night;
  const sample = `<b>${clockText(new Date(2026, 0, 1, 21, 17))}</b>`;
  const cards = NIGHT_MODES.map(m => `<button class="ncard ${m}" data-act="nightMode" data-mode="${m}" aria-pressed="${n.mode === m}">
      <i>${m === 'autolock' ? icon('moon') : m === 'scene' ? scenePicture(current().scene, 'night', envNow().season) + sample : sample}</i>${t(('night.mode.' + m) as MessageKey)}</button>`).join('');
  const desc = `<p class="mini">${t(('night.desc.' + n.mode) as MessageKey)}</p>`;
  if (n.mode === 'autolock') return `<div class="ncards">${cards}</div>${desc}`;
  const pct = clockPercent(n.level);
  // iOS draws its bar over the upright clock and a web app cannot hide it.
  const bar = /iPhone/.test(navigator.userAgent) ? `<p class="mini" id="barHint">${t('night.bar')}</p>` : '';
  return `<div class="ncards">${cards}</div>${desc}${bar}
    <div class="glass">
     <button class="nightface" data-act="nightPreview" aria-label="${t('night.preview')}">
      ${n.mode === 'scene' ? `<span class="nf-bg">${scenePicture(current().scene, 'night', envNow().season)}</span>` : ''}
      <span class="nf-digits">${clockText(new Date())}</span></button>
     <p class="mini center">${t('night.preview')}</p>
     <div class="line">${t('night.color')}<span class="swatches">${CLOCK_COLORS.map((c, i) =>
      `<button class="swatch" data-act="nightColor" data-n="${i}" style="background:${c}" aria-pressed="${n.color === i}" aria-label="${t(('night.color.' + i) as MessageKey)}"></button>`).join('')}</span></div>
     <div class="line">${t('night.level')}<output id="nightLevelOut">${pct}%</output></div>
     <input type="range" id="nightLevel" min="0" max="${CLOCK_STEPS - 1}" step="1" value="${n.level}" aria-label="${t('night.level')}" aria-valuetext="${pct}%">
     <div class="between mini"><span>0%</span><span>10%</span><span>100%</span></div>
     ${n.mode === 'scene' ? `<div class="line">${t('night.bg')}<output id="nightBgOut">${n.bg}%</output></div>
     <input type="range" id="nightBg" min="0" max="100" step="1" value="${n.bg}" aria-label="${t('night.bg')}" aria-valuetext="${n.bg}%">` : ''}
     <label class="field">${t('night.after')}<select id="nightAfter">${NIGHT_AFTER.map(a =>
      `<option value="${a}" ${n.after === a ? 'selected' : ''}>${t(('night.after.' + a) as MessageKey)}</option>`).join('')}</select></label>
     ${n.after === 'auto' ? `<p class="mini">${t('night.afterHint')}</p>` : ''}
     ${ScreenKeeper.supported ? '' : `<p class="mini">${t('night.noWakeLock')}</p>`}
    </div>
    <div class="glass"><p class="mini">${t('night.gestures')}</p>
     ${GESTURES.map(g => `<div class="line">${t(('night.gesture.' + g) as MessageKey)}<button class="tog ${n.gestures[g] ? 'on' : ''}" data-act="gesture" data-g="${g}" role="switch" aria-checked="${n.gestures[g]}" aria-label="${t(('night.gesture.' + g) as MessageKey)}"></button></div>`).join('')}
     <p class="mini">${t('night.gesturesHint')}</p>
     <button class="wide" data-act="nightGuide">${t('night.showGuide')}</button></div>`;
}

/** Live preview while a slider moves (no re-render under the finger). */
function paintPreview(): void {
  const n = settings.night, pct = clockPercent(n.level);
  const d = root.querySelector<HTMLElement>('.nf-digits');
  if (d) { d.style.color = CLOCK_COLORS[n.color]; d.style.opacity = String(digitOpacity(pct)); }
  const bg = root.querySelector<HTMLElement>('.nf-bg');
  if (bg) bg.style.opacity = String(n.bg / 100);
  const lo = root.querySelector('#nightLevelOut'), bo = root.querySelector('#nightBgOut');
  if (lo) lo.textContent = pct + '%';
  if (bo) bo.textContent = n.bg + '%';
  root.querySelector('#nightLevel')?.setAttribute('aria-valuetext', pct + '%');
  root.querySelector('#nightBg')?.setAttribute('aria-valuetext', n.bg + '%');
  if (night?.open) night.paint();
}

// Unit in the reader's language: МБ in ru and uk, MB in en and es.
const mb = (bytes: number) => {
  const n = bytes / 1048576;
  try { return new Intl.NumberFormat(lang(), { style: 'unit', unit: 'megabyte', unitDisplay: 'short', maximumFractionDigits: 1 }).format(n); }
  catch { return n.toLocaleString(lang(), { maximumFractionDigits: 1 }) + ' MB'; }
};

function line(ts: number, ev: string, data?: Record<string, unknown>): string {
  const body = data ? Object.entries(data).filter(([k]) => k !== 'ua').map(([k, v]) => k + '=' + (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' ') : '';
  return new Date(ts).toTimeString().slice(0, 8) + ' ' + ev + ' ' + body;
}

function offlineText(): string {
  return ({ unsupported: t('offline.unsupported'), dev: t('offline.dev'), checking: t('offline.checking'), ready: t('offline.ready'),
    incomplete: t('offline.incomplete', { files: offlineDetail }), error: t('offline.none') } as Record<OfflineState, string>)[offline];
}

function renderBadge(): void {
  document.documentElement.dataset.offline = offline;
}

// ---------- live parts (time, state, buttons) ----------
/** During a session the chip shows that session's timer (with +15), not the open composition's. */
const chipMinutes = (): number => (session.active && session.plan ? Math.round(session.plan.end / 60) : current().timer.minutes);
/** «60 min», «All night», and «8 h 15 min» once the night was extended. */
const lengthText = (n: number): string => n < ALL_NIGHT ? t('player.minutes', { n }) : n === ALL_NIGHT ? t('timer.allNight')
  : t('player.hours', { h: Math.floor(n / 60), n: n % 60 });
const sessionPlan = (): Plan => (session.plan && (session.active || session.state === 'ended') ? session.plan : planFor(current().timer));

function live(): void {
  if (!col) return;
  const st = session.state, plan = sessionPlan();
  const tNow = session.active || st === 'ended' ? session.status?.t ?? 0 : 0;
  const stateEl = root.querySelector('#state');
  if (stateEl) stateEl.textContent = t(('state.' + st) as MessageKey) + (speed > 1 ? ' · ×' + speed : '');
  const time = root.querySelector('#time');
  if (time) time.textContent = session.active ? clock(Math.max(0, plan.end - tNow)) : st === 'ended' ? '0:00' : clock(plan.end);
  const chip = root.querySelector('#timerChip');
  if (chip) chip.textContent = lengthText(chipMinutes());
  const play = root.querySelector<HTMLButtonElement>('#play');
  if (play) {
    const label = st === 'playing' ? t('player.pause') : st === 'paused' || st === 'interrupted' ? t('player.resume') : t('player.play');
    play.innerHTML = icon(st === 'playing' ? 'pause' : 'play', st !== 'playing') + `<span class="sr">${label}</span>`;
    play.setAttribute('aria-label', label);
    play.disabled = st === 'preparing';
    // Dimmed but alive: a tap says what is missing.
    play.classList.toggle('idle', session.nothingToPlay);
  }
  const np = root.querySelector<HTMLButtonElement>('.panel.open #npPlay');
  if (np && play) {
    np.innerHTML = play.innerHTML;
    np.setAttribute('aria-label', play.getAttribute('aria-label')!);
    np.disabled = play.disabled;
    np.classList.toggle('idle', session.nothingToPlay);
    const [what, left] = root.querySelector('#npInfo')!.children;
    what.textContent = st === 'ready' || st === 'playing' ? layersText(current()) || t('player.silent') : t(('state.' + st) as MessageKey);
    left.textContent = time?.textContent ?? '';
  }
  const row = root.querySelector<HTMLElement>('#sessionRow');
  if (row) row.hidden = !session.active;
  const ext = root.querySelector<HTMLButtonElement>('#extend');
  if (ext) ext.disabled = !(st === 'playing' || st === 'paused' || st === 'interrupted');
  const sub = root.querySelector('#sub');
  if (sub) {
    let text = '';
    if (st === 'interrupted') {
      text = t(session.pauseReason === 'media' ? 'player.interrupt.media' : session.pauseReason === 'other-instance' ? 'player.interrupt.other' : 'player.interrupt.system');
    } else if (st === 'playing' || st === 'paused') {
      const fadeStart = plan.ext ? plan.ext.at : plan.end - plan.fade;
      text = (tNow >= fadeStart ? t('player.fading') + ' · ' : '') + Math.round(gainAt(plan, tNow) * 100) + '%';
    } else if (st === 'ended') {
      text = t(session.endReason === 'timer' ? 'player.endedTimer' : 'player.endedUser');
    } else if (st === 'error') {
      text = t('notice.loadFail', { e: session.error });
    }
    sub.textContent = text;
  }
  const graph = root.querySelector('#graph');
  if (graph) renderGraph(graph, plan, tNow);
}

let graphKey = '';
function renderGraph(g: Element, plan: Plan, tNow: number): void {
  const key = JSON.stringify(plan) + screen;
  if (key !== graphKey || !g.firstChild) {
    graphKey = key;
    let d = '';
    for (let k = 0; k <= 240; k++) d += (k ? 'L' : 'M') + (k / 240 * 300).toFixed(1) + ' ' + (60 - gainAt(plan, k / 240 * plan.end) * 54).toFixed(1);
    g.innerHTML = `<line class="axis" x1="0" y1="60.5" x2="300" y2="60.5"/><path class="area" d="${d}L300 60L0 60Z"/><path class="curve" d="${d}"/><line class="pos" id="pos" x1="0" x2="0" y1="0" y2="64"/>`;
    const fadeStart = plan.ext ? plan.ext.at : plan.end - plan.fade;
    const fa = root.querySelector('#fadeAt'), ea = root.querySelector('#endAt');
    if (fa) {
      fa.textContent = clock(fadeStart);
      // A late fade is labelled near its place, not in the middle.
      (fa as HTMLElement).style.margin = fadeStart / plan.end > 0.75 ? '0 12px 0 auto' : '';
    }
    if (ea) ea.textContent = clock(plan.end);
  }
  const x = Math.min(300, tNow / plan.end * 300).toFixed(1);
  const pos = g.querySelector('#pos');
  pos?.setAttribute('x1', x);
  pos?.setAttribute('x2', x);
}

// ---------- notices (fixed area: visible wherever the page is scrolled) ----------
// Info hides after 5 s, warnings after 12 s; one with a button or marked
// `stay` waits for the user. On a screen change the passing ones go, so they
// never sit over sliders and rows (P2 iPhone run 6).
function notice(text: string, kind: '' | 'warn' = '', action?: [string, () => void], stay = false): void {
  let area = document.getElementById('toasts');
  if (!area) { area = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.append(area); }
  for (const old of area.children) if (old.getAttribute('data-text') === text) old.remove();
  const n = h('div', { class: 'toast ' + kind, role: 'status', 'data-text': text });
  if (!action && !stay) n.dataset.passing = '1';
  n.append(h('span', {}, text));
  const buttons = h('div', { class: 'row' });
  if (action) {
    const b = h('button', {}, action[0]);
    b.onclick = () => { action[1](); n.remove(); };
    buttons.append(b);
  }
  const close = h('button', {}, t('notice.hide'));
  close.onclick = () => n.remove();
  buttons.append(close);
  n.append(buttons);
  area.append(n);
  if (!action && !stay) setTimeout(() => n.remove(), kind ? 12000 : 5000);
}

/** Play with nothing to play: say so and lead to the sounds. */
function nothingToPlay(): void {
  const off = current().layers.length > 0;
  // The way out may be on the screen already.
  const to: Screen = off ? 'mixer' : 'library';
  const there = screen === to;
  notice(t(off ? 'notice.allOff' : 'notice.noSounds'), 'warn', there ? undefined : [t(off ? 'dock.mixer' : 'dock.sounds'), () => go(to)]);
  document.querySelector('#toasts')!.lastElementChild!.setAttribute('data-key', 'silent');
}

// ---------- sheets ----------
function sheet(title: string, body: string, bind: (s: HTMLElement) => void): void {
  closeSheet();
  const s = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  s.innerHTML = `<section><div class="between"><h3>${escape(title)}</h3><button class="icon" data-close aria-label="${t('nav.close')}">${icon('x')}</button></div>${body}</section>`;
  s.addEventListener('click', e => { if (e.target === s || (e.target as Element).closest('[data-close]')) closeSheet(); });
  document.body.append(s);
  bind(s);
  s.querySelector<HTMLElement>('input,button:not([data-close])')?.focus();
}
function closeSheet(): void { document.querySelector('.sheet')?.remove(); }

function askName(title: string, initial: string, done: (name: string) => void, max = 80): void {
  sheet(title, `<label class="stack">${t('save.name')}<input id="nameInput" maxlength="${max}" value="${escape(initial)}"></label>
    <div class="row"><button data-close>${t('save.cancel')}</button><button class="mint" id="nameOk">${t('save.ok')}</button></div>`, s => {
    const input = s.querySelector<HTMLInputElement>('#nameInput')!;
    const ok = () => { const v = input.value.trim(); if (!v) return; closeSheet(); done(v); };
    s.querySelector<HTMLButtonElement>('#nameOk')!.onclick = ok;
    input.onkeydown = e => { if (e.key === 'Enter') ok(); };
  });
}

function moreSheet(id: string): void {
  const c = col.get(id);
  if (!c) return;
  const fav = settings.favourite === id;
  sheet(nameOf(id), `<button class="option" data-x="share">${icon('share')} ${t('share.menu')}</button><button class="option" data-x="fav">${icon('star', fav)} ${t(fav ? 'collection.unfav' : 'collection.fav')}</button>
    ${c.builtin ? '' : `<button class="option" data-x="rename">${t('collection.rename')}</button><button class="option danger" data-x="delete">${t('collection.delete')}</button>`}`, s => {
    s.querySelector<HTMLButtonElement>('[data-x="share"]')!.onclick = () => shareSheet(id);
    s.querySelector<HTMLButtonElement>('[data-x="fav"]')!.onclick = () => {
      settings.favourite = fav ? null : id; saveSettings(); closeSheet(); render();
    };
    const rn = s.querySelector<HTMLButtonElement>('[data-x="rename"]');
    if (rn) rn.onclick = () => askName(t('rename.title'), nameOf(id), name => { col.rename(id, name); render(); });
    const del = s.querySelector<HTMLButtonElement>('[data-x="delete"]');
    if (del) del.onclick = () => {
      if (!confirm(t('collection.deleteAsk', { name: nameOf(id) }))) return;
      closeSheet();
      if (id === currentId) switchTo(builtinId(c.recipe.scene));
      if (settings.favourite === id) { settings.favourite = null; saveSettings(); }
      col.remove(id);
      journal.add('composition-delete', { id });
      render();
    };
  });
}

// ---------- events (delegated) ----------
root.addEventListener('click', e => {
  if (col && (ownScreen.click(e.target as Element) || map.click(e.target as Element) || atmosphere.click(e.target as Element) || catalog.click(e.target as Element))) return;
  const el = (e.target as Element).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled || !col) return;
  const d = el.dataset;
  switch (d.act) {
    case 'mtab': mixerTab = d.tab as 'list' | 'map'; render(); root.querySelector('.pbody')?.scrollTo(0, 0); break;
    case 'go': go(d.to as Screen); break;
    case 'pick': galleryPick = d.id!; render(); break;
    case 'open': switchTo(galleryPick); screen = 'player'; render(); break;
    case 'quick': {
      const c = col.create(t('gallery.quick'), quickExample());
      switchTo(c.id); screen = 'player'; render(); break;
    }
    case 'favplay': if (settings.favourite) { screen = 'player'; switchTo(settings.favourite, true); } break;
    case 'play':
      buzz();
      if (session.nothingToPlay) nothingToPlay();
      void session.toggle();
      break;
    case 'stop': buzz(); session.stop(); break;
    case 'extend': session.extend(); break;
    case 'prev': switchTo(neighbour(-1)); break;
    case 'next': switchTo(neighbour(1)); break;
    case 'toggle': toggleLayer(d.src as SoundId); render(); break;
    case 'remove': removeLayer(d.src as SoundId); render(); break;
    case 'lib': libraryTap(d.src as SoundId); render(); break;
    case 'cat': category = d.cat as typeof category; render(); break;
    case 'ownNew': newSound(); break;
    case 'ownMore': ownSheet(d.src as OwnId); break;
    case 'undo': if (col.undo(currentId)) apply(); render(); break;
    case 'redo': if (col.redo(currentId)) apply(); render(); break;
    case 'save': col.save(currentId); journal.add('save', { id: currentId }); notice(t('notice.saved')); render(); break;
    case 'saveNew':
      askName(t('save.title'), t('save.default', { scene: nameOf(currentId) }), name => {
        const c = col.saveAsNew(currentId, name);
        journal.add('save-new', { from: currentId, id: c.id });
        switchTo(c.id);
        notice(t('notice.savedNew', { name }));
      });
      break;
    case 'revert': col.revert(currentId); apply(); journal.add('revert', { id: currentId }); notice(t('notice.reverted')); render(); break;
    case 'minutes': edit(r => {
      r.timer.minutes = Number(d.n);
      if (typeof r.timer.fade === 'number' && r.timer.fade >= r.timer.minutes * 60) r.timer.fade = 'auto';
    }); render(); break;
    case 'nature': edit(r => { r.timer.nature = !r.timer.nature; }); journal.add('nature', { on: current().timer.nature }); render(); break;
    case 'dynamics': edit(r => { r.dynamics = d.kind as Dynamics; }); journal.add('dynamics', { kind: d.kind }); render(); break;
    case 'fadeType': edit(r => { r.timer.fadeType = d.type as Recipe['timer']['fadeType']; }); render(); break;
    case 'ctab': catalog.leave(); collectionTab = d.tab as 'mine' | 'catalog'; render(); root.querySelector('.view')?.scrollTo(0, 0); break;
    case 'openc': switchTo(d.id!); screen = 'player'; render(); break;
    case 'more': moreSheet(d.id!); break;
    case 'lang': {
      settings.language = d.lang as AppSettings['language'];
      saveSettings();
      setLang(settings.language === 'auto' ? detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]) : settings.language);
      journal.add('language', { choice: settings.language, lang: lang() });
      render();
      break;
    }
    case 'look': {
      const key = d.k as keyof Look;
      settings.look = cleanLook({ ...settings.look, [key]: d.v });
      saveSettings();
      journal.add('look', { ...settings.look }); render(); break;
    }
    case 'nightMode':
      settings.night.mode = d.mode as NightMode; saveSettings();
      journal.add('night-mode', { mode: settings.night.mode }); render(); armIdle(); break;
    case 'nightColor': settings.night.color = Number(d.n); saveSettings(); render(); break;
    case 'nightPreview': night.show('preview'); break;
    case 'nightGuide': night.showGuide(); break;
    case 'gesture': {
      const g = d.g as Gesture;
      settings.night.gestures[g] = !settings.night.gestures[g]; saveSettings();
      journal.add('night-gestures', { ...settings.night.gestures }); render(); break;
    }
    case 'resumeCall':
      settings.resumeAfterCall = !settings.resumeAfterCall; saveSettings();
      journal.add('resume-after-call', { on: settings.resumeAfterCall }); render(); break;
    case 'haptics': settings.haptics = !settings.haptics; saveSettings(); render(); break;
    case 'balance': settings.balance = !settings.balance; saveSettings(); apply(); journal.add('balance', { on: settings.balance, session: session.state }); render(); break;
    case 'build':
      if (!service.tap()) break;
      checkPc();
      render();
      root.querySelector('#check')?.scrollIntoView({ block: 'start' });
      notice(t('about.serviceShown'));
      break;
    case 'serviceHide': service.close(); render(); break;
    case 'mode':
      if (session.active || settings.outputMode === d.mode) break;
      settings.outputMode = d.mode as OutputMode;
      saveSettings();
      journal.add('output-mode', { mode: settings.outputMode });
      void col.flush().then(() => location.reload());
      break;
    case 'install': installSheet(); break;
    case 'addShared': addSheet(); break;
    case 'backupSave': backupSheet(); break;
    case 'backupOpen': if (session.active) notice(t('notice.finishFirst'), 'warn'); else openBackup(); break;
    case 'share': void shareJournal(); break;
    case 'download': downloadJournal(); break;
    case 'send': void sendJournal(); break;
    case 'copy': void navigator.clipboard.writeText(journal.text()).then(() => notice(t('notice.copied')), () => notice(t('notice.copyFail'), 'warn')); break;
    case 'clear':
      if (!confirm(t('settings.clearAsk'))) break;
      journal.clear();
      journal.add('journal-cleared', { build: BUILD });
      render();
      break;
  }
});

root.addEventListener('change', e => {
  const el = e.target as HTMLSelectElement | HTMLInputElement;
  if (el.id === 'nightAfter') { settings.night.after = el.value as NightAfter; saveSettings(); journal.add('night-after', { after: settings.night.after }); render(); return; }
  if (el.id === 'nightLevel' || el.id === 'nightBg') { saveSettings(); return; }
  if (el.dataset.every) {
    const id = el.dataset.every as SourceId;
    const now = current().layers.find(l => l.source === id);
    if (isEpisodic(id)) setEvery(id, el.value === 'auto' ? undefined : el.value === 'manual' ? nearest(gapOf(id, now?.every)) : Number(el.value) as Every);
    return;
  }
  if (el.dataset.bound) {
    const id = el.dataset.src as SourceId, v = Number(el.value);
    const now = current().layers.find(l => l.source === id)?.every;
    // Bounds never cross: moving one past the other takes it along.
    if (Array.isArray(now)) setEvery(id, el.dataset.bound === '0' ? [v, Math.max(v, now[1])] : [Math.min(v, now[0]), v]);
    return;
  }
  if (el.id === 'attack') { edit(r => { r.timer.attack = Number(el.value); }); render(); }
  if (el.id === 'fade') { edit(r => { r.timer.fade = el.value === 'auto' ? 'auto' : Number(el.value) * 60; }); render(); }
  if (el.matches('input[type=range]')) {
    dragging = false;
    if (!keyHeld) strokeMarked = false;
    if (el.id === 'master') saveSettings();
    if (el.id === 'mapSpeed') journal.add('place', { source: map.source, move: 'speed', speed: Number(el.value) });
    if (el.dataset.level) journal.add('level', { source: el.dataset.level, level: Number(el.value) });
    render();
  }
});

// A drag is one undo step (R38): recorded with the first move, so a touch
// that moves nothing leaves no empty step.
root.addEventListener('pointerdown', e => {
  const el = e.target as HTMLElement;
  if (el.matches('input[type=range]')) { dragging = true; strokeMarked = keyHeld = false; }
  const cmp = el.closest<HTMLElement>('#compare');
  if (cmp) {
    e.preventDefault();
    try { cmp.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    startCompare();
  }
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  root.addEventListener(type, e => { if ((e.target as Element).closest?.('#compare')) stopCompare(); }, true);
}
// The finger is up: a touch without a move sends no «change».
for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => { dragging = false; });
root.addEventListener('keydown', e => {
  const el = e.target as HTMLElement;
  if (e.key === 'Escape' && isPanel(screen)) { if (screen === 'own') ownScreen.back(); else go('player'); return; }
  map.key(e);
  if (el.id === 'compare' && (e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startCompare(); }
  if (el.matches('input[data-level],#mapSpeed') && !e.repeat && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) { keyHeld = true; strokeMarked = false; }
});
root.addEventListener('keyup', e => { keyHeld = false; if ((e.target as HTMLElement).id === 'compare') stopCompare(); });

// R41: a long press on a sound in the library opens its preferences. The tap
// that ends the press must not add the sound as well.
const HOLD_MS = 500;
let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
let held = false;
const dropHold = () => { if (hold) clearTimeout(hold.timer); hold = null; };
const libraryTile = (e: Event) => (e.target as Element).closest<HTMLElement>('.soundtile[data-act="lib"]');
function openHeld(source: SoundId): void {
  dropHold();
  held = true;
  buzz();
  soundSheet(source);
}
root.addEventListener('pointerdown', e => {
  dropHold();
  held = false;
  const tile = libraryTile(e);
  if (tile && e.button === 0) hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => openHeld(tile.dataset.src as SoundId), HOLD_MS) };
});
root.addEventListener('pointermove', e => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) dropHold(); });
for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, dropHold);
root.addEventListener('scroll', dropHold, true);
root.addEventListener('click', e => { if (held) { held = false; e.stopPropagation(); e.preventDefault(); } }, true);
root.addEventListener('contextmenu', e => {
  if ((e.target as Element).closest('#compare')) e.preventDefault();
  // A right click, the menu key, or a long press where it comes as this event.
  const tile = libraryTile(e);
  if (tile) { e.preventDefault(); if (!held) { openHeld(tile.dataset.src as SoundId); held = false; } }
});

root.addEventListener('input', e => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'nightLevel' || el.id === 'nightBg') {
    if (el.id === 'nightLevel') settings.night.level = el.valueAsNumber; else settings.night.bg = el.valueAsNumber;
    paintPreview();
    return;
  }
  if (el.id === 'master') {
    settings.master = el.valueAsNumber;
    root.querySelector('#masterOut')!.textContent = settings.master + '%';
    el.setAttribute('aria-valuetext', settings.master + '%');
    apply();
    return;
  }
  if (el.id === 'mapSpeed' && map.source) {
    const id = map.source, speed = el.valueAsNumber;
    dragging = true;
    if (!strokeMarked) { strokeMarked = true; col.mark(currentId); }
    edit(r => {
      const l = r.layers.find(x => x.source === id);
      if (!l) return;
      const place = cleanPlace(id, { ...(l.place ?? defaultPlace(id)), speed });
      if (place) l.place = place; else delete l.place;
    }, false);
    map.speed();
    return;
  }
  const src = el.dataset.level as SoundId | undefined;
  if (!src) return;
  const v = el.valueAsNumber;
  // iOS may cancel the pointer while the slider still moves.
  dragging = true;
  if (!strokeMarked) { strokeMarked = true; col.mark(currentId); }
  edit(r => {
    const l = r.layers.find(x => x.source === src);
    if (l) { l.level = v; if (v > 0) l.on = true; }
  }, false);
  const pct = root.querySelector('#pct-' + src);
  if (pct) pct.textContent = v + '%';
  el.setAttribute('aria-valuetext', v + '%');
});

// Swipe the scene on the player (R05).
let swipe: { x: number; y: number } | null = null;
root.addEventListener('pointerdown', e => {
  if (screen === 'player' && (e.target as Element).closest('#hero') && !(e.target as Element).closest('button')) swipe = { x: e.clientX, y: e.clientY };
});
root.addEventListener('pointerup', e => {
  if (!swipe) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) switchTo(neighbour(dx < 0 ? 1 : -1));
});

// ---------- backup (R16) ----------
const day = (ms: number, withTime = false) => new Date(ms).toLocaleString(lang(), { day: 'numeric', month: 'long', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
function lastBackup(): string {
  const at = (col.meta[BACKUP_META] as { at?: unknown } | undefined)?.at;
  return typeof at === 'number' ? t('backup.last', { d: day(at, true) }) : t('backup.never');
}

/** Null: the user closed the share menu. Must be called straight from a tap. */
async function giveFile(parts: BlobPart[], name: string): Promise<'share' | 'download' | null> {
  const file = new File(parts, name + '.trelax', { type: 'application/octet-stream' });
  try {
    // The iPhone offers «Save to Files» here; where files cannot be shared, a download.
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return 'share'; }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    journal.add('file-share-fail', { message: String(e) });
  }
  download(file);
  return 'download';
}

/** Own sounds go into the file only with a consent of its own (R26). */
function backupSheet(): void {
  const mine = sounds.list();
  if (!mine.length) { void saveBackup(); return; }
  sheet(t('backup.save'), `<label class="option pickrow"><input type="checkbox" id="withOwn"><span>${t('own.backup', { n: mine.length, size: mb(sounds.bytes) })}<small>${t('own.backupNote')}</small></span></label>
    <p class="mini" id="backupWait" role="status" hidden></p><button class="wide mint" id="backupOk">${t('backup.save')}</button>`, s => {
    const box = s.querySelector<HTMLInputElement>('#withOwn')!, ok = s.querySelector<HTMLButtonElement>('#backupOk')!, wait = s.querySelector<HTMLElement>('#backupWait')!;
    let read: { sound: OwnSound; pcm: Int16Array<ArrayBuffer> }[] = [];
    // Read before the button works: iOS opens its share menu only straight from a tap.
    box.onchange = async () => {
      read = [];
      wait.hidden = !box.checked;
      if (!box.checked) { ok.disabled = false; return; }
      ok.disabled = true;
      wait.textContent = t('own.backupWait');
      try {
        const all: typeof read = [];
        for (const sound of mine) { const pcm = await sounds.pcm(sound.id); if (pcm?.byteLength !== sound.bytes) throw new Error('sound missing: ' + sound.id); all.push({ sound, pcm }); }
        if (!box.checked) return;
        read = all;
        wait.hidden = true;
      } catch (error) {
        journal.add('backup-sounds-fail', { message: String(error) });
        box.checked = false;
        wait.textContent = t('own.backupFail');
      }
      ok.disabled = false;
    };
    ok.onclick = () => { void saveBackup(read).then(done => { if (done) closeSheet(); }); };
  });
}

async function saveBackup(own: { sound: OwnSound; pcm: Int16Array<ArrayBuffer> }[] = []): Promise<boolean> {
  const now = new Date(), two = (n: number) => String(n).padStart(2, '0');
  const backup = makeBackup(col, settings, BUILD, now.getTime(), own.map(o => o.sound));
  const how = await giveFile(backupParts(backup, own.map(o => o.pcm)), `tapalog-relax-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`);
  if (!how) return false;
  journal.add('backup-save', { how, compositions: backup.compositions.length, sounds: own.length });
  col.putMeta(BACKUP_META, { at: now.getTime() });
  notice(t('backup.saved'));
  render();
  return true;
}

function openBackup(): void {
  document.getElementById('backupFile')?.remove();
  // No `accept`: iOS does not know .trelax and would grey the file out.
  const input = h('input', { type: 'file', id: 'backupFile', hidden: '' }) as HTMLInputElement;
  input.onchange = () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void readFile(file);
  };
  document.body.append(input);
  input.click();
}

async function readFile(file: File): Promise<void> {
  // A film picked by mistake is not read into memory: only as much as our first part can be.
  const head = backupHead(new Uint8Array(await file.slice(0, BACKUP_MAX_BYTES).arrayBuffer().catch(() => new ArrayBuffer(0))));
  const read = readBackup(head.text, file.size - head.end);
  journal.add('backup-read', read.ok ? { compositions: read.backup.compositions.length, skipped: read.skipped, unknown: read.unknown, version: read.backup.version, sounds: read.backup.sounds?.length ?? 0 } : { why: read.why, bytes: file.size });
  if (!read.ok) { notice(t(`backup.${read.why}`), 'warn'); return; }
  const plan = planRestore(read.backup, col, { scene: sceneName, copy: name => t('backup.name', { name }) }, () => col.newId());
  const absent = absentSounds(read.backup, id => sounds.has(id)).length;
  restoreSheet({ backup: read.backup, file, end: head.end }, plan, [absent ? t('own.absent', { n: absent }) : '', read.skipped ? t('backup.skipped', { n: read.skipped }) : '', read.unknown ? t('backup.unknown', { n: read.unknown }) : '']);
}

/** A checked file; its sounds are read only when they are wanted. */
interface OpenBackup { backup: Backup; file: File; end: number }

function restoreSheet(open: OpenBackup, plan: PlanItem[], warnings: string[]): void {
  const { backup } = open, all = backup.sounds ?? [], fresher = all.filter(o => !sounds.has(o.id));
  const hasSettings = Object.keys(backup.settings).length > 0;
  // A fresh app takes the settings too; one in use keeps its own unless asked.
  const fresh = !col.list().some(c => !c.builtin || col.dirty(c.id));
  const row = (id: string, name: string, note: string, on: boolean, off = false) => `<label class="option pickrow"><input type="checkbox" ${id} ${on ? 'checked' : ''} ${off ? 'disabled' : ''}><span>${escape(name)}<small>${escape(note)}</small></span></label>`;
  sheet(t('backup.ask'), `<p class="mini">${backup.created ? t('backup.from', { d: day(backup.created, true) }) : ''} ${plan.length ? '' : t('backup.empty')}</p>
    <div class="picklist">${hasSettings ? row('id="withSettings"', t('backup.settings'), t('backup.settingsNote'), fresh) : ''}${all.length ? row('id="withSounds"', t('own.restore', { n: all.length, size: mb(all.reduce((n, o) => n + o.bytes, 0)) }), t(fresher.length ? 'own.restoreNote' : 'own.restoreHere'), fresher.length > 0, !fresher.length) : ''}${plan.map((p, i) => row(`data-i="${i}"`, p.item.builtin ? sceneName(p.item.builtin) : p.item.name!, t(`backup.${p.kind}`), p.kind !== 'same', p.kind === 'same')).join('')}</div>
    ${warnings.filter(Boolean).map(w => `<p class="mini warnline">${escape(w)}</p>`).join('')}
    <div class="row"><button data-close>${t('save.cancel')}</button><button class="mint" id="restoreOk">${t('backup.ok')}</button></div>`, s => {
    const ok = s.querySelector<HTMLButtonElement>('#restoreOk')!, withSettings = s.querySelector<HTMLInputElement>('#withSettings'), withSounds = s.querySelector<HTMLInputElement>('#withSounds');
    const picked = () => plan.filter((p, i) => p.kind !== 'same' && s.querySelector<HTMLInputElement>(`[data-i="${i}"]`)!.checked);
    const check = () => { ok.disabled = !picked().length && !withSettings?.checked && !(withSounds?.checked && fresher.length); };
    s.addEventListener('change', check);
    check();
    ok.onclick = () => { ok.disabled = true; void restore(open, plan, picked(), !!withSettings?.checked, withSounds?.checked ? fresher.map(o => o.id) : []); };
  });
}

async function restore({ backup, file, end }: OpenBackup, plan: PlanItem[], picked: PlanItem[], withSettings: boolean, own: OwnId[]): Promise<void> {
  // Neither the volume nor a scene may change by itself while it sounds; a new
  // composition next to the others is no harm.
  if (session.active && (withSettings || picked.some(p => p.kind === 'new' && p.item.builtin))) { closeSheet(); notice(t('notice.finishFirst'), 'warn'); return; }
  const items = chosen(picked), added = new Set(items.map(i => i.composition.id));
  const next = withSettings ? mergeSettings(settings, backup, plan, id => added.has(id) || col.has(id)) : settings;
  // Sounds first: a composition never waits for one that failed. If the rest fails, they go again.
  try {
    await sounds.put(await backupSounds(file, end, backup, new Set(own)));
    await col.restore(items, withSettings ? { [SETTINGS_META]: next } : {});
  } catch (error) {
    await sounds.remove(own).catch(() => {});
    journal.add('backup-restore-fail', { message: String(error) });
    closeSheet();
    notice(t('backup.fail'), 'warn', undefined, true);
    return;
  }
  settings = next;
  if (withSettings) setLang(settings.language === 'auto' ? detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]) : settings.language);
  journal.add('backup-restore', { added: items.length, settings: withSettings, sounds: own.length });
  closeSheet();
  notice(t('backup.done', { n: items.length }));
  render();
}

// ---------- sharing (R17) ----------
function shareSheet(id: string): void {
  // What is heard now, with unsaved changes. The sound goes on.
  const shared: Shared = { name: nameOf(id), recipe: withoutOwn(col.working(id)) }, own = ownLayers(col.working(id)).length, link = shareLink(shared, location.href);
  journal.add('share-open', { length: link.length, layers: shared.recipe.layers.length, own });
  sheet(shared.name, `${own ? `<p class="mini warnline" id="shareOwn">${t('own.share', { n: own })}</p>` : ''}<div class="qr" role="img" aria-label="QR"></div><p class="mini center" id="qrNote">${t('share.scan')}</p>
    <button class="wide mint" id="shareSend">${icon('share')} ${t('share.send')}</button>
    <div class="row"><button id="shareCopy">${t('share.copy')}</button><button id="shareFile">${t('share.file')}</button></div>
    <p class="mini">${t('share.note')}</p>`, s => {
    void import('./ui/qr.ts').then(({ qrSvg }) => {
      const svg = qrSvg(link), box = s.querySelector('.qr')!;
      if (svg) box.innerHTML = svg;
      else { box.remove(); s.querySelector('#qrNote')!.textContent = t('share.big'); }
    }).catch(error => { journal.add('qr-fail', { message: String(error) }); s.querySelector('.qr')!.remove(); s.querySelector('#qrNote')!.remove(); });
    const copy = () => copyLink(link);
    s.querySelector<HTMLButtonElement>('#shareCopy')!.onclick = copy;
    s.querySelector<HTMLButtonElement>('#shareSend')!.onclick = () => {
      if (!navigator.share) { copy(); return; }
      navigator.share({ url: link }).then(() => { journal.add('share-sent', { how: 'link' }); closeSheet(); }, (e: Error) => { if (e.name !== 'AbortError') copy(); });
    };
    s.querySelector<HTMLButtonElement>('#shareFile')!.onclick = () => {
      const c = col.get(id)!, file = shareFile(shared, c.builtin ? col.newId() : id, BUILD);
      // Letters of any language stay; what file systems refuse goes.
      void giveFile(backupParts(file), shared.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/^\.+/, '') || 'tapalog-relax').then(how => { if (how) { journal.add('share-sent', { how: 'file' }); closeSheet(); } });
    };
  });
}

function copyLink(link: string): void {
  void navigator.clipboard.writeText(link).then(() => notice(t('share.copied')), () => notice(t('notice.copyFail'), 'warn'));
}

/** The address of the page may bring a composition. It is shown, never played. */
function openLink(): void {
  if (!location.hash.startsWith('#c=')) return;
  const link = location.href;
  // A reload must not ask again.
  history.replaceState(null, '', location.pathname + location.search);
  showShared(link);
}

function showShared(text: string): boolean {
  const read = readShare(text);
  journal.add('share-in', read.ok ? { layers: read.shared.recipe.layers.length, unknown: read.unknown } : { why: read.why });
  if (!read.ok) { notice(t(`share.${read.why}`), 'warn'); return false; }
  const { shared: { name, recipe }, unknown } = read, env = envNow();
  const same = col.list().find(c => !c.builtin && c.name === name && sameRecipe(c.recipe, recipe));
  // A link opens in Safari, whose collection is not the home-screen app's.
  const elsewhere = /iPhone|iPad/.test(navigator.userAgent) && !standalone();
  const layers = recipe.layers.filter(l => l.on && l.level > 0);
  sheet(t('share.got'), `<div class="gift">${scenePicture(recipe.scene, env.time, env.season, 'thumb')}<b>${escape(name)}</b></div>
    <p>${layers.length ? layers.map(l => `${sourceName(l.source)} ${l.level}%`).join(' · ') : t('share.silent')}</p>
    <p class="mini">${icon('clock')} ${lengthText(recipe.timer.minutes)}. ${t(same ? 'share.have' : 'share.quiet')}</p>
    ${unknown ? `<p class="mini warnline">${t('backup.unknown', { n: unknown })}</p>` : ''}
    <div class="row"><button data-close>${t('share.later')}</button><button class="mint" id="giftOk">${t(same ? 'share.open' : 'share.save')}</button></div>
    ${elsewhere ? `<p class="mini">${t('share.iphone')}</p><button class="wide" id="giftCopy">${t('share.copy')}</button>` : ''}`, s => {
    s.querySelector<HTMLButtonElement>('#giftOk')!.onclick = () => {
      closeSheet();
      let id = same?.id;
      if (!id) {
        const names = new Set(col.list().map(c => c.name));
        let as = name;
        for (let n = 1; names.has(as); n++) as = t('backup.name', { name: name.slice(0, 60) }) + (n > 1 ? ' ' + n : '');
        id = col.create(as, recipe).id;
        journal.add('share-saved', { id });
        // Saved in Safari it would be looked for in the home-screen app in vain.
        if (elsewhere) notice(t('share.addedSafari', { name: as }), '', [t('share.copy'), () => copyLink(shareLink({ name: as, recipe }, location.href))], true);
        else notice(t('share.added', { name: as }));
      }
      // What sounds now goes on; the new one waits in the collection.
      if (session.active) { render(); return; }
      switchTo(id);
      screen = 'player';
      render();
    };
    const copy = s.querySelector<HTMLButtonElement>('#giftCopy');
    if (copy) copy.onclick = () => copyLink(shareLink({ name, recipe }, location.href));
  });
  return true;
}

function addSheet(): void {
  sheet(t('share.add'), `<label class="stack">${t('share.link')}<input id="linkInput" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="20000"></label>
    <button class="wide mint" id="linkOk">${t('share.show')}</button><button class="wide" id="linkFile">${t('share.pick')}</button>`, s => {
    const input = s.querySelector<HTMLInputElement>('#linkInput')!;
    const ok = () => { if (input.value.trim()) showShared(input.value); };
    s.querySelector<HTMLButtonElement>('#linkOk')!.onclick = ok;
    input.onkeydown = e => { if (e.key === 'Enter') ok(); };
    s.querySelector<HTMLButtonElement>('#linkFile')!.onclick = () => { closeSheet(); openBackup(); };
  });
}

// ---------- the home screen of the iPhone ----------
const place = () => installPlace(navigator.userAgent, navigator.maxTouchPoints, standalone());

const installEntry = (): string => place() === 'none' ? '' :
  `<button class="entry plain install" data-act="install">${icon('download')}<span><b>${t('install.card')}</b><span class="mini">${t('install.cardNote')}</span></span>${icon('next')}</button>`;

function installSheet(): void {
  const other = place() === 'other';
  const way = shareWay(navigator.userAgent);
  journal.add('install-steps', { place: place(), way });
  type Step = [art: string, what: string, note: string, picture?: string];
  // Safari's bar in small, the button to press in a ring.
  const bar = `<span class="safaribar" aria-hidden="true"><i>${icon('back')}</i><i class="address">${way === 'menu' ? `<em>${icon('menu')}</em>` : icon('menu')}<span>${escape(location.hostname)}</span>${icon('reload')}</i><i>${way === 'dots' ? `<em>${icon('more')}</em>` : icon('stack')}</i></span>`;
  const first: Step[] = way === 'square' ? [] : [[way === 'menu' ? 'menu' : 'more', t(`install.${way}`), t('install.where'), bar]];
  const steps: Step[] = [
    ...first,
    ['share', t('install.s1'), t(way === 'square' ? 'install.only' : 'install.n1')],
    ['addbox', t('install.s2'), t('install.n2')],
    ['check', t('install.s3'), t('install.n3')],
    ['moon', t('install.s4'), t('install.n4')],
  ];
  sheet(t('install.title'), `${other ? `<p class="mini warnline">${t('install.other')}</p><button class="wide mint" id="installCopy">${t('install.copy')}</button>` : ''}
    <ol class="steps">${steps.map(([art, what, note, picture], i) => `<li>${icon(art)}<span><b>${i + 1}. ${what}</b><span class="mini">${note}</span>${picture ?? ''}</span></li>`).join('')}</ol>
    <button class="wide ${other ? '' : 'mint'}" id="installOk">${t('install.ok')}</button>`, s => {
    s.querySelector<HTMLButtonElement>('#installOk')!.onclick = closeSheet;
    const copy = s.querySelector<HTMLButtonElement>('#installCopy');
    if (copy) copy.onclick = () => void navigator.clipboard.writeText(location.origin + location.pathname + '?lang=' + lang()).then(() => { closeSheet(); notice(t('install.copied')); }, () => notice(t('notice.copyFail'), 'warn'));
  });
  // Opens of its own accord too: start at the title, without a ring on a button.
  const title = document.querySelector<HTMLElement>('.sheet h3')!;
  title.tabIndex = -1;
  title.focus();
}

// ---------- journal export ----------
const exportText = () => journal.export({ build: BUILD, device: deviceFacts(), engine: engine.info(), offline, speed, lang: lang(), storage: col?.storage });
const fileName = () => 'tapalog-relax-journal-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json';

async function shareJournal(): Promise<void> {
  const file = new File([exportText()], fileName(), { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Tapalog Relax journal' });
    else await navigator.share({ title: 'Tapalog Relax journal', text: journal.text() });
  } catch (e) { if ((e as Error).name !== 'AbortError') notice(t('notice.shareFail', { e: (e as Error).message }), 'warn'); }
}

const downloadJournal = (): void => download(new File([exportText()], fileName(), { type: 'application/json' }));

function download(file: File): void {
  const a = h('a', { href: URL.createObjectURL(file), download: file.name }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function sendJournal(): Promise<void> {
  try {
    const r = await fetch('./api/journal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: exportText() });
    if (r.ok) notice(t('notice.journalSent', { file: await r.text() }));
    else notice(t('notice.journalFail'), 'warn');
  } catch { notice(t('notice.journalFail'), 'warn'); }
}

// The local test server (scripts/serve-iphone.mjs) accepts journal uploads.
// Asked only with the tools for checks in view: nobody else has such a server.
function checkPc(): void {
  if (screen !== 'about' || !service.open) return;
  if (!navigator.onLine) { if (pcAvailable) { pcAvailable = false; if (screen === 'about') render(); } return; }
  fetch('./api/ping', { cache: 'no-store' }).then(r => r.ok && r.headers.get('x-tapalog') === 'p1').then(ok => {
    if (pcAvailable !== !!ok) { pcAvailable = !!ok; if (screen === 'about') render(); }
  }).catch(() => { if (pcAvailable) { pcAvailable = false; if (screen === 'about') render(); } });
}

void boot().then(() => col.onChange(() => { if (!dragging) render(); })).catch(error => {
  journal.add('boot-error', { message: String(error) });
  root.textContent = 'Tapalog Relax: ' + String(error);
});
