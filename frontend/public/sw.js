// Wersja lokalna offline: Service Worker nie jest potrzebny.
// Ten plik automatycznie usuwa ewentualną starą rejestrację SW z wcześniejszych wersji.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
  );
});
