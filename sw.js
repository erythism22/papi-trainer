/* Papi Trainer service worker: precache app shell, cache-first, offline fallback to index.html */
const VERSION = 'papi-shell-v1';
const USER_CACHE = 'papi-user';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== USER_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) {
      // stale-while-revalidate: serve instantly (offline-safe), refresh the shell copy in the background for next launch
      if (!url.pathname.endsWith('.ics')) e.waitUntil(fetch(req).then(r => (r.ok && r.type === 'basic') ? caches.open(VERSION).then(c => c.put(req, r)) : null).catch(() => {}));
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') { const c = await caches.open(VERSION); c.put(req, res.clone()); }
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return (await caches.match('index.html')) || Response.error();
      return Response.error();
    }
  })());
});
