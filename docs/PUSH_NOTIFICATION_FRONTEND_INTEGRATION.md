# Browser Push Notifications — Frontend Integration Guide

This guide explains how to integrate **Web Push Notifications** (`VAPID` + Service Worker) in a React/Vite frontend so support agents receive real-time browser alerts when a chat escalates to human support or a new customer message arrives while `HUMAN_ACTIVE`.

---

## 1. Endpoints Overview

All routes are prefixed with `/nbapi` and wrapped by `TransformInterceptor` (`{ issuccess, statusCode, payload, message }`):

| Method & Path | Auth | Request Body | Response `payload` |
| :--- | :--- | :--- | :--- |
| `GET /nbapi/notification/v1/vapid-public-key` | Public | — | `{ "publicKey": "BKVR..." }` |
| `POST /nbapi/notification/v1/subscribe` | `Authorization: Bearer <token>` | `{ endpoint, keys: { p256dh, auth }, userAgent? }` | `{ "success": true, "message": "..." }` |
| `POST /nbapi/notification/v1/unsubscribe` | `Authorization: Bearer <token>` | `{ endpoint }` | `{ "success": true, "message": "..." }` |
| `POST /nbapi/notification/v1/test-subscribe` | Public *(dev/test only)* | `{ endpoint, keys: { p256dh, auth }, userAgent? }` | `{ "success": true, "message": "..." }` |
| `POST /nbapi/notification/v1/test-broadcast` | Public *(dev/test only)* | `{ title?, body?, url? }` | `{ sent, failed }` |

---

## 2. Incoming Push Payload Format

When the backend triggers a push notification (e.g. human handoff or active-chat customer reply), the Service Worker receives a JSON payload:

```json
{
  "title": "💬 New message from John Doe",
  "body": "Hello, I need help with my transfer",
  "tag": "chat-55049C3E-C149-4CD7-8BB2-BF9783A18A8C",
  "data": {
    "url": "/chat/55049C3E-C149-4CD7-8BB2-BF9783A18A8C",
    "activityId": "55049C3E-C149-4CD7-8BB2-BF9783A18A8C",
    "customerName": "John Doe",
    "customerPhone": "8801956829429"
  }
}
```

---

## 3. Service Worker (`public/sw.js`)

Place this file at `public/sw.js` so it is served from the root scope (`/sw.js`):

```js
self.addEventListener('push', (event) => {
  const payload = event.data
    ? event.data.json()
    : { title: 'NEC Support Alert', body: '' };

  event.waitUntil(
    self.registration.showNotification(payload.title || 'NEC Support Alert', {
      body: payload.body || '',
      tag: payload.tag || undefined,
      data: payload.data || {},
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    }),
  );
});
```

---

## 4. React Integration (`usePushNotifications.ts`)

```tsx
import { useCallback, useEffect, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function usePushNotifications(accessToken: string | null) {
  const [supported] = useState(
    () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window,
  );
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default',
  );
  const [subscribed, setSubscribed] = useState(false);

  // Check existing subscription on mount
  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.ready.then(async (reg) => {
      const existing = await reg.pushManager.getSubscription();
      setSubscribed(Boolean(existing));
    });
  }, [supported]);

  const subscribe = useCallback(async () => {
    if (!supported || !accessToken) return;

    const result = await Notification.requestPermission();
    setPermission(result);
    if (result !== 'granted') {
      throw new Error('Notification permission denied');
    }

    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    // 1. Fetch VAPID public key from backend
    const keyRes = await fetch(`${API_BASE}/nbapi/notification/v1/vapid-public-key`);
    const keyJson = await keyRes.json();
    const publicKey = keyJson?.payload?.publicKey ?? keyJson?.publicKey;
    if (!publicKey) {
      throw new Error('Missing VAPID public key');
    }

    // 2. Create or reuse browser PushSubscription
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const subJson = subscription.toJSON();

    // 3. Register subscription on backend
    const saveRes = await fetch(`${API_BASE}/nbapi/notification/v1/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys?.p256dh,
          auth: subJson.keys?.auth,
        },
        userAgent: navigator.userAgent,
      }),
    });

    if (!saveRes.ok) {
      throw new Error('Failed to save push subscription');
    }

    setSubscribed(true);
  }, [supported, accessToken]);

  const unsubscribe = useCallback(async () => {
    if (!supported || !accessToken) return;

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      setSubscribed(false);
      return;
    }

    await fetch(`${API_BASE}/nbapi/notification/v1/unsubscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });

    await subscription.unsubscribe();
    setSubscribed(false);
  }, [supported, accessToken]);

  return { supported, permission, subscribed, subscribe, unsubscribe };
}
```

### Usage in Component (e.g., Agent Header / Settings)

```tsx
const { supported, permission, subscribed, subscribe, unsubscribe } =
  usePushNotifications(accessToken);

// Call `subscribe()` on a user click (browsers block Notification.requestPermission outside user gestures).
// Call `unsubscribe()` before clearing tokens on logout so the device stops receiving alerts for that agent.
```

---

## 5. Browser & Deployment Notes

- **HTTPS Required**: Service Workers and `PushManager` require `https://` in production (`http://localhost` is allowed for local development).
- **User Gesture**: Always trigger `subscribe()` from a button click rather than on page load, as modern browsers block automatic `Notification.requestPermission()` prompts.
- **Stale Endpoints**: If a user revokes browser permissions or clears site data, the backend automatically deactivates `404`/`410` endpoints in `dbo.Push_Subscriptions` on the next send.
- **Local Reference**: A standalone test client exists in `test-client/` (`npm run test:push-client`).
