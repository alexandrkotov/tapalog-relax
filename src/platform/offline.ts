// Service worker registration and an honest offline check (R27): "ready"
// only when every file of this build is present in the cache.

import type { Journal } from './journal.ts';

export type OfflineState = 'unsupported' | 'dev' | 'checking' | 'ready' | 'incomplete' | 'error';

export interface BuildManifest {
  build: string;
  cache: string;
  /** Total size of the offline set (P2). */
  bytes?: number;
  files: string[];
}

export interface OfflineHooks {
  onState(state: OfflineState, detail?: string, manifest?: BuildManifest): void;
  onUpdateReady(apply: () => void): void;
}

export async function checkCache(manifest: BuildManifest): Promise<string[]> {
  const cache = await caches.open(manifest.cache);
  const missing: string[] = [];
  for (const file of manifest.files) {
    if (!(await cache.match(new URL(file, location.href).href))) missing.push(file);
  }
  return missing;
}

const isPage = (file: string): boolean => file === './' || file === 'index.html';
/** Every script and style the page names is a file of this build. */
export function pageFits(html: string, files: readonly string[]): boolean {
  const refs = html.match(/assets\/[^"']+/g);
  return !!refs && refs.every(f => files.includes(f));
}

export interface OfflineControl {
  /** Check the cache again (after the browser may have cleared it). */
  verify(): Promise<void>;
  /** Download the missing files of this build into its cache (T10). */
  restore(): Promise<void>;
  /** Back in the app: a home-screen app may stay in memory for weeks without a start. */
  refresh(): void;
}

/** Asking for a new build again, not sooner than this. */
const ASK_AGAIN_MS = 60_000;

const NONE: OfflineControl = { verify: async () => {}, restore: async () => {}, refresh: () => {} };

export function setupOffline(journal: Journal, hooks: OfflineHooks, canReload: () => boolean): OfflineControl {
  if (import.meta.env.DEV) { hooks.onState('dev'); return NONE; }
  if (!('serviceWorker' in navigator) || !isSecureContext) {
    journal.add('sw-unavailable', { secure: isSecureContext });
    hooks.onState('unsupported');
    return NONE;
  }
  hooks.onState('checking');
  let manifest: BuildManifest | null = null;
  const verify = async () => {
    try {
      // The cached copy answers offline; the network one is fresher online.
      manifest = await (await fetch('./build.json', { cache: 'no-cache' })).json() as BuildManifest;
      const missing = await checkCache(manifest);
      journal.add('offline-check', { build: manifest.build, missing: missing.length });
      hooks.onState(missing.length ? 'incomplete' : 'ready', missing.slice(0, 3).join(', '), manifest);
    } catch (error) {
      hooks.onState('error', String(error));
    }
  };
  const restore = async () => {
    if (!manifest) await verify();
    if (!manifest) return;
    const cache = await caches.open(manifest.cache);
    const missing = await checkCache(manifest);
    journal.add('offline-restore', { missing: missing.length });
    for (const file of missing) {
      const url = new URL(file, location.href).href;
      try {
        const r = await fetch(url, { cache: 'reload' });
        // The site may already have a newer build: its page does not fit these files.
        if (r.ok && (!isPage(file) || pageFits(await r.clone().text(), manifest.files))) await cache.put(url, r);
      } catch (error) {
        journal.add('offline-restore-failed', { file, message: String(error) });
      }
    }
    await verify();
    // Files of this build are gone from the site: a newer one is there.
    if ((await checkCache(manifest)).length) ask();
  };
  let ask = () => {};
  let refresh = () => {};
  // register() also asks the network for a newer sw.js. Without network iOS
  // answers that with a system alert ("Turn Off Airplane Mode…", P2 iPhone
  // run 11), so offline the existing registration is used and the update
  // check waits for the network to return.
  const offlineStart = !navigator.onLine && !!navigator.serviceWorker.controller;
  const registration = offlineStart
    ? navigator.serviceWorker.getRegistration().then(r => r ?? navigator.serviceWorker.register('./sw.js'))
    : navigator.serviceWorker.register('./sw.js');
  registration.then(reg => {
    journal.add('sw-registered', { scope: reg.scope, active: !!reg.active, waiting: !!reg.waiting, offline: offlineStart });
    if (offlineStart) addEventListener('online', () => { reg.update().catch(() => {}); }, { once: true });
    const offer = (worker: ServiceWorker | null) => {
      if (!worker) return;
      hooks.onUpdateReady(() => {
        if (!canReload()) return;
        journal.add('update-apply');
        worker.postMessage({ type: 'skip-waiting' });
      });
    };
    // A new engine never replaces the old one during a session: the waiting
    // worker is only activated by an explicit tap while nothing plays.
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    const watch = (w: ServiceWorker | null) => {
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            journal.add('update-ready');
            offer(w);
          } else void verify();
        }
      });
    };
    // Opening the page may have found the new build before this line: its
    // 'updatefound' is over by now, and it would never be offered.
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    ask = () => { reg.update().catch(() => {}); };
    let asked = Date.now();
    refresh = () => {
      // Never next to a playing session, and not without a network (see above).
      if (!canReload() || !navigator.onLine) return;
      if (reg.waiting && navigator.serviceWorker.controller) { offer(reg.waiting); return; }
      if (Date.now() - asked < ASK_AGAIN_MS) return;
      asked = Date.now();
      ask();
    };
    return navigator.serviceWorker.ready.then(verify);
  }).catch(error => {
    journal.add('sw-error', { message: String(error) });
    hooks.onState('error', String(error));
  });
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First install claims the page: nothing to reload.
    if (!hadController || reloading || !canReload()) return;
    reloading = true;
    location.reload();
  });
  return { verify, restore, refresh: () => refresh() };
}
