# Task List: Multi-Region WhatsApp Business Accounts

- [ ] Create `WhatsAppAccountModel` (`src/models/whatsapp-account.model.ts`), export in `src/models/index.ts`, and add `WHATSAPP_ACCOUNT_REPOSITORY` in `src/config/constants.ts`
- [ ] Add `Region` column to `CustomerModel` (`src/models/customer.model.ts`)
- [ ] Wire `WHATSAPP_ACCOUNT_REPOSITORY` in `WhatsAppModule` and `ChatActivityModule`
- [ ] Implement regional account resolution & caching (by `phone_number_id`, `Customer.Region`, country-code prefix, default DB row, and `.env` fallback)
- [ ] Extract `metadata.phone_number_id` in `src/modules/chat-activity/whatsapp-webhook.util.ts`
- [ ] Update `GET` and `POST` `v1/webhook` in `src/modules/chat-activity/chat-activity.controller.ts` for per-region `Verify_Token` and `App_Secret` HMAC verification with `.env` fallback
- [ ] Update `ChatSessionService.resolveCustomerAndSession` and `ChatActivityService.processWhatsAppMessage` to persist/cache `Customer.Region` and pass regional credentials to `downloadMedia`
- [ ] Update `WhatsAppService.sendWhatsAppTextMessage` and `downloadMedia` to use the resolved regional `Phone_Number_Id`, `Access_Token`, and `Api_Version`
- [ ] Add admin CRUD endpoints for `WhatsApp_Accounts` with token/secret masking and cache invalidation
- [ ] Add unit tests in `whatsapp.service.spec.ts` and `chat-activity.service.spec.ts` covering regional routing, country-code fallback, `.env` fallback, and webhook signature verification
- [ ] Run `npm test` and `npm run build` to verify
