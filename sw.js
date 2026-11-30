const CACHE = 'farma-friendly-v12';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './languages.js',
  './mandi-fallback.js',
  './manifest.webmanifest',
  './firebase-config.js',
  './icon.svg',
];
const STATIC_PATHS = new Set([
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/languages.js',
  '/mandi-fallback.js',
  '/manifest.webmanifest',
  '/firebase-config.js',
  '/icon.svg',
]);

self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  )
);

self.addEventListener('activate', (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
);

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !STATIC_PATHS.has(url.pathname)) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
