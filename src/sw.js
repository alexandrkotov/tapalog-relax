// Tapalog Relax service worker. The build step fills in the cache name and the
// complete file list. It serves app and sound files only; it never takes part
// in timing or sound generation (03-Architecture §02).
const CACHE = __CACHE__;
const FILES = __FILES__;

self.addEventListener('install', event => {
  // New files are verified in a separate cache before the old one is touched.
  event.waitUntil(collect());
});

async function collect() {
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map(async file => {
    // The name of an asset carries the hash of its content: a copy from the
    // previous build, or from an interrupted update, is the same file.
    const hashed = file.startsWith('assets/');
    const have = hashed && await caches.match(file);
    // The other names repeat from build to build: never from the HTTP cache.
    const r = have || await fetch(file, { cache: hashed ? 'default' : 'reload' });
    if (!r.ok) throw new Error(file + ': ' + r.status);
    await cache.put(file, r);
  }));
  // A site may be half updated for a while: take the build only as a whole.
  const build = await (await cache.match('build.json')).json();
  const pages = await Promise.all(['./', 'index.html'].map(async f => (await cache.match(f)).text()));
  const whole = pages.every(html => { const refs = html.match(/assets\/[^"']+/g); return refs && refs.every(f => FILES.includes(f)); });
  if (build.cache !== CACHE || !whole) throw new Error('files of different builds');
}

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
