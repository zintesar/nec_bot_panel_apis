# Plan: Web Push Notifications for Incoming Messages & Handoffs

Deliver real-time **Web Push Notifications** to human agents' browsers (in parallel with existing email alerts) whenever a customer triggers a human handoff or sends a message in an active human-handled chat.

---

## Architecture & Design Decisions

1. **Protocol & Library**:
   - Uses W3C Web Push Protocol via the `web-push` npm package with VAPID authentication (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` initialized in `WebPushService.onModuleInit`).
2. **Database Persistence (`dbo.Push_Subscriptions`)**:
   - `PushSubscriptionModel` (`src/models/push-subscription.model.ts`) stores `Id`, `User_Id` (nullable for unauthenticated test subscriptions), `Endpoint`, `P256dh`, `Auth`, `User_Agent`, `Is_Active`, `Created_At`, `Updated_At`.
   - Each agent can have multiple active subscriptions across browsers/devices.
3. **Backend Module (`WebPushModule`)**:
   - Registered globally/imported in `AppModule` (`src/app.module.ts`) and `ChatActivityModule`.
   - `WebPushService` (`src/modules/web-push/web-push.service.ts`):
     - `getVapidPublicKey()`: returns `{ publicKey }`.
     - `subscribe(userId, dto)`: upserts subscription by `Endpoint` and marks `Is_Active = true`.
     - `unsubscribe(dto)`: marks matching `Endpoint` as `Is_Active = false`.
     - `sendPushNotificationToAgents(targetAgentIds, payload)`: queries active subscriptions (filtered by `User_Id` if provided, or broadcasts to all active subscriptions if `null`), dispatches via `Promise.allSettled`, and **auto-deactivates** subscriptions returning HTTP `404` or `410` (`Is_Active = false`).
   - `WebPushController` (`src/modules/web-push/web-push.controller.ts`, `@Controller('notification')`):
     - `GET /nbapi/notification/v1/vapid-public-key` (public)
     - `POST /nbapi/notification/v1/subscribe` (`JwtAuthGuard`, binds `req.user` ID)
     - `POST /nbapi/notification/v1/unsubscribe` (`JwtAuthGuard`)
     - `POST /nbapi/notification/v1/test-subscribe` & `POST /nbapi/notification/v1/test-broadcast` (unauthenticated test endpoints for local verification)
4. **Chat Pipeline Integration**:
   - `ChatActivityService` (`src/modules/chat-activity/chat-activity.service.ts`) injects `WebPushService` and triggers `sendPushNotificationToAgents` on incoming messages for `HUMAN_ACTIVE` chats.
   - `WhatsAppService.escalateToHumanAgents` triggers push notifications alongside email alerts on human escalation.
   - All push calls are non-blocking / wrapped in `try/catch` so push gateway latency or failures never break WhatsApp webhook processing.
5. **Local Test Client & React.js Frontend Guide**:
   - Node.js static test client under `test-client/` (`server.js`, `index.html`, `sw.js`, `send-test-push.js`) with configurable port (changed from `8080` to avoid conflicts) via `npm run test:push-client`.
   - React.js frontend integration guide documented in artifact `react_web_push_implementation_guide.md` (`public/sw.js` push/notificationclick handlers + `PushManager.subscribe` flow).

---

## Files Created / Modified

- **Constants & Models**:
  - `src/config/constants.ts` — added `PUSH_SUBSCRIPTION_REPOSITORY`
  - `src/models/push-subscription.model.ts` — created `PushSubscriptionModel`
  - `src/models/index.ts` — exported `PushSubscriptionModel`
- **WebPush Module (`src/modules/web-push/`)**:
  - `src/modules/web-push/web-push.module.ts`
  - `src/modules/web-push/web-push.providers.ts`
  - `src/modules/web-push/web-push.service.ts`
  - `src/modules/web-push/web-push.controller.ts`
  - `src/modules/web-push/web-push.swagger.ts`
  - `src/modules/web-push/dto/push-subscription.dto.ts` (`SubscribePushDto`, `UnsubscribePushDto`, `PushNotificationPayload`)
  - `src/modules/web-push/web-push.service.spec.ts`
  - `src/modules/web-push/web-push.controller.spec.ts`
- **Integration & App Wiring**:
  - `src/app.module.ts` — imported `WebPushModule`
  - `src/modules/chat-activity/chat-activity.service.ts` — injected `WebPushService` and called `sendPushNotificationToAgents`
  - `src/modules/whatsapp/whatsapp.service.ts` — integrated `WebPushService` in `escalateToHumanAgents`
- **Local Test Client (`test-client/`)**:
  - `test-client/server.js`, `test-client/index.html`, `test-client/sw.js`, `test-client/send-test-push.js`
  - `package.json` — added `web-push` dependency and `test:push-client` script

---

## Edge Cases

- **Expired / Revoked Browser Subscriptions**: HTTP `404` or `410` from FCM/Mozilla push service automatically sets `Is_Active = false` in `dbo.Push_Subscriptions`.
- **Missing VAPID Keys in `.env`**: `WebPushService` falls back to configured dev defaults in `initVapid()` / `getVapidPublicKey()` (production environments should set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in `.env`).
- **Secure Context Requirement**: Browser `ServiceWorker` and `PushManager` require `https://` in production (`http://localhost` is allowed for local testing).

---

## Verification Plan

1. **Unit Tests**: Run `npx jest src/modules/web-push/` and `npx jest src/modules/chat-activity/` to verify subscription upsert/deactivation, 404/410 auto-pruning, and chat escalation push triggers.
2. **Local Browser Test**: Run `npm run test:push-client`, subscribe in browser, and trigger `POST /nbapi/notification/v1/test-broadcast` to confirm OS/browser notification display.
3. **Build**: Run `npm run build` and verify zero TypeScript errors.
