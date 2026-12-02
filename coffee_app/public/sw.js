const CACHE = 'coffee-shell-__COFFEE_BUILD_ID__';
const ASSETS = 'coffee-assets';
const SHELL = '/';
const OFFLINE = '/offline.html';
// The shell opens from cache and refreshes behind it; hashed /assets are cache-first. Only same-origin GETs are
// handled, so API responses (a different origin, or /api on selfhost) and auth are never cached.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(async cache => {
    await cache.add(OFFLINE);
    await cache.add(SHELL).catch(() => {});
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('coffee-shell-') && key !== CACHE) await caches.delete(key);
    // Hashed names never collide, so assets outlive builds (a page still open on the old build can finish loading);
    // start over once the cache has outgrown a few builds.
    const assets = await caches.open(ASSETS);
    if ((await assets.keys()).length > 400) await caches.delete(ASSETS);
    await self.clients.claim();
  })());
});
async function shell(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(SHELL);
  const fresh = fetch(event.request).then(response => {
    if (response.ok && !response.redirected) cache.put(SHELL, response.clone());
    return response;
  });
  if (cached) {
    event.waitUntil(fresh.catch(() => {}));
    return cached;
  }
  return fresh.catch(async () => await cache.match(OFFLINE) || new Response('Reconnect to open ezcoffee.', {status: 503}));
}
async function immutable(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}
self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') event.respondWith(shell(event));
  else if (url.pathname.startsWith('/assets/') && !url.pathname.endsWith('.map')) event.respondWith(immutable(request));
});
