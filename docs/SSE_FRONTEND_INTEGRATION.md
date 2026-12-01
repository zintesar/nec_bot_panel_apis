# Real-Time Chat Messages — React SSE Integration Guide

This guide explains how to integrate the **Server-Sent Events (SSE)** endpoint (`GET /nbapi/chat-activity/v1/stream/:id`) in React so open chat views update immediately when new WhatsApp customer, bot, or agent messages arrive.

---

## 1. Endpoint Overview

- **URL**: `GET /nbapi/chat-activity/v1/stream/:id`
- **Path Parameter**: `id` — the `Activity_Id` UUID of the chat session.
- **Authentication**:
  - Pass JWT via query parameter: `?token=<access_token>` *(recommended for browser `EventSource`, which cannot send custom `Authorization` headers)*
  - Or via header: `Authorization: Bearer <access_token>` (supported for non-browser clients / `fetch`)
- **Access Control**: Same RBAC rules as `GET /nbapi/chat-activity/v1/chat-details/:id` (`admin` can access any chat; `agent` must be assigned to the chat).

---

## 2. Events & Payload Format

| Event Name | Frequency | Payload (`JSON.parse(event.data)`) |
| :--- | :--- | :--- |
| `new_message` | Whenever a message is saved to `dbo.Chats` (customer inbound, bot reply, or agent reply) | Full `Chats` row object (see below) |
| `heartbeat` | Every `25s` when idle | `{ "ts": 1764581000000 }` (keep-alive; no UI action needed) |

### `new_message` Payload Example
Matches the items in `payload.data.chats` from `GET /nbapi/chat-activity/v1/chat-details/:id`:

```json
{
  "Id": "b36b90e7-718e-42e3-ba29-deb16a8c7567",
  "Activity_Id": "55049C3E-C149-4CD7-8BB2-BF9783A18A8C",
  "From": "8801956829429",
  "To": "1438770355990431",
  "Timestamp": "2026-12-01T12:30:00.000Z",
  "Type": "text",
  "Content": "Hello, I need help with my transfer",
  "Message_Id": "wamid.HBgN...",
  "User_type": "customer",
  "Total_Cost_Usd": null,
  "Total_Tokens": null
}
```

---

## 3. React Integration

No extra npm packages are required—`EventSource` is built into all modern browsers.

### Reusable Hook (`useChatMessages.ts`)

```tsx
import { useEffect, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export interface ChatMessage {
  Id: string;
  Activity_Id: string;
  From: string;
  To: string;
  Timestamp: string;
  Type: string;
  Content: string;
  Message_Id: string;
  User_type: 'customer' | 'bot' | 'agent' | 'admin' | string;
  Total_Cost_Usd?: number | null;
  Total_Tokens?: number | null;
}

export function useChatMessages(activityId: string | null, accessToken: string | null) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);

  // 1. Load initial message history via existing REST endpoint
  useEffect(() => {
    if (!activityId || !accessToken) return;

    const controller = new AbortController();
    setLoading(true);

    fetch(`${API_BASE}/nbapi/chat-activity/v1/chat-details/${activityId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((res) => {
        setMessages(res?.payload?.data?.chats ?? []);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('Failed to load chat details:', err);
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [activityId, accessToken]);

  // 2. Subscribe to real-time SSE updates for this chat
  useEffect(() => {
    if (!activityId || !accessToken) return;

    const streamUrl = `${API_BASE}/nbapi/chat-activity/v1/stream/${activityId}?token=${encodeURIComponent(
      accessToken,
    )}`;
    const eventSource = new EventSource(streamUrl);

    const handleNewMessage = (event: MessageEvent) => {
      try {
        const incoming: ChatMessage = JSON.parse(event.data);
        setMessages((prev) =>
          prev.some((msg) => msg.Id === incoming.Id) ? prev : [...prev, incoming],
        );
      } catch (err) {
        console.error('Failed to parse SSE message:', err);
      }
    };

    eventSource.addEventListener('new_message', handleNewMessage);

    eventSource.onerror = () => {
      // Browser EventSource automatically reconnects on transient network drops
    };

    return () => {
      eventSource.removeEventListener('new_message', handleNewMessage);
      eventSource.close();
    };
  }, [activityId, accessToken]);

  return { messages, loading };
}
```

### Usage in a Component

```tsx
function ChatWindow({ activityId, accessToken }: { activityId: string; accessToken: string }) {
  const { messages, loading } = useChatMessages(activityId, accessToken);

  if (loading) return <div>Loading chat...</div>;

  return (
    <div className="chat-messages">
      {messages.map((msg) => (
        <div key={msg.Id} className={`msg msg-${msg.User_type}`}>
          <span>{msg.Content}</span>
          <small>{new Date(msg.Timestamp).toLocaleTimeString()}</small>
        </div>
      ))}
    </div>
  );
}
```

---

## 4. Important Implementation Notes

- **Deduplication**: Always check `prev.some((msg) => msg.Id === incoming.Id)` before appending, because:
  - Agent replies sent via `POST /nbapi/chat-activity/v1/send-message` also emit `new_message`.
  - A message saved right as `chat-details` resolves could appear in both the initial fetch and the stream.
- **Cleanup**: Always call `eventSource.close()` in the `useEffect` cleanup when switching chats or unmounting.
- **Token Refresh**: Including `accessToken` in the `useEffect` dependency array ensures the stream reconnects with the fresh token after a refresh.
- **Reverse Proxy (Nginx)**: If deploying behind Nginx, disable response buffering for the stream route so events arrive immediately:
  ```nginx
  location /nbapi/chat-activity/v1/stream/ {
      proxy_pass http://localhost:<PORT>;
      proxy_buffering off;
      proxy_cache off;
      proxy_read_timeout 3600s;
  }
  ```

---

## 5. Quick Terminal Test (`curl`)

```bash
curl -N "http://localhost:<PORT>/nbapi/chat-activity/v1/stream/<ACTIVITY_ID>?token=<ACCESS_TOKEN>"
```
