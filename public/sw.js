/* Diana LDL offline support. Network first: online, every request goes to the server so clinical rules are never
   served stale; the cache is only a fallback when offline. Only same-origin static GET requests are stored (HTML,
   JS, CSS, fonts, icons). The app sends no clinical data anywhere, so none can be cached. */
const CACHE = 'diana-ldl-static-v1';
const MAX_ENTRIES = 40;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map(key => cache.delete(key)));
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
        await trim(cache);
      }
      return response;
    } catch (error) {
      const cached = await cache.match(request) ?? (request.mode === 'navigate' ? await cache.match(new URL('./', self.registration.scope).href) : undefined);
      if (cached) return cached;
      throw error;
    }
  })());
});
