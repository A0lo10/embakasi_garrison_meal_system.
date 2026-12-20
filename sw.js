/* Embakasi Garrison School Management System — service worker
 *
 * Strategy
 *  - App shell (HTML/CSS/JS/icons): cached on install so the app opens instantly, even on weak networks.
 *  - Page navigations: NETWORK-FIRST, so staff always get the latest deployed version when online,
 *    falling back to the cached copy when offline.
 *  - Google Fonts + PapaParse CDN: stale-while-revalidate.
 *  - Google Apps Script API (script.google.com / googleusercontent.com): NEVER intercepted or cached.
 *    Every ledger read/write goes straight to the server, so no stale or duplicated financial data.
 *
 * To force every device to pick up a new release, bump VERSION below.
 */
const VERSION = 'v1.0.0';
const SHELL_CACHE = 'egcs-shell-' + VERSION;
const RUNTIME_CACHE = 'egcs-runtime-' + VERSION;

const CORE = [
  './',
  './index.html',
  './offline.html',
  './manifest.webmanifest',
  './pwa.css',
  './pwa.js',
  './icons/icon-192.png'
];
/* Nice-to-have: cached if present, never blocks installation if missing (e.g. logo.jpeg on your host). */
const OPTIONAL = [
  './logo.jpeg',
  './icons/favicon-32.png',
  './embakasi_garrison_favicon_512.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(CORE.map(u => new Request(u, { cache: 'reload' })));
    await Promise.allSettled(OPTIONAL.map(u => cache.add(new Request(u, { cache: 'reload' }))));
    /* No skipWaiting() here: the page offers an "Update" button so nobody is refreshed mid-entry. */
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, RUNTIME_CACHE];
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith('egcs-') && !keep.includes(n)).map(n => caches.delete(n)));
    if (self.registration.navigationPreload) { try { await self.registration.navigationPreload.enable(); } catch (e) {} }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

const RUNTIME_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;                       // never touch POSTs (all API writes are POST)
  const url = new URL(req.url);

  /* Anything Google Apps Script related: hands off. */
  if (url.hostname === 'script.google.com' || url.hostname.endsWith('googleusercontent.com')) return;

  /* 1) Page navigations: network-first, cached app shell as fallback */
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const preload = await event.preloadResponse;
        const res = preload || await fetch(req);
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        }
        return res;
      } catch (err) {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || (await cache.match('./')) || (await cache.match('./offline.html'));
      }
    })());
    return;
  }

  /* 2) Same-origin static files: stale-while-revalidate */
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(req, SHELL_CACHE));
    return;
  }

  /* 3) Fonts / CDN libraries */
  if (RUNTIME_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE));
  }
  /* everything else: default browser behaviour */
});

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req).then(res => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  return cached || (await network) || Response.error();
}
