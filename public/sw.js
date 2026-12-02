// Service worker: instant repeat visits and offline use on the mountain.
//
//  - tiles/ and fonts/: cache-first (never change between deploys unless
//    re-fetched; bump TILES when public/tiles is regenerated).
//  - assets/: cache-first (file names are content-hashed by Vite).
//  - everything else (the page, data/*.json): network-first with a short
//    timeout, falling back to the cached copy when offline / no signal.
const TILES = 'tiles-v1';
const SHELL = 'shell-v1';
const KEEP = [TILES, SHELL];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then((c) => c.add('./')).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
    ]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // YouTube, Street View links, etc.
  const path = url.pathname;
  if (path.includes('/tiles/') || path.includes('/fonts/')) e.respondWith(cacheFirst(req, TILES));
  else if (path.includes('/assets/')) e.respondWith(cacheFirst(req, SHELL));
  else e.respondWith(networkFirst(req));
});
