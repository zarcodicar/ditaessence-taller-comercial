const CACHE = 'dtc-stage-shell-v4';
const SHELL = ['/', '/manifest.webmanifest', '/ditapos-logo-oficial.png?v=2'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('dtc-stage-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('RSC')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/').then(shell => shell || Response.error())));
    return;
  }
  const staticFile = url.pathname.startsWith('/_next/static/') ||
    ['/manifest.webmanifest','/ditapos-logo-oficial.png'].includes(url.pathname);
  if (!staticFile) return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok) void caches.open(CACHE).then(cache => cache.put(request, response.clone()));
    return response;
  }).catch(() => caches.match(request).then(asset => asset || Response.error())));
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
