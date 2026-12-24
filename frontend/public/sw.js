// QuestDo Local - Service Worker
// Nie cachuje zasobów (serwer działa lokalnie), ale musi istnieć
// żeby Android mógł zainstalować aplikację jako PWA.

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // Usuń stare cache z poprzednich wersji, jeśli jakieś zostały
    caches.keys().then((keys) =>
      Promise.all(keys.map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

// Wszystkie requesty przepuszczamy wprost do sieci (serwer lokalny)
self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
