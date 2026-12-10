# NEC Bot — Agent Context

NestJS 10 (`>=24.0.0` Node, TypeScript) backend for WhatsApp Cloud API customer support, AI ChatBot orchestration, human agent handoff, and admin dashboard.

> **Full reference**: See [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) for the complete route map, database schemas, request lifecycle, and environment variable inventory.

## Architecture & Conventions
- **Global Prefix & Docs**: All routes are prefixed with `/nbapi`; Swagger is at `/nbapi/api` when `NODE_ENV !== 'production'`.
- **Path Aliases** (`tsconfig.json` & Jest): `@helpers/*` (`src/helpers/*`), `@config/*` (`src/config/*`), `@models/*` (`src/models/*`), `@constants/*` (`src/constants/*`).
- **Response & Error Envelope**: `TransformInterceptor` wraps responses in `{ issuccess, statusCode, payload, message }` via `src/helpers/responseHelper.ts`. `ErrorsInterceptor` normalizes 400/401/403/404/422/500 errors; `TimeoutInterceptor` enforces a 50s timeout. Both `TransformInterceptor` and `TimeoutInterceptor` bypass `@Sse()` handlers (`__sse__` metadata). `ValidateInputPipe` handles `class-validator` DTOs (422).
- **Logging & Auditing**: `ApiLoggerModule` (`@Global()`) logs all inbound HTTP calls (`ApiLoggerInterceptor`) and outbound `axios` calls (`setupAxiosLogging`) to `dbo`/SQL `logs` table (`LogModel`), masking sensitive keys/headers. Winston also writes daily rotated files under `logs/` and DB logs via `SequelizeTransport`.
- **i18n**: `i18n-2` (`locales/en.js`, `locales/bn.js`) via `localize` middleware (`req.i18n.__()`).

## Data & Messaging
- **Database**: Sequelize + `sequelize-typescript` (`schema: 'dbo'`, `timestamps: false`) supporting `mssql` (`tedious`) and `pg`. Models are registered in `src/models/index.ts` and injected via `*_REPOSITORY` tokens from `src/config/constants.ts`.
- **Encrypted Env Creds**: When `IS_CRD_PLAIN !== 'true'`, `src/helpers/cipher.ts` (AES-256-GCM) decrypts DB, Kafka, `JWTKEY`, and `AUTH_MODULE` env vars.
- **Redis & Kafka**: `RedisModule` caches the external ChatBot JWT (`CHATBOT_ACCESS_TOKEN`, 86400s TTL) and WhatsApp customer/activity sessions via `ChatSessionService` (`wa_session:`, `wa_activity_key:`, 3600s TTL). `KafkaModule` provides `ProducerService` and `ConsumerService` (`EmailSendService` subscribes on `onModuleInit`).

## Auth & Security Patterns
- **JWT**: `JwtAuthGuard` (`jwt` strategy, stateless Bearer) and `JwtAdminAuthGuard` (requires `user_type === 'admin'`).
- **Refresh & Revocation**: `JwtRefreshAuthGuard` (`jwt-refresh` strategy) reads `refresh_token` from body and validates `UserModel.Token_Version` in DB; `POST /nbapi/auth/v1/logout` and password reset increment `Token_Version`.
- **Module Guard**: `AuthModuleGuard` checks `headers['module'] === AUTH_MODULE`; bypass per-route with `@UseGuards(skipModule)` (global guard is currently commented out in `src/main.ts`).
- **WhatsApp Webhook**: `POST /nbapi/chat-activity/v1/webhook` validates `x-hub-signature-256` HMAC-SHA256 (`WHATSAPP_APP_SECRET`), deduplicates via `SeenMessageIds`, and returns `200` immediately while processing asynchronously.

## Key Subsystems
- **Chat Activity, WhatsApp & SSE (`src/modules/chat-activity/`, `whatsapp/`, `chat-session/`, `chat-stream/`)**: `ChatActivityService` & `ChatBotService` orchestrate inbound messages and AI bot calls; `WhatsAppService` handles outbound Meta Cloud API messaging and `escalateToHumanAgents` (`Status = HUMAN_ACTIVE`, email via `EmailSendService`, push via `WebPushService`); `ChatSessionService` caches active sessions in Redis; `ChatStreamService` powers real-time SSE updates at `GET /nbapi/chat-activity/v1/stream/:id` (see `docs/SSE_FRONTEND_INTEGRATION.md`).
- **Agent Maker-Checker (`src/modules/user/agent.controller.ts`)**: Admin makers stage `CREATE`/`UPDATE`/`DELETE` in `User_Temp`; admin checkers approve/reject to mutate `Users`.
- **Dashboard (`src/modules/dashboard/`)**: Analytics & in-memory `agentPresenceMap` heartbeats.
- **Web Push (`src/modules/web-push/`)**: VAPID subscriptions in `Push_Subscriptions`; auto-deactivates 404/410 endpoints.

## Commands
- `pnpm run start:dev` | `pnpm run build` | `pnpm test` | `pnpm run test:e2e` | `pnpm run lint`
