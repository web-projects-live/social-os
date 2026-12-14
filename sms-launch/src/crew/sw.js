// everydrop crew app service worker: offline shell, cached show list, weekend alerts.
const SHELL = 'everydrop-crew-v17';
const FILES = ['./', './index.html', './crew.js?v=14', './crew.css?v=14', './crew-auth.js?v=5', './crew-join.js?v=2', './crew-prefs.js?v=2', './genre-police.html', './genre-police.js?v=2', './genre-police.css?v=2', './genre-police.json', './supabase-2.49.4.js', './manifest.webmanifest', './icon-192.png', './badge-96.png',
  ...['house', 'techno', 'bass', 'bigroom', 'trance', 'dnb', 'other'].map((g) => `./tiles/tile-${g}.webp`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('everydrop-crew-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// App shell: network first so updates land, cache when offline. The show list is cached by the page.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/crew/')) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'everydrop', {
    body: d.body || 'New Florida shows are up.',
    icon: 'icon-192.png',
    badge: 'badge-96.png',
    tag: d.tag || 'everydrop-crew',
    data: { url: d.url || '/crew/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const raw = (e.notification.data && e.notification.data.url) || '/crew/';
  const url = new URL(raw, self.location.origin);
  const target = url.origin === self.location.origin && url.pathname.startsWith('/crew/') ? url.href : self.location.origin + '/crew/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    for (const w of wins) if (w.url.startsWith(self.location.origin + '/crew/')) { w.postMessage('refresh'); return w.focus(); }
    return self.clients.openWindow(target);
  }));
});
