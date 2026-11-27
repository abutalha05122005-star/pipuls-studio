/* ============================================================================
   PiPulse Mobile (v1.3.0) — Progressive Web App Service Worker
   Network-first strategy with offline shell fallback for instant mobile loads
   ============================================================================ */

const CACHE_NAME = 'pipulse-mobile-v1.3.0';
const SHELL_ASSETS = [
  '/mobile',
  '/mobile.css',
  '/mobile.js',
  '/manifest.json',
  '/assets/pipulse.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_ASSETS).catch(() => {
        // Ignore individual asset pre-cache misses during dev startup
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Always bypass cache for live API & WebSocket traffic
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) {
    return;
  }

  // Network-first with cache update & fallback for app shell assets
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, cloned));
        }
        return response;
      })
      .catch(() => {
        return caches.match(request).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('/mobile');
          }
          return new Response('Offline — reconnect to PiPulse Gateway', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        });
      })
  );
});
