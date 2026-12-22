/* global self */
/*
 * Atelier's service worker: shows a notification the server pushed while no Atelier window is in front, and opens the
 * conversation it is about. It keeps no copies of pages and answers no requests.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const notice = event.data?.json() ?? {};
      // A window in front says it itself.
      if ((await windows()).some((w) => w.focused)) return;
      await self.registration.showNotification(notice.title || 'Atelier', {
        body: notice.body || '',
        icon: './icon-192.png',
        tag: notice.sessionId || notice.id,
        data: { sessionId: notice.sessionId ?? null, mode: notice.mode ?? null },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { sessionId, mode } = event.notification.data ?? {};
  const hash = sessionId ? `#/${mode === 'code' ? 'code' : 'chat'}/${encodeURIComponent(sessionId)}` : '#/scheduled';
  event.waitUntil(
    (async () => {
      const [open] = await windows();
      if (!open) return self.clients.openWindow(`./${hash}`);
      await open.focus();
      open.postMessage({ type: 'atelier:open', hash });
    })(),
  );
});
