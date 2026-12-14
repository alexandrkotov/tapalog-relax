const cacheName = 'tapalog-relax-p0-v5';
const assets = ['./index.html', './mix.mjs', './app.webmanifest', './moon.svg', './greenfield.wav'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  const key = req.url === self.registration.scope ? './index.html' : req.url;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(key)) || fetch(req)));
});
