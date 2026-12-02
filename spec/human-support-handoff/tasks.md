# Task List: Bot Human Support Handoff & Agent Email Alert

- [x] Install `nodemailer` and `@types/nodemailer` in `package.json`
- [x] Implement `EmailSendService.sendEmail` and `sendAgentHandoffAlert` with HTML alert template in `src/modules/email-send/email-send.service.ts`
- [x] Export `EmailSendService` from `EmailSendModule` and import into `ChatActivityModule`
- [x] Add `human_support?: boolean | null` to `BotMessageResponse` in `src/modules/chat-activity/chat-bot.service.ts`
- [x] Detect `human_support` flag in `ChatActivityService.processWhatsAppTextMessage` (`src/modules/chat-activity/chat-activity.service.ts`), suppress WhatsApp reply, and call `escalateToHumanAgents` (`Status = 3`, `Human_Takeover_At`)
- [x] Add 3-attempt retry on outbound `sendWhatsAppTextMessage` with fallback escalation to human agents
- [x] Add unit tests in `src/modules/chat-activity/chat-activity.service.spec.ts` for handoff trigger, standard flow, email fault tolerance, and retry/escalation
- [ ] Externalize hardcoded Gmail SMTP credentials in `EmailSendService.initTransporter` to environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`) before production deployment
- [x] Run `npx jest src/modules/chat-activity/chat-activity.service.spec.ts` and `npm run build`
