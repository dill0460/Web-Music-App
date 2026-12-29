/* Tiny service worker: lets the app open instantly / when the signal is poor.
   It always tries the network first, so updates you upload show up on the next open. */
const V = 'wavelength-v180';
const SHELL = ['./', 'index.html', 'style.css', 'radio-core.js', 'playlist-io.js', 'sync-config.js', 'sync.js', 'partner.js', 'vimeo.js', 'timeline.js', 'fests.js', 'app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;   // never touch music/YouTube traffic
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(function (res) {
    const copy = res.clone(); caches.open(V).then(function (c) { c.put(req, copy); }); return res;
  }).catch(function () { return caches.match(req, { ignoreSearch: true }).then(function (m) { return m || caches.match('index.html'); }); }));
});
