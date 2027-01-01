// Dharya Web Push Service Worker
// Maximum privacy: always displays generic text, never private chat content.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let tag = 'dhanya-notification';
  let url = './';

  if (event.data) {
    try {
      const payload = event.data.json();
      if (payload && typeof payload.tag === 'string') tag = payload.tag;
      if (payload && typeof payload.url === 'string') url = payload.url;
    } catch {
      // Ignore malformed payloads; still display generic privacy-safe alert
    }
  }

  event.waitUntil(
    self.registration.showNotification('You have a new notification', {
      icon: './engihub_logo.jpg',
      badge: './engihub_logo.jpg',
      tag,
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({type:'enghub-library'});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./');
      }
      return undefined;
    }),
  );
});
