// Service Worker: App-Dateien offline verfügbar, Updates „Netzwerk zuerst“.
// Daten (Supabase) werden nie zwischengespeichert. Laufende Lerneinheiten liegen in IndexedDB und
// überstehen daher jedes Update. Bei Änderungen VERSION erhöhen (räumt alte Caches auf) – und APP_VERSION in js/app.js mitziehen.
const VERSION = 'blitzchecker-1.9.19';
const ASSETS = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './js/app.js', './js/api.js', './js/push.js', './js/plus.js', './js/tour.js', './js/buddy.js', './js/brand.js', './js/config.js', './js/store.js', './js/session.js', './js/photos.js', './js/ui.js',
  './js/lib/dates.js', './js/lib/points.js', './js/lib/timer.js', './js/lib/plan.js', './js/lib/plus-check.js',
  './js/views/common.js', './js/views/child.js', './js/views/parent.js', './js/views/proofs.js',
  './js/vendor/supabase.js',
  './fonts/fredoka.woff2', ...['home', 'calendar', 'trophy', 'gift', 'pouch', 'stopwatch', 'flame', 'bell', 'camera', 'books', 'check', 'ledger', 'chart', 'gear', 'send', 'hourglass', 'party'].map((n) => `./icons/ui/ico-${n}.webp`),
  ...['play', 'pause', 'stop', 'picture', 'target', 'bubble', 'pencil', 'lock', 'money', 'joker', 'rocket', 'note', 'pin', 'cross', 'compass', 'speak', 'logout', 'kids', 'family', 'search', 'bolt', 'bulb', 'antenna', 'cup', 'trash', 'medal', 'scroll', 'egg', 'install', 'thumb', 'warn', 'plus', 'download', 'file', 'rotate', 'info'].map((n) => `./icons/ui/ico-${n}.svg`), './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Supabase & Fotos nie cachen
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok && !url.search) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});

// --- Push-Benachrichtigungen ------------------------------------------------
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Blitzchecker', {
    body: m.body || '', tag: m.tag || undefined, renotify: !!m.tag,
    icon: './icons/icon-192.png', badge: './icons/icon-192.png', lang: 'de', data: { url: m.url || '#/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = String(e.notification.data?.url || '#/');
  const target = new URL(self.registration.scope).href.split('#')[0] + (hash.startsWith('#') ? hash : '#/');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) {
        await c.focus();
        c.postMessage({ type: 'navigate', hash });
        return;
      }
    }
    return self.clients.openWindow(target);
  }));
});

// Browser hat das Abo erneuert (selten): neue Anmeldung beim nächsten App-Start über syncPush().
self.addEventListener('pushsubscriptionchange', () => {});
