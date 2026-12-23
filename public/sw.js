// Lets the checklist be installed as an app on the phone.
// The page always loads fresh from the internet; a saved copy is used only
// when there is no connection, so it still opens. Ticks and photos (/api/)
// are never saved here: they always go to the server.
const CACHE = 'checklist-v4';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/logo-white-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && (e.request.mode === 'navigate' || SHELL.includes(url.pathname))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request.mode === 'navigate' ? '/' : e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request.mode === 'navigate' ? '/' : e.request))
  );
});

// An alert from the server (late tasks, owner's rating, new note). Works with the app closed.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* show the default text */ }
  e.waitUntil(self.registration.showNotification(m.title || 'WorkBae checklist', {
    body: m.body || '', tag: m.tag || 'checklist', renotify: true, requireInteraction: true,
    vibrate: [300, 150, 300, 150, 600], icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
  }));
});

// Tapping a late-task notification opens the checklist.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow('/');
    })
  );
});
