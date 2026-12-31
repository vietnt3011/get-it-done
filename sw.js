/* Giữ sẵn vỏ app để mở được khi mất mạng. Dữ liệu nằm trong IndexedDB, không đi qua đây. */
const CACHE = 'get-it-done-v5';
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => /^(cong-viec|get-it-done)-/.test(k) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (!FILES.some(f => new URL(f, self.registration.scope).pathname === url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(url.pathname);
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(url.pathname, r.clone()); return r; });
    if (!hit) return net;
    net.catch(() => {});
    return Promise.race([net.then(r => r.ok ? r : hit).catch(() => hit), new Promise(ok => setTimeout(() => ok(hit), 2000))]);
  })());
});
