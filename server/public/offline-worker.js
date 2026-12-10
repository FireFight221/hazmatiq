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
// Weak scene connectivity should not leave a responder waiting on a blank
// screen: after this long the cached shell is used instead.
const NETWORK_TIMEOUT_MS = 4000;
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
function networkWithTimeout(request) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout')), NETWORK_TIMEOUT_MS);
    Promise.resolve().then(() => fetch(request)).then((response) => {
      clearTimeout(timer);
      if (response && response.ok) resolve(response); else reject(new Error('Network response not usable'));
    }, (error) => { clearTimeout(timer); reject(error); });
  });
}
async function repairInvalidCoreEntries(cache) {
  await Promise.all(CORE.filter((url) => url !== '/').map(async (url) => {
    const request = new Request(new URL(url, self.location.origin), { cache: 'no-store' });
    const cached = await cache.match(request);
    if (validShellResponse(cached, url)) return;
    try {
      const response = await networkWithTimeout(request);
      if (validShellResponse(response, url)) await cache.put(request, response.clone());
    } catch {
      // Keep the invalid entry out of the usable shell; the active fetch path
      // will still fail closed if this asset is needed while offline.
      if (cached && !validShellResponse(cached, url)) await cache.delete(request);
    }
  }));
}
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache API responses, credentials, incidents, private imports, live feeds,
  // map tiles or third-party resources. Saved incidents use the existing local store.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const navigation = event.request.mode === 'navigate' && ['/', '/index.html', '/hazard-id', '/chemical-id'].includes(url.pathname);
  const asset = CORE.includes(`${url.pathname}${url.search}`);
  if (!navigation && !asset) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    // Network-first: when the server is reachable every load gets the current
    // deployed build, so a field device can never stay on a stale release. The
    // cached shell is the offline / weak-signal fallback only.
    const key = navigation ? '/' : event.request;
    const cached = await cache.match(key);
    try {
      const response = await networkWithTimeout(new Request(event.request, { cache: 'no-store' }));
      if (!validShellResponse(response, navigation ? '/' : url.href)) throw new Error(`Invalid offline asset: ${url.pathname}`);
      if (cached && !validShellResponse(cached, navigation ? '/' : url.href)) await cache.delete(key);
      await cache.put(key, response.clone());
      if (navigation) event.waitUntil(repairInvalidCoreEntries(cache).catch(() => undefined));
      return response;
    } catch {
      if (validShellResponse(cached, navigation ? '/' : url.href)) return cached;
      throw new Error(`Invalid offline asset: ${url.pathname}`);
    }
  }));
});
