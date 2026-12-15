// Offline cache for Tablet Inventory. Bump VERSION when you upload new files.
// one cache per app folder, so the live app and the test copy never remove each other's files
const SCOPE = self.registration.scope;
const VERSION = 'ti-v2.15.0 ' + SCOPE;
const CDN = ['https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js', 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'https://cdn.jsdelivr.net/npm/@fontsource-variable/ibm-plex-sans@5.3.1/files/ibm-plex-sans-latin-wght-normal.woff2'];
const FILES = ['./', 'index.html', 'tag.html', 'manifest.webmanifest'].concat(CDN);
self.addEventListener('install', e => {
  // app files must cache; CDN files are best effort so a blocked CDN cannot stop offline mode
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.filter(f => !CDN.includes(f))).then(() => Promise.all(CDN.map(u => c.add(u).catch(() => {}))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && (k.endsWith(' ' + SCOPE) || !k.includes(' '))).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.hostname === 'cdn.jsdelivr.net') {   // libraries: cache first (versions are fixed)
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return res; })));
    return;
  }
  if (url.origin !== location.origin) return;   // Google Sheet calls go straight to network
  // app files: network first (to get updates), fall back to cache when offline
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('index.html')))
  );
});
