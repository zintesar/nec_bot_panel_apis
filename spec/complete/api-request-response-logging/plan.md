# Plan: Inbound & Outbound API Call Logging (`logs` Table)

Automatically log **every inbound HTTP API call** from outside this service and **every outbound HTTP API call** made to external services into the database `logs` table (`LogModel`), capturing `timestamp`, `req_body`, `response`, `headers`, and `for_which_function`, while masking sensitive values.

---

## Architecture & Design Decisions

1. **Schema-Safe Persistence in `logs` (`LogModel`)**:
   - `LogModel` (`src/models/logs.model.ts`, `tableName: 'logs'`, `timestamps: false`) has existing columns: `id`, `level`, `message`, `createdAt`, `appname`, `transactionid`.
   - To remain 100% compatible with the existing SQL Server `logs` table without requiring DDL changes, the structured JSON payload `{ timestamp, direction, for_which_function, function, method, url, headers, req_body, response, statusCode, durationMs }` is serialized into `message`, with `level = 'INBOUND_API'` or `'OUTBOUND_API'`.
2. **Sanitization & Fault Tolerance (`ApiLoggerService`)**:
   - `maskData()` recursively masks sensitive keys (`password`, `newpassword`, `token`, `access_token`, `authorization`, `secret`, `client_secret`, `apikey`, `api_key`, `cookie`, `set-cookie`, `creditcard`, `credit_card`) with `'[FILTERED]'`, handles JSON strings, and guards against circular references (`'[Circular]'`).
   - `maskHeaders()` masks `authorization`, `cookie`, `set-cookie`, `x-api-key`, and `proxy-authorization`.
   - `logInbound()` and `logOutbound()` catch and warn on DB errors so logging failures never break API or webhook execution.
3. **Inbound HTTP Interception (`ApiLoggerInterceptor`)**:
   - Registered globally via `APP_INTERCEPTOR` in `ApiLoggerModule`.
   - Resolves `for_which_function` as `${context.getClass()?.name}.${context.getHandler()?.name}` (e.g. `ChatActivityController.processWhatsAppWebhook`).
   - Records `req.body`, `req.headers`, response body (via `tap`) or error payload (via `catchError`), `statusCode`, `durationMs`, and `timestamp`.
4. **Outbound HTTP Interception (`setupAxiosLogging`)**:
   - Registered on global `axios` during `ApiLoggerModule.onModuleInit()`.
   - Request interceptor records `startTime`, `timestamp`, and stack-traced caller (`findCallerFunctionFromStack`).
   - Response/error interceptor parses payloads (`parsePayload`), resolves `for_which_function` via `resolveOutboundFunctionName()` (e.g., `Meta WhatsApp Cloud API (sendWhatsAppTextMessage)`, `ChatBotService.botLogin`, `ChatBotService.callBotApi`, or `ExternalApi (METHOD URL)`), and calls `apiLoggerService.logOutbound()`.

---

## Files Created / Modified

- `src/config/constants.ts` — added `LOG_REPOSITORY`
- `src/models/logs.model.ts` — set `timestamps: false` on `LogModel`
- `src/app.module.ts` — imported `ApiLoggerModule`
- `src/modules/api-logger/api-logger.providers.ts` — `apiLoggerProviders` providing `LOG_REPOSITORY`
- `src/modules/api-logger/api-logger.service.ts` — `ApiLoggerService` (`logInbound`, `logOutbound`, `maskData`, `maskHeaders`)
- `src/modules/api-logger/api-logger.interceptor.ts` — `ApiLoggerInterceptor`
- `src/modules/api-logger/axios-logger.ts` — `setupAxiosLogging`, `findCallerFunctionFromStack`, `resolveOutboundFunctionName`
- `src/modules/api-logger/api-logger.module.ts` — `@Global() ApiLoggerModule`
- `src/modules/api-logger/api-logger.service.spec.ts` — 10 unit tests
- `src/modules/api-logger/api-logger.interceptor.spec.ts` — 3 unit tests
- `src/modules/api-logger/axios-logger.spec.ts` — 10 unit tests

---

## Edge Cases

- **SSE / Non-HTTP Contexts**: `ApiLoggerInterceptor` skips non-HTTP execution contexts (`context.getType() !== 'http'`).
- **Circular Payloads & Stringified JSON**: `maskData` uses a `WeakSet` for circular references and parses/re-serializes JSON string payloads so nested secrets are masked.
- **Duplicate Axios Registration**: `setupAxiosLogging` sets `__api_logging_initialized` on the target Axios instance to prevent duplicate interceptors.

---

## Verification Plan

- **Unit Tests**: Run `npx jest src/modules/api-logger/` (23 tests across 3 suites) and `npx jest src/modules/chat-activity/`.
- **Build**: Run `npm run build` and verify zero TypeScript errors.
