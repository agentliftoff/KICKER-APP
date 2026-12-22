// Service Worker: App offline verfügbar machen (Cache-first für App-Dateien).
const CACHE = 'kicker-stats-v8';
const FILES = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/config.js', 'js/db.js', 'js/engine.js', 'js/geometry.js', 'js/sim.js', 'js/stats.js', 'js/tracker.js', 'js/dashboard.js', 'js/sync.js', 'js/share.js', 'js/sounds.js', 'js/sound-library.js', 'js/series.js', 'js/autocalib.js',
  'js/players.js', 'js/ranking.js', 'js/home.js', 'js/effects.js',
  'fonts/chakra-petch-latin-600-normal.woff2', 'fonts/chakra-petch-latin-700-normal.woff2', 'fonts/chakra-petch-latin-700-italic.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));  self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // Nur eigene App-Dateien cachen. Datenbank-Anfragen (Firebase) und Live-Verbindung gehen direkt ins Netz.
  if (new URL(e.request.url).origin !== self.location.origin) return;
  // Netzwerk zuerst (damit Updates sofort ankommen), Cache als Offline-Fallback
  // cache: 'no-cache' umgeht den Browser-Zwischenspeicher (GitHub Pages: 10 min), damit Updates wirklich sofort ankommen
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
