# Task List: Message Read & Delivery Status Tracking

## Plan A: Agent Read/Unread Tracking
- [x] Run SQL migration to add `Is_Read`, `Read_At`, and `Read_By` columns to `dbo.Chats`
- [x] Add `Is_Read`, `Read_At`, and `Read_By` fields to `ChatModel` in `src/models/chat.model.ts`
- [x] Set `Is_Read: false` on inbound customer messages in `ChatActivityService.processWhatsAppTextMessage`
- [x] Set `Is_Read: true` and `Read_At` on outbound bot/agent messages in `ChatActivityService` and `WhatsAppService`
- [x] Aggregate `unread_count` per `Activity_Id` in `ChatActivityService.getChatList`
- [x] Include `Is_Read`, `Read_At`, and `Read_By` per message in `ChatActivityService.getChatDetails` (returned via `ChatModel` attributes)
- [x] Add `MarkMessagesReadDto` in `src/dto/chat-activity.dto.ts`
- [x] Implement `ChatActivityService.markMessagesAsRead` with RBAC check, DB update, and `messages_read` SSE event
- [x] Add `POST /nbapi/chat-activity/v1/mark-read` route + Swagger doc in `chat-activity.controller.ts` and `chat-activity.swagger.ts`
- [ ] *(Optional)* Send Meta Cloud API `status: "read"` request in `WhatsAppService` for customer blue ticks
- [x] Add unit tests for `markMessagesAsRead`

## Plan B: Customer Read Receipts (Outbound)
- [x] Run SQL migration to add `Delivery_Status`, `Delivered_At` (and `Read_At` if not added in Plan A) to `dbo.Chats`
- [x] Add `Delivery_Status` and `Delivered_At` fields to `ChatModel` in `src/models/chat.model.ts`
- [x] Set `Delivery_Status: 'sent'` when persisting outbound messages in `ChatActivityService` and `WhatsAppService`
- [x] Add `ExtractedWhatsAppStatus` and `iterMessageStatuses` in `src/modules/chat-activity/whatsapp-webhook.util.ts`
- [x] Wire `iterMessageStatuses` into `POST /nbapi/chat-activity/v1/webhook` in `chat-activity.controller.ts`
- [x] Implement `ChatActivityService.processWhatsAppStatusUpdates` with monotonic status guard (`sent` → `delivered` → `read`) and `message_status` SSE emission
- [x] Include `Delivery_Status`, `Delivered_At`, and `Read_At` in `ChatActivityService.getChatDetails` (returned via `ChatModel` attributes)
- [x] Add unit tests in `whatsapp-webhook.util.spec.ts` and `chat-activity.service.spec.ts`

## Verification
- [x] Run unit tests (`whatsapp-webhook.util.spec.ts`, `chat-activity.service.spec.ts`, `chat-activity.controller.spec.ts`) and verify all pass
- [x] Run `npm run build` and verify clean compilation
