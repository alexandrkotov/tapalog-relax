// Tapalog Relax service worker. The build step fills in the cache name and the
// complete file list. It serves app and sound files only; it never takes part
// in timing or sound generation (03-Architecture §02).
const CACHE = __CACHE__;
const FILES = __FILES__;

self.addEventListener('install', event => {
  // New files are verified in a separate cache before the old one is touched.
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('tr-app-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// Activation of a waiting update happens only on an explicit tap while idle.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  // Local test server API and the P0 reference are never cached here.
  if (path.startsWith('api/') || path.startsWith('p0/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('./', { ignoreSearch: true })) || (await cache.match('index.html')) || fetch(req);
    }
    return (await cache.match(req, { ignoreSearch: path === 'build.json' })) || fetch(req);
  })());
});
