# Tasks: Receive Inbound WhatsApp Voice Calls (Customer to Agent)

## 1. Database & Configuration
- [ ] Add `CALL_LOG_REPOSITORY` constant in `src/config/constants.ts`
- [ ] Create `CallLogModel` (`dbo.Call_Logs`) in `src/models/call-log.model.ts` and register in `src/models/index.ts`
- [ ] Document/add env vars (`WHATSAPP_CALLING_ENABLED`, `CALL_RING_TIMEOUT_MS`, `STUN_URL`, `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`) in `.env.example` / `PROJECT_CONTEXT.md`

## 2. Webhook Parsing & Deduplication
- [ ] Add `ExtractedWhatsAppCall` and `iterIncomingCalls()` in `src/modules/chat-activity/whatsapp-webhook.util.ts`
- [ ] Update `ChatActivityController.receiveWebhook` to extract, deduplicate, and dispatch incoming `calls` events asynchronously

## 3. Calls Module & Signaling
- [ ] Create `src/modules/calls/call-stream.service.ts` for per-agent SSE events (`incoming_call`, `call_claimed`, `call_ended`)
- [ ] Create `src/modules/calls/calls.service.ts` implementing:
  - [ ] `processIncomingCall` (`connect` and `terminate` handling, Redis state & ring timeout)
  - [ ] Meta Graph API `sendCallAction` (`pre_accept`, `accept`, `reject`, `terminate`)
  - [ ] Redis `call_lock:{callId}` concurrency guard on `accept`
  - [ ] Agent presence routing (`DashboardService.agentPresenceMap`) + `WebPushService` ring notification
  - [ ] `getCallHistory` paginated query
- [ ] Create `src/modules/calls/calls.controller.ts` with `GET v1/stream`, `GET v1/ice-servers`, `POST v1/:callId/pre-accept`, `POST v1/:callId/accept`, `POST v1/:callId/reject`, `POST v1/:callId/terminate`, and `GET v1/history`
- [ ] Register `CallsModule` in `src/app.module.ts`

## 4. Verification
- [ ] Add unit tests in `whatsapp-webhook.util.spec.ts` for `iterIncomingCalls`
- [ ] Add unit tests in `src/modules/calls/calls.service.spec.ts` covering call lifecycle, Redis lock, ring timeout, and Meta API actions
- [ ] Run `pnpm run build` and `pnpm test` to verify
