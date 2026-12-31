/* FedBuddy OMR - Service Worker
 * Strategy: NETWORK-FIRST for the app shell (index.html + core assets).
 *  - Online  -> always fetches the newest file from GitHub Pages and refreshes the cache.
 *  - Offline -> serves the last cached copy instantly.
 * New versions activate immediately (skipWaiting + clients.claim).
 * Bump nothing manually: every push of index.html is picked up on the next online launch.
 */
const CACHE = 'fedbuddy-omr-v9';
const NETWORK_TIMEOUT_MS = 6000; // slow/flaky connection -> fall back to cache after 6s

const CORE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting(); // do not wait for old tabs/app windows to close
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // Cache each file separately so one missing file never breaks installation
      Promise.all(CORE.map((url) =>
        fetch(new Request(url, { cache: 'reload' }))
          .then((res) => (res && res.ok ? cache.put(url, res) : null))
          .catch(() => null)
      ))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()) // take control of open pages right away
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function networkFirst(request, event, cacheKey) {
  const cache = await caches.open(CACHE);
  // cache:'no-cache' forces revalidation so GitHub Pages' 10-minute HTTP cache never serves stale files
  const fetchPromise = fetch(request, { cache: 'no-cache' });

  // Always finish saving the fresh copy, even if we already answered from cache after a timeout
  const saved = fetchPromise.then(async (res) => {
    if (res && res.ok && res.type === 'basic') await cache.put(cacheKey, res.clone());
    return res;
  });
  event.waitUntil(saved.catch(() => {}));

  try {
    return await withTimeout(fetchPromise.then((r) => {
      if (!r || !r.ok) throw new Error('bad response');
      return r.clone();
    }), NETWORK_TIMEOUT_MS);
  } catch (err) {
    const cached = (await cache.match(cacheKey)) || (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    // Nothing cached yet: wait for the real network answer (or fail normally)
    return saved;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // leave CDN / third-party requests alone

  // The website pages and sitemap are normal pages, not the app
  if (/\/(about\.html|privacy\.html|terms\.html|404\.html|sitemap\.xml)$/.test(url.pathname)) return;

  // Page navigations (opening the app) are all served from index.html
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, event, './index.html'));
    return;
  }

  // Core assets: network-first as well
  event.respondWith(networkFirst(req, event, req));
});
