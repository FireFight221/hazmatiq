/* Generated substitutions are supplied by the Hono /service-worker.js route. */
const CACHE = __EMERGENZ_CACHE__;
const CORE = __EMERGENZ_CORE__;
function validShellResponse(response, url) {
  if (!response?.ok || response.redirected) return false;
  const pathname = new URL(url, self.location.origin).pathname;
  const type = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (pathname.endsWith('.svg')) return type === 'image/svg+xml';
  if (/\.(png|jpe?g|webp|gif|ico)$/.test(pathname)) return type.startsWith('image/');
  if (pathname.endsWith('.css')) return type === 'text/css';
  if (pathname.endsWith('.js')) return /^(text|application)\/javascript$/.test(type);
  if (pathname.endsWith('.webmanifest')) return /^(application\/manifest\+json|application\/json)$/.test(type);
  return type === 'text/html';
}
self.addEventListener('install', (event) => {
  // A tunnel sign-in page can return HTTP 200 for an image URL. Validate every
  // response before writing any of the new shell, preserving the working cache.
  event.waitUntil((async () => {
    const entries = await Promise.all(CORE.map(async (url) => {
      const request = new Request(new URL(url, self.location.origin), { cache: 'reload' });
      const response = await fetch(request);
      if (!validShellResponse(response, url)) throw new Error(`Invalid offline asset: ${url}`);
      return [request, response];
    }));
    const cache = await caches.open(CACHE);
    await Promise.all(entries.map(([request, response]) => cache.put(request, response)));
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('emergenz-shell-') && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (event) => {
  if (event.data?.type === 'ACTIVATE_UPDATE') void self.skipWaiting();
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache API responses, credentials, incidents, private imports, live feeds,
  // map tiles or third-party resources. Saved incidents use the existing local store.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const navigation = event.request.mode === 'navigate' && ['/', '/index.html', '/hazard-id', '/chemical-id'].includes(url.pathname);
  const asset = CORE.includes(`${url.pathname}${url.search}`);
  if (!navigation && !asset) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const key = navigation ? '/' : event.request;
    const cached = await cache.match(key);
    if (validShellResponse(cached, navigation ? '/' : url.href)) return cached;
    if (cached) await cache.delete(key);
    const response = await fetch(new Request(event.request, { cache: 'reload' }));
    if (!validShellResponse(response, navigation ? '/' : url.href)) throw new Error(`Invalid offline asset: ${url.pathname}`);
    await cache.put(key, response.clone());
    return response;
  }));
});
