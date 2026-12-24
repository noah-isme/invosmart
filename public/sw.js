// Minimal service worker for PWA installability.
// Never cache authenticated API responses or navigation responses that can contain
// user-specific data. The app shell is cached opportunistically and stale versions
// are removed during activation.
const CACHE_NAME = 'invosmart-v3';
// Keep the install cache public and deterministic. Authenticated routes such as
// /app/dashboard may return a redirect/login page and must never be precached.
const STATIC_ASSETS = ['/', '/manifest.json', '/icon.svg', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        // One unavailable asset must not make the whole service worker fail to
        // install (for example during an offline first launch). Best-effort
        // caching still allows every available shell asset to be used.
        await Promise.all(STATIC_ASSETS.map(async asset => {
          try {
            await cache.add(asset);
          } catch {
            // The network request can be retried on the next visit.
          }
        }));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  const isApi = requestUrl.pathname.startsWith('/api/');
  const isNavigation = event.request.mode === 'navigate';
  const isSameOrigin = requestUrl.origin === self.location.origin;
  const isRead = event.request.method === 'GET';

  // Authenticated, mutating, navigation, and cross-origin requests must always
  // go to the network. CacheStorage only supports GET requests.
  if (!isRead || isApi || !isSameOrigin || isNavigation) {
    event.respondWith(fetch(event.request));
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
