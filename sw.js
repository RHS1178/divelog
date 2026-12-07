// Offline support: the app's own files are cached; Google APIs and map tiles always go to the network.
const VERSION = 'divelog-v14';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/util.js', 'js/idb.js', 'js/store.js', 'js/images.js', 'js/drive.js', 'js/config.js',
  'js/router.js', 'js/forms.js', 'js/schemas.js', 'js/views.js', 'js/profile.js', 'js/certs.js',
  'js/settings.js', 'js/importer.js', 'js/fit.js', 'js/photos.js', 'js/gas.js', 'js/print.js', 'js/geo.js', 'js/stamps.js', 'js/maplayers.js', 'js/exposure.js', 'js/species.js', 'js/lifeweb.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first so updates arrive; fall back to the cache when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
    const copy = res.clone();
    if (res.ok) caches.open(VERSION).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
