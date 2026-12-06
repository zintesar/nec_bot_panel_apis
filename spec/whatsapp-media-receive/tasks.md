# Task List: Receive Audio & Images from WhatsApp Webhook API

## 1. Database & Model
- [ ] Run SQL migration to add `Media_Id`, `Media_Url`, `Media_Mime_Type`, `Media_Sha256`, `Media_Size`, and `Is_Voice` columns to `dbo.Chats`
- [x] Add `Media_Id`, `Media_Url`, `Media_Mime_Type`, `Media_Sha256`, `Media_Size`, and `Is_Voice` fields to `ChatModel` in `src/models/chat.model.ts`

## 2. Webhook Payload Parsing
- [x] Add `ExtractedWhatsAppMedia` interface and `media?: ExtractedWhatsAppMedia` to `ExtractedWhatsAppMessage` in `src/modules/chat-activity/whatsapp-webhook.util.ts`
- [x] Add `iterIncomingMessages` (supporting `text`, `image`, and `audio` in both `value.messages` and `value.message_echoes`) and keep `iterTextMessages` backwards-compatible

## 3. Meta Media Download & Mounted MinIO Storage
- [x] Add `WHATSAPP_MEDIA_DIR`, `MINIO_MEDIA_BASE_URL`, and `WHATSAPP_MEDIA_MAX_BYTES` env configuration support
- [x] Implement `WhatsAppService.downloadMedia` in `src/modules/whatsapp/whatsapp.service.ts` (2-step Meta Graph API fetch, size/SHA-256 validation, MIME-to-extension mapping, write to mounted MinIO directory, and return constructed MinIO `mediaUrl`)

## 4. Inbound Media Processing & Bot/Agent Routing
- [x] Update `POST /nbapi/chat-activity/v1/webhook` in `src/modules/chat-activity/chat-activity.controller.ts` to use `iterIncomingMessages`
- [x] Implement `ChatActivityService.processWhatsAppMessage` in `src/modules/chat-activity/chat-activity.service.ts` to download media, persist `ChatModel` metadata with MinIO `Media_Url`, emit `new_message` SSE event, and format media push notifications
- [x] Define ChatBot API handling for `image` (with/without caption) and `audio` messages (forward descriptive marker + media metadata)

## 5. Verification
- [x] Add unit tests in `whatsapp-webhook.util.spec.ts` for `image` and `audio` media payloads
- [x] Add unit tests in `whatsapp.service.spec.ts` for 2-step Meta download, mounted storage write, and MinIO URL construction
- [x] Add unit tests in `chat-activity.service.spec.ts` for inbound media processing, MinIO `Media_Url` persistence, and download failure resilience
- [x] Run unit tests (`whatsapp-webhook.util.spec.ts`, `whatsapp.service.spec.ts`, `chat-activity.service.spec.ts`, `chat-activity.controller.spec.ts`) and verify all tests pass
- [x] Run `npm run build` and verify clean compilation
