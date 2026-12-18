/* OMR Checker Pro — service worker.
   Scope: only the app shell (index.html / manifest.json / the site root).
   It never touches Firebase/Firestore requests (license checks and developer
   password recovery must always go straight to the live network, online or
   not: offline there is handled entirely by the app's own 48-hour grace
   logic, not by this cache), and it never intercepts anything cross-origin
   or non-GET. */
const CACHE_NAME = 'omr-checker-v1'; // bump this only when this file's own logic changes
const PRECACHE = ['./', './index.html', './manifest.json'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .catch((err) => console.warn('[SW] precache failed (app still works online):', err))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never touch POST/PATCH — Firestore writes must pass straight through

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firestore and any other cross-origin request: untouched, straight to network

  const isAppShell = req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === new URL('./', self.location).pathname;

  if (isAppShell) {
    event.respondWith(networkFirst(req));
    return;
  }

  // Same-origin, non-shell requests (e.g. manifest.json): serve from cache first, refill in the background
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) caches.open(CACHE_NAME).then((c) => c.put(req, res.clone()));
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});

// Network-first: always try to get the latest deploy first; fall back to the
// cached copy only when the network request fails (offline).
async function networkFirst(req) {
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(req, fresh.clone());
    }
    return fresh;
  } catch (err) {
    const cached = (await caches.match(req)) || (await caches.match('./index.html'));
    if (cached) return cached;
    throw err;
  }
}
