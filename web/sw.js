// Caches the app shell only. API responses and Firebase CDN calls are never cached here.
const CACHE = 'ns-shell-v12';
const SHELL = ['/', '/app.js', '/brain3d.js', '/heart3d.js', '/charts.js', '/eeg_d3.js', '/pdf_report.js', '/reminders.js', '/sos.js', '/firebase.js', '/analysis.js', '/ml.js', '/devices.js', '/vendor/d3/dist/d3.min.js', '/vendor/jspdf/dist/jspdf.umd.min.js', '/style.css', '/manifest.webmanifest', '/icon.svg'];
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ns-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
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
