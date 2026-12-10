# Plan: Receive Inbound WhatsApp Voice Calls (Customer to Agent)

This plan adds end-to-end support for receiving inbound **WhatsApp Business Calling** voice calls from customers via the Meta Cloud API webhook (`POST /nbapi/chat-activity/v1/webhook`), routing and ringing available human agents in real time, exchanging WebRTC SDP offer/answer payloads (`pre_accept` → `accept` / `reject` / `terminate`), and persisting call logs in `dbo.Call_Logs`.

---

## 1. Prerequisites & Architecture

Meta’s WhatsApp Cloud API handles **call signaling** over webhooks and Graph API (`POST /{phoneNumberId}/calls`), while **real-time audio** flows over WebRTC (`SDP` offer/answer):

1. **Meta Configuration**:
   - Enable **Calling** on the WhatsApp Business Cloud API phone number in Meta Business Manager.
   - Subscribe the existing webhook (`POST /nbapi/chat-activity/v1/webhook`) to the `calls` field alongside `messages`.
2. **WebRTC Media & NAT Traversal**:
   - **Direct Browser WebRTC + TURN (Phase 1)**: Backend relays Meta's SDP offer to the agent's browser (`RTCPeerConnection`), receives the browser's SDP answer, and forwards it to Meta (`pre_accept` / `accept`). Requires STUN/TURN (`coturn`) credentials for NAT traversal.
   - **Media Server / SFU (Optional Phase 2)**: Add Janus / Mediasoup / LiveKit if server-side call recording, hold/transfer, or immediate `pre_accept` before agent UI readiness is required.

### Environment Variables (`.env`)
- `WHATSAPP_CALLING_ENABLED` (`true` | `false`, default `false`) — feature flag for inbound call processing.
- `CALL_RING_TIMEOUT_MS` (default `40000`) — auto-reject unanswered calls as `MISSED` after timeout.
- `STUN_URL` (e.g. `stun:stun.l.google.com:19302`) and optional `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` — returned to authenticated agents for `RTCPeerConnection`.

---

## 2. Database & Model (`src/models/call-log.model.ts`)

Create `CallLogModel` mapped to `dbo.Call_Logs` (`timestamps: false`):
- `Id`: `DataType.UUID` (Primary Key)
- `Call_Id`: `DataType.STRING(255)` (Unique, Meta `wacid...`)
- `Activity_Id`: `DataType.UUID` (FK → `dbo.Chat_Activity.Activity_Id`, `allowNull: true`)
- `Customer_Id`: `DataType.UUID` (FK → `dbo.Customers.Id`, `allowNull: false`)
- `Assigned_Agent_Id`: `DataType.UUID` (FK → `dbo.Users.Id`, `allowNull: true`)
- `Direction`: `DataType.STRING(20)` (default `'INBOUND'`)
- `Status`: `DataType.STRING(30)` (`'RINGING' | 'PRE_ACCEPTED' | 'ACTIVE' | 'COMPLETED' | 'REJECTED' | 'MISSED' | 'FAILED'`)
- `Caller_Phone`: `DataType.STRING(30)`
- `Started_At`: `DataType.DATE`
- `Answered_At`: `DataType.DATE` (`allowNull: true`)
- `Ended_At`: `DataType.DATE` (`allowNull: true`)
- `Duration_Sec`: `DataType.INTEGER` (`allowNull: true`)
- `End_Reason`: `DataType.STRING(100)` (`allowNull: true`)

Register:
- `CALL_LOG_REPOSITORY = 'CALL_LOG_REPOSITORY'` in [src/config/constants.ts](file:///home/user/intesar/nec_bot/src/config/constants.ts).
- `CallLogModel` in [src/models/index.ts](file:///home/user/intesar/nec_bot/src/models/index.ts) and its provider in `CallsModule`.

> [!NOTE]
> Run the corresponding `CREATE TABLE dbo.Call_Logs (...)` DDL migration in MSSQL/Postgres before deploying.

---

## 3. Webhook Parsing & Deduplication (`src/modules/chat-activity/`)

1. **`whatsapp-webhook.util.ts`**:
   - Add `ExtractedWhatsAppCall` interface:
     ```ts
     export interface ExtractedWhatsAppCall {
       callId: string;
       from: string;
       to?: string;
       phoneNumberId?: string;
       event: 'connect' | 'terminate';
       timestamp: string;
       sdpType?: 'offer' | 'answer';
       sdp?: string;
     }
     ```
   - Add `iterIncomingCalls(payload: any): ExtractedWhatsAppCall[]` iterating `entry[].changes[]` where `change.field === 'calls'` and `change.value?.calls[]`.
2. **`chat-activity.controller.ts`**:
   - In `POST /nbapi/chat-activity/v1/webhook` (`receiveWebhook`), call `iterIncomingCalls(chatActivityDto)`.
   - Deduplicate using `this.seenMessages.remember(\`call:${call.callId}:${call.event}\`)`.
   - Dispatch `this.callsService.processIncomingCall(call)` asynchronously without blocking the `200 OK` response to Meta.

---

## 4. Calls Module (`src/modules/calls/`)

Create `CallsModule`, `CallsService`, `CallsController`, `CallStreamService`, and DTOs (`CallActionDto` with `class-validator` for `sdpAnswer`).

### A. Inbound Call Lifecycle (`CallsService.processIncomingCall`)
1. **On `event === 'connect'`**:
   - Resolve/create `CustomerModel` by `call.from` and resolve/create `ChatActivityModel` (reusing `ChatSessionService.resolveCustomerAndSession`).
   - Persist `CallLogModel` with `Status = 'RINGING'` and `Started_At = new Date()`.
   - Cache active call state in Redis (`wa_call:{callId}`, TTL `120s`) containing `{ callId, activityId, customerId, customerPhone, sdpOffer, status }`.
   - Select online agents from `DashboardService.agentPresenceMap` (or target the assigned agent if `ChatActivity.Status === HUMAN_ACTIVE`).
   - Emit `incoming_call` over `CallStreamService` (SSE) to online agents with `{ callId, activityId, customer, sdpOffer, iceServers }`.
   - Dispatch `WebPushService.sendPushNotificationToAgents(...)` for backgrounded browser tabs.
   - Schedule a ring timeout (`CALL_RING_TIMEOUT_MS`); if still `RINGING` / `PRE_ACCEPTED` when it fires, send `reject` to Meta, update `Call_Logs` to `MISSED`, clear Redis key, and emit `call_ended`.
2. **On `event === 'terminate'`**:
   - Clear ring timeout and Redis `wa_call:{callId}` / `call_lock:{callId}`.
   - Update `CallLogModel`: `Ended_At = new Date()`, compute `Duration_Sec` if `Answered_At` exists, set `Status = Answered_At ? 'COMPLETED' : 'MISSED'`, `End_Reason = 'customer_hangup'`.
   - Emit `call_ended` over `CallStreamService` so the agent UI closes `RTCPeerConnection`.

### B. Meta Graph API Call Control (`WhatsAppService` or `CallsService`)
- Implement `sendCallAction(callId: string, action: 'pre_accept' | 'accept' | 'reject' | 'terminate', sdpAnswer?: string)`:
  - `POST https://graph.facebook.com/${apiVersion}/${phoneNumberId}/calls`
  - Headers: `Authorization: Bearer ${sanitizedAccessToken}`
  - Body:
    ```json
    {
      "messaging_product": "whatsapp",
      "call_id": "<callId>",
      "action": "<action>",
      "session": { "sdp_type": "answer", "sdp": "<sdpAnswer>" } // for pre_accept & accept
    }
    ```

### C. Agent-Facing Endpoints (`CallsController`, `JwtAuthGuard`)
- `GET /nbapi/calls/v1/stream` (`@Sse()`) — Real-time SSE stream for authenticated agents (`incoming_call`, `call_claimed`, `call_ended`). Supports `Authorization: Bearer` and `?token=` query param (matching `ChatActivityController.streamChat`).
- `GET /nbapi/calls/v1/ice-servers` — Returns configured STUN/TURN `iceServers` array.
- `POST /nbapi/calls/v1/:callId/pre-accept` — Validates `{ sdpAnswer }`, calls Meta `pre_accept`, updates `Call_Logs.Status = 'PRE_ACCEPTED'`.
- `POST /nbapi/calls/v1/:callId/accept` — Acquires Redis lock `SET call_lock:{callId} {agentId} NX EX 60` (returns `409 Conflict` if another agent already answered), calls Meta `accept` with `{ sdpAnswer }`, updates `Call_Logs` (`Status = 'ACTIVE'`, `Assigned_Agent_Id`, `Answered_At`), escalates `Chat_Activity.Status = HUMAN_ACTIVE`, and emits `call_claimed` to other ringing agents.
- `POST /nbapi/calls/v1/:callId/reject` — Calls Meta `reject`, updates `Call_Logs` (`Status = 'REJECTED'`, `Ended_At`), and emits `call_ended`.
- `POST /nbapi/calls/v1/:callId/terminate` — Calls Meta `terminate`, updates `Call_Logs` (`Status = 'COMPLETED'`, `Ended_At`, `Duration_Sec`, `End_Reason = 'agent_hangup'`), and emits `call_ended`.
- `GET /nbapi/calls/v1/history` — Paginated `Call_Logs` query for the admin/agent dashboard.

---

## 5. Verification Plan
- **Unit Tests**:
  - `whatsapp-webhook.util.spec.ts`: `iterIncomingCalls` for `connect` (with SDP offer) and `terminate` payloads, plus ignoring non-call changes.
  - `calls.service.spec.ts`: incoming call → `RINGING` + SSE + Web Push; `pre-accept` → `accept` with Redis lock conflict (`409` on second agent); `terminate` duration calculation; ring timeout → `MISSED` + Meta `reject`.
- **Build & Test**:
  - Run `pnpm run build` and `pnpm test`.
