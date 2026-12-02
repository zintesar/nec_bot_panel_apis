# Task List: WhatsApp Cloud API OAuth Token Sanitization

- [x] Remove leading space and backslash from `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` in `.env`
- [x] Add defensive trimming, quote/backslash stripping, and duplicate `Bearer ` stripping in `ChatActivityService.sendWhatsAppTextMessage` (`src/modules/chat-activity/chat-activity.service.ts`)
- [x] Run `npx jest src/modules/chat-activity/chat-activity.service.spec.ts` and `npm run build`
- [ ] Restart the running server (`npm run start:dev`) and verify live WhatsApp outbound delivery (or refresh `WHATSAPP_ACCESS_TOKEN` if expired)
