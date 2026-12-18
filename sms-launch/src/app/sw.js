// everydrop app service worker: offline shell + morning push notifications.
const SHELL = 'everydrop-app-v14';
const FILES = ['./', './index.html', './app.js', './app.css', './manifest.webmanifest', './icon-192.png', './badge-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// App shell: network first (so updates land), cache when offline. API calls are never cached here.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/app/')) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(SHELL).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html'))));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'everydrop', {
    body: d.body || 'Your digest is ready.',
    icon: 'icon-192.png',
    badge: 'badge-96.png',
    tag: d.tag || 'everydrop',
    renotify: true,
    data: { url: d.url || '/app/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/app/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    if (url.startsWith(self.location.origin + '/app/')) for (const w of wins) if (w.url.startsWith(self.location.origin + '/app/')) { w.postMessage({ type: 'refresh', url }); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
