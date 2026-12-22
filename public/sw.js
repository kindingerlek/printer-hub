// Shows push notifications from the hub, also while no page is open.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data.json(); } catch { /* shown without details */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Printer Hub', {
    body: data.body || '', tag: `hub-${data.id || 'notice'}`, renotify: true, data: { link: data.link || '#printers', type: data.type },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { link } = event.notification.data;
  const target = new URL(`/${link.startsWith('#') ? `?from=notification${link}` : ''}`, self.location.origin).href;
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const page of pages) {
      if (new URL(page.url).pathname !== '/') continue;
      await page.focus();
      page.postMessage({ type: 'hub:open', link });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
