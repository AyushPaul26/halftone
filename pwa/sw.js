// Halftone service worker. The `halftone-sw` plugin in vite.config.ts fills in the version and
// the precache list from the hashed build output. Not used by `npm run dev`.
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;
const CACHE = 'halftone-' + VERSION;
// Large files only some features use (AI runtime and model) are fetched on first use, not at install.
const ON_DEMAND = __ON_DEMAND__;
const OD_CACHE = 'halftone-ondemand-' + __ON_DEMAND_VERSION__;
const scope = self.registration.scope;
const onDemand = new Set(ON_DEMAND.map(u => new URL(u, scope).href));
const INDEX = new URL('./', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' skips the HTTP cache so a stale index.html can't sneak in.
    await cache.addAll(PRECACHE.map(u => new Request(new URL(u, scope), { cache: 'reload' })));
    // The first install has no older version to protect, so take over at once.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('halftone-') && key !== CACHE && key !== OD_CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;

  // Page loads (any path in scope, including file-handler launches) get the cached app shell.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(INDEX, { ignoreVary: true })) || fetch(req);
    })());
    return;
  }

  // Everything else: cache first, then network (and keep a copy for next time offline).
  event.respondWith((async () => {
    const cache = await caches.open(onDemand.has(url.origin + url.pathname) ? OD_CACHE : CACHE);
    // ignoreVary: some servers send "Vary: Origin", and module scripts carry an Origin header the precache request didn't.
    const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  })());
});
