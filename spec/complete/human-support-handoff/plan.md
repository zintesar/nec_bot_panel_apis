# Plan: Bot Human Support Handoff & Agent Email Alert

When an incoming WhatsApp inquiry is evaluated by the external ChatBot service and returns `human_support: true` (or when outbound WhatsApp delivery fails after retries), transition the chat activity to human support, suppress automated WhatsApp replies, and alert human agents via email (and Web Push).

---

## Architecture & Design Decisions

1. **Trigger Conditions**:
   - **Bot Escalation Flag**: `botResponse?.human_support === true || botResponse?.data?.human_support === true` (`BotMessageResponse.human_support` in `src/modules/chat-activity/chat-bot.service.ts`).
   - **Outbound Delivery Failure Fallback**: `ChatActivityService.processWhatsAppTextMessage` retries `sendWhatsAppTextMessage` up to 3 times; if all attempts fail, it escalates to human agents.
2. **Silent WhatsApp Behavior**:
   - When `human_support` is `true`, `sendWhatsAppTextMessage` is bypassed so no automated reply is sent to the customer.
3. **Activity State Transition (`ChatActivityModel`)**:
   - Updates `Status = ChatActivityStatus.HUMAN_ACTIVE` (`3`) and `Human_Takeover_At = new Date()` via `WhatsAppService.escalateToHumanAgents` (called from `ChatActivityService`).
4. **Agent Discovery & Email Alert (`EmailSendService`)**:
   - Queries `UserModel` for users with `User_Type` matching `'agent'` (case variants) and non-null `Email`.
   - Uses `nodemailer` (`EmailSendService.sendEmail` / `sendAgentHandoffAlert` in `src/modules/email-send/email-send.service.ts`) with an HTML alert template containing customer name, phone, activity UUID, message text, and handoff timestamp.
   - Email errors are caught and logged defensively so DB state updates and webhook `200` responses never fail.

---

## Files Created / Modified

- `package.json` — `nodemailer` and `@types/nodemailer`
- `src/modules/email-send/email-send.service.ts` — `sendEmail`, `sendAgentHandoffAlert`, `AgentHandoffAlertPayload`
- `src/modules/email-send/email-send.module.ts` — exports `EmailSendService`
- `src/modules/chat-activity/chat-bot.service.ts` — `BotMessageResponse.human_support`
- `src/modules/chat-activity/chat-activity.module.ts` — imports `EmailSendModule`
- `src/modules/chat-activity/chat-activity.service.ts` — `processWhatsAppTextMessage` handoff detection, 3-attempt WhatsApp send retry, and `escalateToHumanAgents` delegation
- `src/modules/chat-activity/chat-activity.service.spec.ts` — unit tests for `human_support: true`, `human_support: false`, email error fault tolerance, and 3-attempt retry/escalation

---

## Edge Cases

- **Nested Bot Payload**: Supports both `botResponse.human_support` and `botResponse.data.human_support`.
- **SMTP / Transport Failure**: Caught in `try/catch`; logs warning/error while preserving `Status = 3` (`HUMAN_ACTIVE`) in the database.
- **No Valid Agent Emails**: `sendEmail` normalizes/filters recipients and returns `null` safely with a warning log.

---

## Verification Plan

- **Unit Tests**: Run `npx jest src/modules/chat-activity/chat-activity.service.spec.ts` covering:
  - Silent WhatsApp + `Status = 3` + email alert on `human_support: true`.
  - Normal WhatsApp reply + no email on `human_support: false`.
  - Email failure fault tolerance.
  - 3-attempt retry succeeding on attempt 2 vs. escalating after 3 failures.
- **Build**: Run `npm run build` and verify clean compilation.
