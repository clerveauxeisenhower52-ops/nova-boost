// Service worker : rend l'appli installable (aucune réponse mise en cache) et affiche les notifications push.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = String(data.title || 'Nova Boost').slice(0, 80);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || '').slice(0, 300),
    tag: data.tag ? String(data.tag) : undefined,
    lang: 'fr',
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/' }
  }));
});

// Appui sur la notification : ouvre Nova Boost (ou revient sur l'onglet déjà ouvert).
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      if (new URL(client.url).origin === self.location.origin && 'focus' in client) return client.focus();
    }
    return self.clients.openWindow(url);
  })());
});
