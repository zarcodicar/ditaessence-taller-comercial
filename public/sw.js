const CACHE = 'dtc-stage-shell-v7';
const SHELL = ['/', '/manifest.webmanifest', '/ditapos-logo-oficial.png?v=2'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    const page = await cache.match('/');
    const markup = await page.text();
    // Prepare the shell's current bundles before replacing a functioning worker.
    const assets = [...new Set(markup.match(/\/_next\/static\/[A-Za-z\d._\/-]+\.(?:css|js)/g) || [])];
    await cache.addAll(assets);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('dtc-stage-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('RSC') || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate' && url.pathname === '/') {
    const readShell = () => caches.open(CACHE).then(cache=>cache.match('/')).then(shell=>shell || Response.error());
    event.respondWith(fetch(request).then(response=>response.status>=500 ? readShell() : response).catch(readShell));
    return;
  }
  const staticFile = url.pathname.startsWith('/_next/static/') ||
    ['/manifest.webmanifest','/ditapos-logo-oficial.png'].includes(url.pathname);
  if (!staticFile) return;
  event.respondWith((async () => {
    const cache=await caches.open(CACHE);
    const cached=await cache.match(request);
    if (cached && url.pathname.startsWith('/_next/static/')) return cached;
    try {
      const response=await fetch(request);
      if (response.ok) await cache.put(request,response.clone());
      return response.status>=500 && cached ? cached : response;
    } catch { return cached || Response.error(); }
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_SHELL_ASSETS' || !Array.isArray(event.data.assets)) return;
  const assets = [...new Set(event.data.assets)].slice(0,150).filter(asset=> {
    try {
      const url = new URL(asset);
      return url.origin===self.location.origin && url.pathname.startsWith('/_next/static/') && !url.search;
    } catch { return false; }
  });
  event.waitUntil(caches.open(CACHE).then(cache=>Promise.allSettled(assets.map(asset=>cache.match(asset).then(result=>result || cache.add(asset))))));
});
