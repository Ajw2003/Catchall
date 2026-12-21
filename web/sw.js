// Keeps the whole app on the device, so it opens instantly and works offline.
// build.sh fills in BUILD, so every change to the app gets a fresh cache.
const CACHE = 'catchall-BUILD';
const FILES = ['./', 'app.css', 'app.js', 'sync.js', 'core.js', 'catchall.wasm', 'font-400.woff2', 'font-700.woff2',
  'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];

addEventListener('install', (e) => {
  skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
addEventListener('activate', (e) => {
  // Other apps share this web address, so only this app's own old caches go.
  e.waitUntil(caches.keys().then((all) => Promise.all(
    all.filter((k) => k.startsWith('catchall-') && k !== CACHE).map((k) => caches.delete(k)))));
});
addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request.mode === 'navigate' ? './' : e.request))
    .then((hit) => hit || fetch(e.request)));
});
