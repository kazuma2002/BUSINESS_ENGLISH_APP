/* Service Worker：アプリ本体を事前キャッシュし、教材データは通信優先で取得する。
   アプリのファイルを更新したら VERSION を上げる（app.js の APP_VERSION と揃える）。
   教材データ（data/）は毎晩増えるため、VERSION を上げなくても反映される。 */
const VERSION = '1.0.0';
const SHELL = 'beapp-shell-' + VERSION;
const DATA = 'beapp-data';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/badge-96.png'
];
const DATA_ASSETS = ['./data/index.json', './data/expressions.json'];

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(SHELL).then(c => c.addAll(SHELL_ASSETS)),
    caches.open(DATA).then(c => c.addAll(DATA_ASSETS)).catch(() => {})
  ]));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('beapp-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    // 教材：まず通信し、だめならキャッシュ
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(DATA).then(c => c.put(url.pathname, copy)); }
        return res;
      }).catch(() => caches.match(url.pathname, { cacheName: DATA }).then(hit => hit || Response.error()))
    );
    return;
  }
  // アプリ本体：キャッシュ優先
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
  );
});

/* ---------- 通知 ---------- */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  const title = d.title || 'Daily Business English';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '今日の教材が届いた',
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    tag: d.tag || 'daily',
    renotify: true,
    data: { url: d.url || './#today' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || './#today', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (c.url.startsWith(self.registration.scope)) { c.navigate(target).catch(() => {}); return c.focus(); }
      }
      return self.clients.openWindow(target);
    })
  );
});
