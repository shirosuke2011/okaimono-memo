// 電波がないお店の中でも開けるように、画面のファイルを保存しておく
const CACHE = 'okaimono-v49.1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'store.js', 'ai.js', 'calendar.js', 'flowers.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('okaimono-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // 新旧のファイルが混ざると記録を壊しかねないので、必ず同じ版の一式から出す。更新時はCACHEの番号を上げる
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
