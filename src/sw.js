// Keeps the app itself available offline. Your data is cached separately by the app.
const CACHE = 'tally-__VERSION__'
const FILES = __FILES__
// File names change with their content, so a saved copy is right whatever the server's Vary header says.
const SAVED = { cacheName: CACHE, ignoreVary: true }

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('tally-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return
  if (e.request.mode === 'navigate') {
    // Newest version when online, saved version when not.
    e.respondWith(fetch(e.request).catch(() => caches.match('./', SAVED)))
  } else {
    e.respondWith(caches.match(e.request, SAVED).then(hit => hit || fetch(e.request)))
  }
})
