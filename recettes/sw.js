// Keeps the whole book on the phone. Network first, so new recipes show up right away.
const CACHE = 'recettes-v1';
const POLICES = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(['./', 'index.html', 'recettes.json', 'manifest.json', 'icon-192.png']);
  const recettes = await (await c.match('recettes.json')).json();
  await c.addAll(recettes.map(r => r.photo).filter(Boolean));
  await self.skipWaiting();
})()));
// Only this book's old caches: other apps can share the same address.
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('recettes-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const o = new URL(e.request.url).origin;
  if (e.request.method !== 'GET' || (o !== location.origin && !POLICES.includes(o))) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') e.waitUntil(c.put(e.request, r.clone()));
      return r;
    } catch (err) {
      const r = await c.match(e.request);
      if (r) return r;
      throw err;
    }
  })());
});
