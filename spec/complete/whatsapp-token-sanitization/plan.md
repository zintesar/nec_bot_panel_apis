# Plan: WhatsApp Cloud API OAuth Token Sanitization

Resolve Meta Graph API `OAuthException` code `190` (`Invalid OAuth access token - Cannot parse access token`) caused by stray whitespace/backslashes in `.env` credentials and harden `ChatActivityService.sendWhatsAppTextMessage` against malformed token strings.

---

## Architecture & Design Decisions

1. **Environment Cleanup (`.env`)**:
   - Removed the accidental leading space and backslash (` \EAAY...`) from `WHATSAPP_ACCESS_TOKEN` and the leading space from `WHATSAPP_PHONE_NUMBER_ID`.
2. **Defensive Token Sanitization (`ChatActivityService.sendWhatsAppTextMessage`)**:
   - In `src/modules/chat-activity/chat-activity.service.ts`, trim `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`, and `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_TOKEN`.
   - Strip accidental leading/trailing backslashes, quotes (`"`, `'`, `` ` ``), and whitespace via `.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, '')`.
   - Strip any duplicate `Bearer ` prefix before building the `Authorization: Bearer ${accessToken}` header.

---

## Files Modified

- `.env` — removed leading space/backslash on `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN`
- `src/modules/chat-activity/chat-activity.service.ts` — added defensive sanitization in `sendWhatsAppTextMessage` (STEP 5)

---

## Edge Cases

- **Copy-Pasted `Bearer ` Prefix**: Prevented `Authorization: Bearer Bearer <token>` if an operator pastes `Bearer ...` into `.env`.
- **Quotes / Backslashes**: Prevented parse errors if `.env` contains wrapped quotes or shell-escaped backslashes.

---

## Verification Plan

- **Unit Tests**: Run `npx jest src/modules/chat-activity/chat-activity.service.spec.ts` (18/18 passed).
- **Build**: Run `npm run build` (0 errors).
- **Runtime**: Restart `npm run start:dev` so `.env` changes take effect and verify outbound WhatsApp text send succeeds (refreshing `WHATSAPP_ACCESS_TOKEN` in `.env` if the Meta temporary token has expired).
