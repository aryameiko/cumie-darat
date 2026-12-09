/* Cumie Darat service worker: network first, cached app shell as offline fallback. Map tiles, search and routes always come from the network. */
var CACHE_VERSION = 'cd-v0.4.1';
var SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/core/geo.js', 'js/core/live.js', 'js/core/drive.js', 'vendor/nostr-crypto.js',
  'vendor/maplibre/maplibre-gl-csp.js', 'vendor/maplibre/maplibre-gl-csp-worker.js', 'vendor/maplibre/maplibre-gl.css', 'manifest.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE_VERSION).then(function (c) { return Promise.all(SHELL.map(function (u) { return c.add(new Request(u, { cache: 'reload' })); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE_VERSION; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(function () { return caches.match('index.html'); }));
    return;
  }
  // Network first, so a new release never mixes with old cached files; the cache is only the offline fallback.
  e.respondWith(fetch(e.request).then(function (r) {
    if (r && r.ok && r.type === 'basic') { var copy = r.clone(); caches.open(CACHE_VERSION).then(function (c) { c.put(e.request, copy); }); }
    return r;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: true }); }));
});
