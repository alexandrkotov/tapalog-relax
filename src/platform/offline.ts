// Service worker registration and an honest offline check (R27): "ready"
// only when every file of this build is present in the cache.

import type { Journal } from './journal.ts';

export type OfflineState = 'unsupported' | 'dev' | 'checking' | 'ready' | 'incomplete' | 'error';

export interface BuildManifest {
  build: string;
  cache: string;
  files: string[];
}

export interface OfflineHooks {
  onState(state: OfflineState, detail?: string): void;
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

export function setupOffline(journal: Journal, hooks: OfflineHooks, canReload: () => boolean): void {
  if (import.meta.env.DEV) { hooks.onState('dev'); return; }
  if (!('serviceWorker' in navigator) || !isSecureContext) {
    journal.add('sw-unavailable', { secure: isSecureContext });
    hooks.onState('unsupported');
    return;
  }
  hooks.onState('checking');
  const verify = async () => {
    try {
      const manifest = await (await fetch('./build.json', { cache: 'no-cache' })).json() as BuildManifest;
      const missing = await checkCache(manifest);
      journal.add('offline-check', { build: manifest.build, missing: missing.length });
      hooks.onState(missing.length ? 'incomplete' : 'ready', missing.slice(0, 3).join(', '));
    } catch (error) {
      hooks.onState('error', String(error));
    }
  };
  navigator.serviceWorker.register('./sw.js').then(reg => {
    journal.add('sw-registered', { scope: reg.scope, active: !!reg.active, waiting: !!reg.waiting });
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
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            journal.add('update-ready');
            offer(w);
          } else void verify();
        }
      });
    });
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
}
