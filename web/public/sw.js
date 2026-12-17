/* Alpha Income Management Service Worker
 *
 * Security & freshness guarantees:
 * - Never intercepts or caches /api/* requests, non-GET requests, or cross-origin requests.
 * - Navigation requests (HTML routes) always use network-first so deployments and auth checks
 *   stay fresh, falling back to a clean offline page only when the server is unreachable.
 * - Immutable Vite-hashed /assets/* use cache-first; fonts/images/icons use stale-while-revalidate.
 */

const CACHE_PREFIX = 'alpha-pwa-static-';
const STATIC_CACHE = `${CACHE_PREFIX}v1`;
const PRECACHE_URLS = [
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Alpha Income Management — Offline</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #edf0f7;
        color: #1f273d;
        padding: 24px;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #0f172a; color: #f0f4fc; }
        .card { background: #1e2842; border-color: rgba(180, 204, 255, 0.16); }
        p { color: #a9b5cc; }
      }
      .card {
        max-width: 420px;
        width: 100%;
        background: #ffffff;
        border: 1px solid rgba(150, 165, 195, 0.35);
        border-radius: 16px;
        padding: 28px;
        text-align: center;
        box-shadow: 0 16px 40px rgba(15, 35, 80, 0.12);
      }
      h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; }
      p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #5b6278; }
      button {
        appearance: none;
        border: none;
        border-radius: 8px;
        background: #0f60ff;
        color: #ffffff;
        font-size: 14px;
        font-weight: 600;
        padding: 10px 20px;
        cursor: pointer;
      }
      button:hover { background: #0a52df; }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Connection Unavailable</h1>
      <p>Alpha Income Management needs a network connection to reach the server. Check your connection and try again.</p>
      <button type="button" onclick="window.location.reload()">Try Again</button>
    </main>
  </body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== STATIC_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept or cache API calls, SW script, or manifest
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    return;
  }

  // Navigation requests: network-first, offline fallback page if unreachable
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          })
      )
    );
    return;
  }

  // Immutable Vite-hashed bundles: cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  // Fonts, images, and icons: stale-while-revalidate
  if (
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/images/') ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok && response.type === 'basic') {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
  }
});
