self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'Test Alert', body: 'No content' };
  self.registration.showNotification(data.title || 'NEC Support Alert', {
    body: data.body || '',
    icon: 'https://cdn-icons-png.flaticon.com/512/1827/1827370.png',
    data: data.data || {},
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(clients.openWindow(url));
});
