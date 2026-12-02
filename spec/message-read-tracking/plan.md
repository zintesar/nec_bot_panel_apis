# Plan: Message Read & Delivery Status Tracking

This plan covers both directions of read tracking in `nec_bot`:
- **Plan A — Agent Read/Unread Tracking**: Know whether a human agent/admin has read incoming customer messages in the dashboard (plus optional Meta Cloud API blue-tick sync).
- **Plan B — Customer Read Receipts**: Track whether outbound messages sent by the bot/agent were `sent`, `delivered`, or `read` by the customer on WhatsApp.

Both plans extend [ChatModel](file:///home/user/intesar/nec_bot/src/models/chat.model.ts) (`dbo.Chats`) and reuse [ChatStreamService](file:///home/user/intesar/nec_bot/src/modules/chat-stream/chat-stream.service.ts) for real-time SSE updates.

---

## Plan A: Agent Read/Unread Tracking (Dashboard UI)

### 1. Database & Model (`src/models/chat.model.ts`)
Add read-state columns to `ChatModel` (`dbo.Chats`):
- `Is_Read`: `DataType.BOOLEAN`, `allowNull: false`, `defaultValue: false` (`false` for inbound `customer` rows; `true` for outbound `bot`/`agent` rows on creation).
- `Read_At`: `DataType.DATE`, `allowNull: true`.
- `Read_By`: `DataType.UUID`, `allowNull: true` (records the `User_Id` of the agent/admin who marked it read).

> [!NOTE]
> Because `sequelize-typescript` models target an existing `dbo.Chats` table without auto-migrations, run the corresponding SQL `ALTER TABLE dbo.Chats ADD ...` migration in MSSQL/Postgres.

### 2. Mark Inbound vs. Outbound on Creation
- **Inbound customer messages** ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts)): set `Is_Read: false` when creating the `ChatModel` row.
- **Outbound bot/agent messages** ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts) & [whatsapp.service.ts](file:///home/user/intesar/nec_bot/src/modules/whatsapp/whatsapp.service.ts)): set `Is_Read: true`, `Read_At: new Date()`.

### 3. Expose Unread Counts & Read State in Existing APIs
- **`GET /nbapi/chat-activity/v1/chat-list`** (`ChatActivityService.getChatList`):
  - Aggregate unread customer message count (`WHERE User_type = 'customer' AND Is_Read = false`) per `Activity_Id` and return `unreadCount` on each chat item.
- **`GET /nbapi/chat-activity/v1/chat-details/:id`** (`ChatActivityService.getChatDetails`):
  - Include `isRead`, `readAt`, and `readBy` on each message in the returned transcript.

### 4. Mark-as-Read Endpoint & Optional WhatsApp Blue Ticks
- **DTO** (`src/dto/chat-activity.dto.ts`): Add `MarkMessagesReadDto` (`chat_activity_id: string` UUID, optional `message_ids?: string[]`).
- **Controller** ([chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts)):
  - Add `@UseGuards(JwtAuthGuard) @Post('v1/mark-read')`.
- **Service** (`ChatActivityService.markMessagesAsRead`):
  - Enforce the same RBAC check as `getChatDetails` (admin or assigned agent).
  - Update matching unread `ChatModel` rows (`Is_Read = true`, `Read_At = new Date()`, `Read_By = currentUser.id`).
  - Emit a `messages_read` SSE event via `ChatStreamService.emitChatEvent(activityId, 'messages_read', { activityId, readAt, readBy })`.
  - *(Optional)* In `WhatsAppService`, call Meta Cloud API `POST /{phoneNumberId}/messages` with `{ messaging_product: 'whatsapp', status: 'read', message_id }` for the latest inbound `Message_Id` so the customer sees blue ticks on WhatsApp.

---

## Plan B: Customer Read Receipts (Outbound `sent` / `delivered` / `read`)

### 1. Database & Model (`src/models/chat.model.ts`)
Add delivery-tracking columns to `ChatModel` (`dbo.Chats`):
- `Delivery_Status`: `DataType.STRING(20)`, `allowNull: true` (`'sent' | 'delivered' | 'read' | 'failed'`).
- `Delivered_At`: `DataType.DATE`, `allowNull: true`.
- `Read_At`: `DataType.DATE`, `allowNull: true` (shared with Plan A if both are implemented — for outbound messages `Read_At` records when the customer read it).

### 2. Parse Webhook `statuses` (`src/modules/chat-activity/whatsapp-webhook.util.ts`)
Currently `iterTextMessages` ignores `value.statuses`. Add:
- Interface `ExtractedWhatsAppStatus`: `{ messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; timestamp: string; recipientId?: string; errors?: any[] }`.
- Helper `iterMessageStatuses(payload: any): ExtractedWhatsAppStatus[]` reusing `extractChangesFromPayload(payload)` to extract `value.statuses[]` entries.

### 3. Handle Status Updates in Webhook & Service
- **Controller** ([chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts) `POST v1/webhook`):
  - Call `iterMessageStatuses(chatActivityDto)` alongside `iterTextMessages(chatActivityDto)` and process them asynchronously via `this.chatActivityService.processWhatsAppStatusUpdates(statuses)`.
- **Service** (`ChatActivityService.processWhatsAppStatusUpdates`):
  - Look up `ChatModel` by `Message_Id`.
  - Enforce monotonic status progression (`sent` → `delivered` → `read`, ignoring out-of-order older statuses; `failed` always recorded).
  - Update `Delivery_Status` (and `Delivered_At` / `Read_At` from Meta's Unix `timestamp`).
  - Emit an SSE event via `ChatStreamService.emitChatEvent(chat.Activity_Id, 'message_status', { messageId, activityId: chat.Activity_Id, status, timestamp })`.

### 4. Expose Delivery Status in APIs
- Set `Delivery_Status: 'sent'` when saving outbound bot/agent messages in `ChatActivityService` and `WhatsAppService`.
- Return `deliveryStatus`, `deliveredAt`, and `readAt` in `getChatDetails`.

---

## Verification Plan
- **Unit Tests**:
  - `whatsapp-webhook.util.spec.ts`: test `iterMessageStatuses` for `sent`, `delivered`, `read`, `failed`, and empty/malformed payloads.
  - `chat-activity.service.spec.ts`: test `markMessagesAsRead` (RBAC, DB update, SSE emission), `getChatList` `unreadCount`, and `processWhatsAppStatusUpdates` (monotonic status transitions + SSE emission).
- **Build & Test**: Run `npm run build` and `npm test`.
