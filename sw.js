// Offline support. Raise VERSION whenever an app file changes, so phones fetch the new copy.
// prices.json is always checked online first, so price updates need no version change.
const PREFIX = 'grocery-list-';
const VERSION = PREFIX + 'v1';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'prices.json',
  'js/app.js', 'js/logic.js', 'js/store.js', 'js/import.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // Other sites on the same github.io address share this storage, so only remove our own caches.
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function freshPrices(request) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(request, { cache: 'no-cache' });
    if (res.ok) await cache.put('prices.json', res.clone());
    return res.ok ? res : (await cache.match('prices.json')) || res;
  } catch {
    return (await cache.match('prices.json')) || Response.error();
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/prices.json')) e.respondWith(freshPrices(e.request));
  else {
    e.respondWith(caches.open(VERSION)
      .then((c) => c.match(e.request, { ignoreSearch: true }))
      .then((hit) => hit || fetch(e.request)));
  }
});
