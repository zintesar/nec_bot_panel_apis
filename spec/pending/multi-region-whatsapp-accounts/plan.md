# Plan: Multi-Region WhatsApp Business Accounts

Support multiple WhatsApp Business Accounts (one per region) and route inbound/outbound messages and media downloads based on the customer's region, backed by a `dbo.WhatsApp_Accounts` table with `.env` fallback for the default region.

---

## 1. Database Models & Constants

1. **New `WhatsAppAccountModel`** (`src/models/whatsapp-account.model.ts`, exported in [src/models/index.ts](file:///home/user/intesar/nec_bot/src/models/index.ts)):
   - Table `dbo.WhatsApp_Accounts` (auto-registered in [database.providers.ts](file:///home/user/intesar/nec_bot/src/config/database/database.providers.ts)):
     - `Id` (`UUID`, PK)
     - `Region` (`STRING(32)`, unique/indexed, e.g. `'BD'`, `'IN'`, `'US'`)
     - `Phone_Number_Id` (`STRING(64)`, unique/indexed)
     - `Display_Phone_Number` (`STRING(32)`, nullable)
     - `Access_Token` (`TEXT`, non-null — encrypted/decrypted using `src/helpers/cipher.ts` or stored per project config)
     - `App_Secret` (`STRING(255)`, nullable — optional per-region override if using separate Meta Apps; falls back to `WHATSAPP_APP_SECRET`)
     - `Verify_Token` (`STRING(255)`, nullable — optional per-region override for webhook verification; falls back to `WHATSAPP_VERIFY_TOKEN`)
     - `Api_Version` (`STRING(16)`, default `'v21.0'`)
     - `Is_Active` (`BOOLEAN`, default `true`)
     - `Is_Default` (`BOOLEAN`, default `false`)
     - `Created_At`, `Updated_At`

2. **Update `CustomerModel`** ([customer.model.ts](file:///home/user/intesar/nec_bot/src/models/customer.model.ts)):
   - Add `Region` (`STRING(32)`, nullable) so once a customer's region is resolved, subsequent outbound/agent messages route to the same regional WhatsApp Business Account.

3. **Repository Token & Module Wiring**:
   - Add `WHATSAPP_ACCOUNT_REPOSITORY = 'WHATSAPP_ACCOUNT_REPOSITORY'` in [src/config/constants.ts](file:///home/user/intesar/nec_bot/src/config/constants.ts).
   - Provide `WHATSAPP_ACCOUNT_REPOSITORY` in [whatsapp.module.ts](file:///home/user/intesar/nec_bot/src/modules/whatsapp/whatsapp.module.ts) and [chat-activity.module.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.module.ts).

---

## 2. Region & Account Resolution

Add a resolution layer (e.g., `WhatsAppAccountService` or helper methods in [whatsapp.service.ts](file:///home/user/intesar/nec_bot/src/modules/whatsapp/whatsapp.service.ts)) with a short-TTL cache (in-memory or Redis) to avoid DB queries on every message:

1. **Inbound Lookup (by `phone_number_id`)**:
   - Look up active `WhatsApp_Accounts` row matching `metadata.phone_number_id`.
   - If not found and `phone_number_id === process.env.WHATSAPP_PHONE_NUMBER_ID`, return the `.env` fallback account.
   - Return `{ region, phoneNumberId, accessToken, appSecret, verifyToken, apiVersion }`.

2. **Outbound / Customer Lookup (by `Customer` / `region`)**:
   - Resolution order:
     1. Explicit `region` parameter (if provided)
     2. `Customer.Region` from DB / [ChatSessionService](file:///home/user/intesar/nec_bot/src/modules/chat-session/chat-session.service.ts) Redis cache
     3. Country-code prefix mapping from `Customer.Phone_Number` / `WhatsApp_Id` (e.g., `880` -> `BD`, `91` -> `IN`, `1` -> `US`)
     4. Active row in `WhatsApp_Accounts` with `Is_Default = true`
     5. `.env` fallback (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION`)

---

## 3. Webhook Parsing & Signature Verification

1. **Extract `phoneNumberId`** ([whatsapp-webhook.util.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/whatsapp-webhook.util.ts)):
   - Add `phoneNumberId?: string` to `ExtractedWhatsAppMessage`.
   - In `iterIncomingMessages`, populate `phoneNumberId` from `value.metadata.phone_number_id`.

2. **Webhook Signature & Verification** ([chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts)):
   - **`POST /nbapi/chat-activity/v1/webhook`**: Extract `phone_number_id` from `entry[0].changes[0].value.metadata.phone_number_id`, resolve the regional account's `App_Secret` (falling back to `WHATSAPP_APP_SECRET`), and verify `x-hub-signature-256`.
   - **`GET /nbapi/chat-activity/v1/webhook`**: Validate `hub.verify_token` against any active `WhatsApp_Accounts.Verify_Token` or `WHATSAPP_VERIFY_TOKEN`.

---

## 4. Inbound & Outbound Message Routing

1. **Inbound Processing** ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts)):
   - Resolve the regional WhatsApp account using `msg.phoneNumberId` (or country-code fallback).
   - Pass resolved `region` to `chatSessionService.resolveCustomerAndSession(...)` so new or existing `Customer` records persist `Customer.Region` and cache it in the Redis session.
   - Pass the resolved account's `accessToken` and `apiVersion` to `whatsAppService.downloadMedia(...)`.

2. **Outbound Messaging & Media Download** ([whatsapp.service.ts](file:///home/user/intesar/nec_bot/src/modules/whatsapp/whatsapp.service.ts)):
   - In `sendWhatsAppTextMessage`, resolve the account for the recipient `Customer` (`Customer.Region` -> country-code fallback -> default account -> `.env`).
   - Send via `https://graph.facebook.com/${account.apiVersion}/${account.phoneNumberId}/messages` using `account.accessToken`, and save `From: account.phoneNumberId` in `dbo.Chats`.
   - Update `downloadMedia` to accept an optional resolved account override (`{ accessToken, apiVersion }`) so inbound media uses the matching region's token.

---

## 5. Admin Management & Database Migration

1. **Admin Endpoints** (e.g., `src/modules/whatsapp/whatsapp-account.controller.ts`, guarded by `JwtAdminAuthGuard`):
   - `GET /nbapi/whatsapp/v1/accounts` (list accounts with `Access_Token` and `App_Secret` masked)
   - `POST /nbapi/whatsapp/v1/accounts` (create regional account & invalidate cache)
   - `PATCH /nbapi/whatsapp/v1/accounts/:id` (update credentials/status/default & invalidate cache)
   - `DELETE /nbapi/whatsapp/v1/accounts/:id` (deactivate/delete & invalidate cache)
2. **SQL Migration**:
   - Add `Region VARCHAR(32) NULL` to `dbo.Customer`.
   - Create `dbo.WhatsApp_Accounts` table.

---

## 6. Verification Plan

- **Unit Tests** ([whatsapp.service.spec.ts](file:///home/user/intesar/nec_bot/src/modules/whatsapp/whatsapp.service.spec.ts), [chat-activity.service.spec.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.spec.ts)):
  - Inbound `phone_number_id` resolves the matching regional account and persists `Customer.Region`.
  - Outbound message selects the account matching `Customer.Region`.
  - Country-code fallback resolves region when `Customer.Region` is null.
  - `.env` fallback works when `WhatsApp_Accounts` has no matching row.
  - Webhook HMAC verification uses per-account `App_Secret` when present and falls back to `WHATSAPP_APP_SECRET`.
- **Build & Test**:
  - Run `npm test` and `npm run build`.
