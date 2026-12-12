// Caches the app shell only. API responses and Firebase CDN calls are never cached here.
const CACHE = 'ns-shell-v5';
const SHELL = ['/', '/app.js', '/brain3d.js', '/charts.js', '/firebase.js', '/analysis.js', '/ml.js', '/devices.js', '/style.css', '/manifest.webmanifest', '/icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !SHELL.includes(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request)),
  );
});
