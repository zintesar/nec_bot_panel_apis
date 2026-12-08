# Task List: Web Push Notifications for Incoming Messages & Handoffs

## Backend Implementation
- [x] Install `web-push` dependency and add `test:push-client` script in `package.json`
- [x] Add `PUSH_SUBSCRIPTION_REPOSITORY` constant in `src/config/constants.ts`
- [x] Create `PushSubscriptionModel` in `src/models/push-subscription.model.ts` and export from `src/models/index.ts`
- [x] Create `WebPushModule`, `webPushProviders`, `SubscribePushDto`/`UnsubscribePushDto`, and Swagger docs under `src/modules/web-push/`
- [x] Implement `WebPushService` (`initVapid`, `getVapidPublicKey`, `subscribe`, `unsubscribe`, `sendPushNotificationToAgents` with 404/410 auto-deactivation)
- [x] Implement `WebPushController` (`v1/vapid-public-key`, `v1/subscribe`, `v1/unsubscribe`, `v1/test-subscribe`, `v1/test-broadcast`)
- [x] Register `WebPushModule` in `src/app.module.ts`
- [x] Integrate `WebPushService.sendPushNotificationToAgents` into `ChatActivityService` and `WhatsAppService.escalateToHumanAgents`

## Local Test Client & Frontend Documentation
- [x] Create Node.js static test client in `test-client/` (`server.js`, `index.html`, `sw.js`, `send-test-push.js`) on a non-8080 port
- [x] Write React.js frontend implementation guide (`react_web_push_implementation_guide.md`)
- [ ] Implement `public/sw.js` and `PushManager.subscribe` hook/UI in the React.js frontend repository

## Deployment & Verification
- [x] Ensure `dbo.Push_Subscriptions` table migration and production `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` env vars are provisioned in target environments
- [x] Add unit tests in `src/modules/web-push/web-push.service.spec.ts` and `web-push.controller.spec.ts`
- [x] Run `npm run build` and `jest` tests for `web-push` and `chat-activity`
