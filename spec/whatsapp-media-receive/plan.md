# Plan: Receive Audio & Images from WhatsApp Webhook API

This plan adds end-to-end support for receiving inbound **image** and **audio** (including voice notes) messages from the Meta WhatsApp Cloud API webhook (`POST /nbapi/chat-activity/v1/webhook`), downloading and writing the media to the **mounted MinIO bucket storage**, persisting metadata and the **MinIO public/object URL** as `Media_Url` in `dbo.Chats`, and streaming updates via SSE.

---

## 1. Database & Model (`src/models/chat.model.ts`)

Extend `ChatModel` (`dbo.Chats`) with media metadata columns (`Type` is already `STRING(10)`, which accommodates `'text'`, `'image'`, and `'audio'`):
- `Media_Id`: `DataType.STRING(255)`, `allowNull: true` — Meta Cloud API media ID (`image.id` / `audio.id`).
- `Media_Url`: `DataType.TEXT`, `allowNull: true` — Full MinIO URL pointing to the stored object (e.g. `{MINIO_PUBLIC_BASE_URL}/{relativeKey}`).
- `Media_Mime_Type`: `DataType.STRING(100)`, `allowNull: true` — MIME type from Meta (e.g. `image/jpeg`, `audio/ogg; codecs=opus`).
- `Media_Sha256`: `DataType.STRING(128)`, `allowNull: true` — SHA-256 checksum provided by Meta for integrity verification.
- `Media_Size`: `DataType.INTEGER`, `allowNull: true` — Downloaded file size in bytes.
- `Is_Voice`: `DataType.BOOLEAN`, `allowNull: true` — Distinguishes WhatsApp voice notes (`audio.voice === true`) from standard audio attachments.

> [!NOTE]
> Because `sequelize-typescript` targets an existing `dbo.Chats` table without auto-migrations, run the corresponding `ALTER TABLE dbo.Chats ADD ...` migration in MSSQL/Postgres before deploying.

---

## 2. Webhook Payload Parsing (`src/modules/chat-activity/whatsapp-webhook.util.ts`)

Currently `iterTextMessages` filters out any message where `rawMsg.type !== 'text'`.

1. **Extend `ExtractedWhatsAppMessage`**:
   Add an optional `media` property:
   ```ts
   export interface ExtractedWhatsAppMedia {
     id: string;
     mimeType?: string;
     sha256?: string;
     caption?: string;
     isVoice?: boolean;
   }
   ```
   And add `media?: ExtractedWhatsAppMedia` to `ExtractedWhatsAppMessage`.

2. **Support `text`, `image`, and `audio` in message parser**:
   - Add `iterIncomingMessages(payload: any): ExtractedWhatsAppMessage[]` (and keep `iterTextMessages` as a backwards-compatible wrapper or filter if needed by existing callers/tests).
   - For `type === 'image'`: require `sender` and `rawMsg.image?.id`; set `body = String(rawMsg.image?.caption || '').trim()` and populate `media` (`id`, `mimeType`, `sha256`, `caption`).
   - For `type === 'audio'`: require `sender` and `rawMsg.audio?.id`; set `body = ''` and populate `media` (`id`, `mimeType`, `sha256`, `isVoice: Boolean(rawMsg.audio?.voice)`).
   - Handle both `value.messages` and `value.message_echoes` (`smb_message_echoes`) uniformly.

---

## 3. Two-Step Meta Media Download & Mounted MinIO Storage (`src/modules/whatsapp/whatsapp.service.ts`)

Meta webhook payloads only contain a `mediaId`, not the file bytes. Meta media URLs also expire quickly (~5 minutes) and require a Bearer token.

On the server, the MinIO bucket directory is **mounted directly on the same filesystem** as the application, so writing files into `WHATSAPP_MEDIA_DIR` makes them immediately available in MinIO without a separate S3 SDK upload.

1. **Configuration (Environment Variables)**:
   - `WHATSAPP_MEDIA_DIR` (default: `./uploads/whatsapp-media`) — local/mounted filesystem path corresponding to the MinIO bucket (or subfolder inside it).
   - `MINIO_MEDIA_BASE_URL` (e.g. `https://minio.example.com/<bucket>` or `https://minio.example.com/<bucket>/<prefix>`) — base MinIO URL used to construct `Media_Url` for saved files (trimmed of trailing `/`).
   - `WHATSAPP_MEDIA_MAX_BYTES` (default: `16777216` / 16 MB) — safety cap matching WhatsApp audio/image limits.
   - Reuse existing `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_TOKEN` and `WHATSAPP_API_VERSION` (`v21.0`).

2. **Download Helper (`WhatsAppService.downloadMedia(mediaId, activityId, messageId)`)**:
   - **Step A**: `GET https://graph.facebook.com/{apiVersion}/{mediaId}` with `Authorization: Bearer {accessToken}` to retrieve `{ url, mime_type, sha256, file_size }`.
   - **Step B**: Validate `file_size` against `WHATSAPP_MEDIA_MAX_BYTES`.
   - **Step C**: `GET {url}` with `Authorization: Bearer {accessToken}` and `responseType: 'arraybuffer'`.
   - **Step D**: Optionally verify SHA-256 against `sha256` if present; map `mime_type` to a safe file extension (`.jpg`, `.jpeg`, `.png`, `.webp`, `.ogg`, `.opus`, `.mp3`, `.aac`, `.m4a`, `.amr`, fallback `.bin`).
   - **Step E**: Build a path-traversal-safe relative key `{safeActivityId}/{safeMessageId}.{ext}`, persist to `path.join(WHATSAPP_MEDIA_DIR, relativeKey)` (`fs.promises.mkdir(..., { recursive: true })`), and construct `mediaUrl = `${MINIO_MEDIA_BASE_URL}/${relativeKey}`` (normalized with forward slashes). Return `{ filePath, relativeKey, mediaUrl, mimeType, sha256, size }`.

---

## 4. Inbound Media Processing (`src/modules/chat-activity/`)

1. **Controller ([chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts))**:
   - In `POST /nbapi/chat-activity/v1/webhook`, replace `iterTextMessages(chatActivityDto)` with `iterIncomingMessages(chatActivityDto)`.
   - Deduplicate via `this.seenMessages.remember(msg.messageId)` and dispatch asynchronously to `this.chatActivityService.processWhatsAppMessage(msg)` (keeping `processWhatsAppTextMessage` delegating to it for compatibility).

2. **Service ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts))**:
   - Resolve customer & session via `chatSessionService.resolveCustomerAndSession`.
   - Pre-generate `chatId = randomUUID()`.
   - When `msg.type === 'image' || msg.type === 'audio'`:
     - Attempt `whatsAppService.downloadMedia(msg.media.id, activityId, msg.messageId)`.
     - If download fails, log the error and continue persisting the `ChatModel` row (with `Media_Id` preserved and `Media_Url: null`) so the customer message is never silently dropped.
   - Persist `ChatModel` row:
     - `Id: chatId`
     - `Type: msg.type`
     - `Content: msg.body || (msg.type === 'image' ? '[Image]' : '[Audio]')`
     - `Media_Id`, `Media_Mime_Type`, `Media_Sha256`, `Media_Size`, `Is_Voice`
     - `Media_Url`: `downloadResult.mediaUrl` (the MinIO URL, when file saved successfully; `null` if download failed)
     - `Is_Read: false`
   - Emit SSE `new_message` via `ChatStreamService` with the saved `ChatModel` record.
   - Update `WebPushService` notification body for `HUMAN_ACTIVE` chats:
     - Image: `📷 Image${msg.body ? `: ${msg.body}` : ''}`
     - Audio: `🎤 Voice message` (if `isVoice`) or `🎵 Audio message`

3. **ChatBot API Behavior for Media**:
   - `ChatBotService.callBotApi` currently sends `{ message, session_id, language }`.
   - If `msg.type === 'image'` with a caption, forward the caption (with optional `media_type` / `media_url` metadata if supported by the bot service); if `image` without caption or `audio`, either:
     - Forward a descriptive marker (e.g. `[Customer sent an audio message]` / `[Customer sent an image]`) if the bot handles it, **or**
     - Escalate to human agents (`whatsAppService.escalateToHumanAgents`) / send a configurable polite fallback message when `HUMAN_ACTIVE` is not already set.

---

## 5. MinIO URL Exposure & Chat APIs

1. **Direct MinIO URL (`Media_Url`)**:
   - `Media_Url` stores the full MinIO object URL (e.g. `https://minio.example.com/<bucket>/<activityId>/<messageId>.<ext>`), so the frontend can render `<img src={msg.Media_Url} />` and `<audio src={msg.Media_Url} controls />` directly without proxying bytes through NestJS.
   - Ensure the MinIO bucket (or prefix) has read-only public/CORS policy configured for the frontend origin. *(If the bucket is later locked down to private, an optional authenticated proxy/presigned-URL endpoint can be added without changing the `ChatModel` schema.)*

2. **Existing Endpoints**:
   - `GET /nbapi/chat-activity/v1/chat-details/:id` already returns all `ChatModel` attributes, so `Media_Id`, `Media_Url`, `Media_Mime_Type`, `Media_Size`, and `Is_Voice` will be included automatically.
   - `GET /nbapi/chat-activity/v1/chat-list` last-message preview will display `[Image]` or `[Audio]` when `Content` is populated with the fallback label.

---

## 6. Verification Plan
- **Unit Tests**:
  - `whatsapp-webhook.util.spec.ts`: test `iterIncomingMessages` for `image` (with/without caption), `audio` (voice note & file), `smb_message_echoes` media, and malformed payloads.
  - `whatsapp.service.spec.ts`: test 2-step Meta media download, size-limit rejection, MIME-to-extension mapping, mounted-storage write, MinIO URL construction (`MINIO_MEDIA_BASE_URL`), and error handling.
  - `chat-activity.service.spec.ts`: test `processWhatsAppMessage` for `image` and `audio` (DB persistence with MinIO `Media_Url`, SSE emission, push notification formatting, download-failure resilience).
  - `chat-activity.controller.spec.ts`: test webhook dispatch for media messages.
- **Build & Test**: Run `npm run build` and `npm test`.
