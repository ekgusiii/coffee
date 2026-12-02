/* Coffee Ritual service worker: offline app shell + runtime cache for sounds.
 * Bump VERSION when shipping changes to the shell. */
const VERSION = 'coffee-ritual-v3';
const SHELL = [
  './',
  'index.html',
  'style.css',
  'shaders.js',
  'app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // Videos use range requests; let the network/browser handle them directly.
  if (req.headers.has('range') || url.pathname.endsWith('.mp4')) return;

  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const net = (req.mode === 'navigate' ? fetch(req) : fetch(req, { cache: 'no-cache' })).then((res) => {
        // missing files (404) are never cached, so assets added later are picked up
        if (res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      });
      // app code: network first, so every deploy shows up on the next open
      if (!url.pathname.includes('/assets/')) return net.catch(() => hit || Response.error());
      // assets: cache first, refreshed in the background
      net.catch(() => {});
      return hit || net.catch(() => Response.error());
    })
  );
});
