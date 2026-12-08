# Plan: Serve Audio on Chat List & Chat Details

Reliably serve inbound WhatsApp **audio** (voice notes and audio files) across `getChatList`, `getChatDetails`, and `MediaController` (`GET /nbapi/media/:activityId/:fileName`).

---

## 1. Current State

- `formatChatWithMediaUrl` ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts#L476-L487)) already expands `Media_Url` (e.g., `act-1/msg-1.ogg` -> `${MEDIA_BASE_URL}/act-1/msg-1.ogg`) on:
  - `last_chat` in `getChatList`
  - `chats[]` in `getChatDetails`
  - SSE `new_message` payloads
- `MediaController.getMediaFile` ([media.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/media.controller.ts#L36-L61)) streams files via `res.sendFile(filePath)` with `?token=<jwt>` or `Authorization: Bearer <jwt>`.

---

## 2. Audio MIME Type & Extension Fallback

- In `ChatActivityService.getMediaFilePath` ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts#L1018-L1070)):
  - Normalize `chat?.Media_Mime_Type` (e.g., strip codec parameters like `audio/ogg; codecs=opus` -> `audio/ogg` if needed, or preserve valid MIME).
  - Fall back by file extension when `Media_Mime_Type` is null:
    - `.ogg` -> `audio/ogg`
    - `.opus` -> `audio/opus`
    - `.mp3` -> `audio/mpeg`
    - `.m4a` -> `audio/mp4`
    - `.aac` -> `audio/aac`
    - `.amr` -> `audio/amr`
    - `.wav` -> `audio/wav`

---

## 3. Streaming, Caching & CORS Headers

- In [media.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/media.controller.ts#L56-L60):
  - Set `Cache-Control: private, max-age=3600` so `<audio>` elements do not re-download the file on seek/replay.
  - Keep `res.sendFile(filePath)` for native `Accept-Ranges: bytes` and HTTP `206 Partial Content` seeking support.
- In [src/main.ts](file:///home/user/intesar/nec_bot/src/main.ts):
  - Ensure CORS `exposedHeaders` includes `Content-Range`, `Accept-Ranges`, and `Content-Length` if the frontend fetches audio via `fetch()` + `Blob`.

---

## 4. RBAC Policy for `chat-list` Audio Previews (Option A — Strict)

- `getMediaFilePath` continues to delegate RBAC to `getChatDetails(activityId, currentUser)`:
  - `admin` can stream media for any chat activity.
  - `agent` can stream media only when `Status === 3 (HUMAN_ACTIVE)` and `Agent_Id === currentUserId`; unassigned or non-`HUMAN_ACTIVE` chats return `403 Forbidden`.
- In `chat-list`, unassigned/non-active chats render an audio/voice-note badge (`Voice message` / `Audio`) until the agent is assigned and opens the chat.

---

## 5. Response Shape & Frontend Usage

- `last_chat` (in `getChatList`) and `chats[]` (in `getChatDetails`) expose:
  - `Type`: `'audio'`
  - `Media_Url`: full URL using `MEDIA_BASE_URL`
  - `Media_Mime_Type`: MIME type string
  - `Media_Size`: byte size
  - `Is_Voice`: `boolean` (`true` for WhatsApp voice notes)
- Frontend renders `<audio controls preload="metadata" src={`${chat.Media_Url}?token=${jwt}`} />` when `Type === 'audio'` and `Media_Url` is non-null.

---

## 6. Verification Plan

- **Unit Tests** ([chat-activity.service.spec.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.spec.ts)):
  - `getChatList` returns expanded `last_chat.Media_Url`, `Type: 'audio'`, `Is_Voice`, and `Media_Mime_Type`.
  - `getChatDetails` returns expanded `chats[].Media_Url` for audio items.
  - `getMediaFilePath` resolves MIME type fallback by extension when `Media_Mime_Type` is null.
- **Build & Test**:
  - Run `npm test` and `npm run build`.
