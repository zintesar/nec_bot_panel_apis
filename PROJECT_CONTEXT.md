# NEC Bot — Project Context

> Deep technical reference for developers and AI agents working in `/home/user/intesar/nec_bot`.

---

## 1. Tech Stack & Runtime Versions

- **Runtime**: Node.js `>=24.0.0` ([package.json](package.json), [.nvmrc](.nvmrc), [Dockerfile](Dockerfile) `node:24`)
- **Framework**: NestJS `^10.2.7` (`@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `@nestjs/platform-fastify`, `@nestjs/microservices`, `@nestjs/config`, `@nestjs/axios`, `@nestjs/jwt`, `@nestjs/passport`, `@nestjs/swagger`)
- **Language**: TypeScript `^5.3.3` (`commonjs`, `target: es2017`)
- **Database / ORM**: Sequelize `^6.33.0` + `sequelize-typescript` `^2.1.5` (supports `mssql` via `tedious ^18.2.0` and `pg ^8.11.3`; models target `schema: 'dbo'`)
- **Cache**: Redis (`redis ^4.6.13`, `ioredis ^5.4.1`, `nestjs-redis ^1.3.3`)
- **Messaging**: Apache Kafka (`kafkajs ^2.2.4`)
- **Auth**: Passport (`passport ^0.6.0`, `passport-jwt ^4.0.1`, `passport-local ^1.0.0`), `bcryptjs ^2.4.3`
- **Validation**: `class-validator ^0.14.0`, `class-transformer ^0.5.1`
- **Logging**: `winston ^3.11.0`, `nest-winston ^1.9.4`, `winston-daily-rotate-file ^4.7.1`, custom `SequelizeTransport` writing to `logs` table
- **Notifications & Comms**: `web-push ^3.6.7`, `nodemailer ^10.5.0`, `axios ^1.5.1`, Meta WhatsApp Cloud API (`v21.0` default)
- **i18n**: `i18n-2 ^0.7.3` (`locales/en.js`, `locales/bn.js`)
- **Testing & Tooling**: Jest `^29.7.0`, `ts-jest`, `supertest`, ESLint `^8.51.0`, Prettier `^3.0.3`

---

## 2. Directory Structure

```text
.
├── Dockerfile                  # Multi-stage Node 24 build (development -> production)
├── .nvmrc                      # Node 24
├── nest-cli.json               # Nest CLI config (sourceRoot: src)
├── package.json                # Dependencies, scripts, Jest moduleNameMapper
├── tsconfig.json               # TS config & path aliases (@helpers, @config, @models, @constants)
├── docs/
│   └── SSE_FRONTEND_INTEGRATION.md # Frontend guide for real-time chat SSE stream
├── locales/                    # i18n JSON dictionaries (en.js, bn.js)
├── ssl/                        # TLS certs/key for optional HTTPS bootstrap
├── test/                       # E2E Jest config & specs
├── test-client/                # Standalone Web Push test client (server.js, index.html, sw.js)
└── src/
    ├── main.ts                 # Bootstrap, global prefix 'nbapi', i18n, CORS, ValidateInputPipe, Swagger
    ├── app.module.ts           # Root module importing feature/infra modules + LoggerMiddleware
    ├── app.controller.ts       # Health check controller (/hello) — note: not registered in AppModule
    ├── app.service.ts
    ├── config/
    │   ├── constants.ts        # Injection tokens (DATABASE_CONNECTION, REDIS_CONNECTION, *_REPOSITORY)
    │   ├── winstonLog.ts       # Winston logger, daily rotate files, SequelizeTransport
    │   ├── sequelize-instance.ts
    │   ├── sequelize-transport.ts
    │   ├── database/           # Sequelize provider & multi-env config (mssql/pg, encrypted/plain creds)
    │   ├── redis/              # node-redis client with reconnect wrapper & scan/setEx helpers
    │   └── kafka/              # KafkaJS ProducerService & ConsumerService
    ├── dto/                    # class-validator DTOs (auth, user, agent, customer, chat-activity, dashboard, etc.)
    ├── guards/                 # Re-exports ../middleware/guards
    ├── helpers/
    │   ├── cipher.ts           # AES-256-GCM encrypt/decrypt for env credentials
    │   ├── interceptor.ts      # TimeoutInterceptor, TransformInterceptor, ErrorsInterceptor, HttpExceptionFilter
    │   ├── responseHelper.ts   # Standard envelope builders (OK, BAD_REQUEST, UNAUTHORIZED, etc.)
    │   └── utils.ts            # Date, string, email, random helpers
    ├── middleware/
    │   ├── index.ts            # localize middleware + exports
    │   ├── loggerMiddleware.ts # Request/response body & route logging
    │   ├── noSniffMiddleware.ts
    │   ├── xPoweredByMiddleware.ts
    │   ├── validate.ts         # ValidateInputPipe (returns UnprocessableEntityException)
    │   └── guards/             # JwtAuthGuard, JwtRefreshAuthGuard, JwtAdminAuthGuard, LocalAuthGuard, AuthModuleGuard, SkipModuleGuard
    ├── models/                 # Sequelize-TypeScript models (index.ts barrel)
    └── modules/
        ├── api-logger/         # Global inbound (ApiLoggerInterceptor) & outbound (Axios) DB logger
        ├── apifetch/           # External 3rd-party HTTP proxy & KaiOS notify_paid helper
        ├── auth/               # Login, refresh token, logout, register, OTP password reset
        ├── chat-activity/      # WhatsApp webhook, ChatBot AI integration, chat list/details, SSE stream endpoint
        ├── chat-session/       # Redis session caching for WhatsApp customers & active chat activities
        ├── chat-stream/        # RxJS Subject-based SSE event emitter & 25s heartbeat stream
        ├── customer/           # Customer profile list & history
        ├── dashboard/          # Growth, pipeline stats, agent activity & in-memory heartbeat presence
        ├── email-send/         # Nodemailer Gmail SMTP + Kafka consumer/producer example
        ├── user/               # User CRUD + Agent maker-checker workflow (AgentController)
        ├── user-type/          # UserType module (stub controller)
        ├── web-push/           # VAPID Web Push subscription & agent notifications
        └── whatsapp/           # Outbound WhatsApp Cloud API messaging & human agent escalation
```

---

## 3. Path Aliases (`tsconfig.json` & Jest `moduleNameMapper`)

- `@helpers/*` → `./src/helpers/*`
- `@config/*` → `./src/config/*`
- `@models/*` → `./src/models/*` (and `@models` in Jest → `src/models/index`)
- `@constants/*` → `./src/constants/*`

---

## 4. Module & Route Map

All HTTP routes are prefixed with `/nbapi` (set in `src/main.ts`). Swagger is mounted at `/nbapi/api` when `NODE_ENV !== 'production'`.

### Auth (`src/modules/auth/auth.controller.ts` — `@Controller('auth')`)
- `POST /nbapi/auth/v1/login` — Validates username/email + bcrypt password via `AuthService.validateUser`, issues access + refresh JWTs.
- `POST /nbapi/auth/v1/refresh-token` — Guard: `JwtRefreshAuthGuard` (`jwt-refresh` strategy, validates `Token_Version` in DB). Re-issues token pair.
- `POST /nbapi/auth/v1/logout` — Guard: `JwtAuthGuard`. Increments `UserModel.Token_Version` to revoke sessions.
- `POST /nbapi/auth/v1/register` — Registers a new user.
- `POST /nbapi/auth/v1/forgot-password` — Generates 6-digit OTP in `User_OTP`, sends via `EmailSendService`.
- `POST /nbapi/auth/v1/verify-otp` — Verifies OTP, sets temporary password, increments `Token_Version`, emails temp password.

### Chat Activity (`src/modules/chat-activity/chat-activity.controller.ts` — `@Controller('chat-activity')`)
- `POST /nbapi/chat-activity/v1/webhook` — Guard: `skipModule`. Verifies `x-hub-signature-256` HMAC-SHA256, deduplicates via `SeenMessageIds` (LRU 500), processes text messages asynchronously (`processWhatsAppTextMessage`), returns `200 { status: 'ok' }` immediately.
- `GET /nbapi/chat-activity/v1/webhook` — Meta webhook verification challenge (`hub.mode`, `hub.verify_token`, `hub.challenge`).
- `GET /nbapi/chat-activity/v1/chat-list` — Guard: `JwtAuthGuard`. Paginated chat activities (`page`, `limit`, `status`).
- `GET /nbapi/chat-activity/v1/stream/:id` — `@Sse()` real-time SSE stream (`ChatStreamService`) for a chat activity. Verifies JWT from `Authorization: Bearer` header or `?token=<jwt>` query param, enforces RBAC via `ChatActivityService.getChatDetails`, and emits message events + 25s `heartbeat` events.
- `GET /nbapi/chat-activity/v1/chat-details/:id?` — Guard: `JwtAuthGuard`. Conversation transcript & activity details (param or query `id`).
- `POST /nbapi/chat-activity/v1/assign-chat` — Guard: `JwtAuthGuard`. Assigns chat to an agent (`AssignAgentDto`).
- `POST /nbapi/chat-activity/v1/unassign-chat` — Guard: `JwtAuthGuard`. Releases agent, returns chat to AI handling (`UnAssignAgentDto`).
- `POST /nbapi/chat-activity/v1/send-message` — Guard: `JwtAuthGuard`. Sends outbound WhatsApp text message via Meta Cloud API (`SendWhatsAppTextMessageDto`).
- `POST /nbapi/chat-activity/v1/bot-login` — Guard: `skipModule`. Authenticates with external chatbot service (`CHATBOT_BASE_URL/login`) and caches token in Redis (`CHATBOT_ACCESS_TOKEN`, 86400s TTL).
- `POST /nbapi/chat-activity/v1/set-priority` — Guard: `skipModule`. Updates `ChatActivityModel.Priority` (`SetPriorityDto`).

### User (`src/modules/user/user.controller.ts` — `@Controller('user')`)
- `POST /nbapi/user/v1` — Create user.
- `PUT /nbapi/user/v1/:id` — Update user.
- `DELETE /nbapi/user/v1/:id` — Delete user.
- `GET /nbapi/user/v1` — List all users.
- `GET /nbapi/user/v1/agent/profile-list` — Guard: `JwtAuthGuard`. Paginated agent profiles with workload stats.
- `GET /nbapi/user/v1/agent/profile/:id` — Guard: `JwtAuthGuard`. Single agent profile with active/recent chats.
- `GET /nbapi/user/v1/activity` — All agents with chat activities.
- `GET /nbapi/user/v1/:id` — Find user by UUID.
- `PUT /nbapi/user/v1/change-password` — Guard: `JwtAuthGuard`. Changes password for authenticated `req.user`.

### Agent Maker-Checker (`src/modules/user/agent.controller.ts` — `@Controller('agent')`, class-level `JwtAuthGuard`)
- `GET /nbapi/agent/v1/profile-list` — Guard: `JwtAdminAuthGuard`. Paginated agent profile list.
- `GET /nbapi/agent/v1/profile` — Authenticated agent's own profile.
- `POST /nbapi/agent/v1/create` — Guard: `JwtAdminAuthGuard`. Maker: stages `CREATE` in `User_Temp`.
- `PUT /nbapi/agent/v1/update/:id` — Guard: `JwtAdminAuthGuard`. Maker: stages `UPDATE` in `User_Temp`.
- `DELETE /nbapi/agent/v1/delete/:id` — Guard: `JwtAdminAuthGuard`. Maker: stages `DELETE` in `User_Temp`.
- `GET /nbapi/agent/v1/my-pending-list` — Guard: `JwtAdminAuthGuard`. Maker's pending requests.
- `GET /nbapi/agent/v1/others-pending-list` — Guard: `JwtAdminAuthGuard`. Checker's pending requests created by others.
- `GET /nbapi/agent/v1/pending-list` — Guard: `JwtAdminAuthGuard`. Pending queue (`?scope=my|others|all`).
- `POST /nbapi/agent/v1/approve/:tempId` — Guard: `JwtAdminAuthGuard`. Checker: applies staged change to `Users`.
- `POST /nbapi/agent/v1/reject/:tempId` — Guard: `JwtAdminAuthGuard`. Checker: marks `User_Temp` as `REJECTED`.

### Customer (`src/modules/customer/customer.controller.ts` — `@Controller('customer')`, class-level `JwtAdminAuthGuard`)
- `GET /nbapi/customer/v1/profile-list` — Paginated customer list with stats, status, and last activity.
- `GET /nbapi/customer/v1/profile/:id` — Customer details & chat activity history by ID, phone, or WhatsApp ID.
- *(Create, update, delete routes are commented out in `CustomerController`.)*

### Dashboard (`src/modules/dashboard/dashboard.controller.ts` — `@Controller('dashboard')`, class-level `JwtAuthGuard`)
- `GET /nbapi/dashboard/v1/summary` — Combined customer growth, chat pipeline, and agent summary.
- `GET /nbapi/dashboard/v1/customers/growth` — Customer totals & % growth (`1d`, `7d`, `30d`, `1y`).
- `GET /nbapi/dashboard/v1/chat-activity/stats` — Chat status breakdown (`waiting`, `ai_active`, `resolved`, `human_active`).
- `GET /nbapi/dashboard/v1/agent-activity` — Agent presence roster, assigned chats, durations.
- `POST /nbapi/dashboard/v1/agent/heartbeat` — Updates in-memory `DashboardService.agentPresenceMap` (`online`/`away`).

### Notification / Web Push (`src/modules/web-push/web-push.controller.ts` — `@Controller('notification')`)
- `GET /nbapi/notification/v1/vapid-public-key` — Returns VAPID public key.
- `POST /nbapi/notification/v1/subscribe` — Guard: `JwtAuthGuard`. Saves browser push subscription to `Push_Subscriptions`.
- `POST /nbapi/notification/v1/unsubscribe` — Guard: `JwtAuthGuard`. Deactivates subscription (`Is_Active = false`).
- `POST /nbapi/notification/v1/test-subscribe` — Unauthenticated test subscription.
- `POST /nbapi/notification/v1/test-broadcast` — Unauthenticated test push broadcast to active subscriptions.

### API Fetch (`src/modules/apifetch/apifetch.controller.ts` — `@Controller('apifetch')`, class-level `JwtAuthGuard`)
- `POST /nbapi/apifetch/v1/fetch3partyapi` — Stub (`fetch3partyapi`).
- `GET /nbapi/apifetch/v1/getQuote` — Fetches sample todos via `HttpService`.
- `POST /nbapi/apifetch/v1/submitQuote` — Posts sample payload via `HttpService`.

### User Type (`src/modules/user-type/user-type.controller.ts` — `@Controller('user-type')`)
- Empty stub controller.

### Infrastructure & Supporting Modules (No HTTP Controllers)
- **ApiLoggerModule** (`@Global()`): Registers `ApiLoggerInterceptor` (`APP_INTERCEPTOR`) for inbound HTTP logging and `setupAxiosLogging` on global `axios` for outbound HTTP logging into `logs` table (`INBOUND_API` / `OUTBOUND_API`), masking sensitive keys/headers.
- **ChatSessionModule**: `ChatSessionService` caches WhatsApp customer + active chat activity sessions in Redis (`wa_session:<digits>`, `wa_activity_key:<activityId>` reverse index, 3600s TTL) and invalidates on status/assignment changes.
- **ChatStreamModule**: `ChatStreamService` manages an RxJS `Subject` for real-time per-`activityId` SSE events paired with a 25s `heartbeat` stream.
- **WhatsAppModule**: `WhatsAppService` handles outbound Meta Cloud API text messages (with keep-alive HTTPS agent & retries) and `escalateToHumanAgents`.
- **EmailSendModule**: Nodemailer Gmail transporter (`sendEmail`, `sendAgentHandoffAlert`, `sendPasswordResetOtpEmail`, `sendTemporaryPasswordEmail`) + Kafka consumer (`onModuleInit`).
- **DatabaseModule**, **RedisModule**, **KafkaModule**.

---

## 5. Database Models (`src/models/`, `schema: 'dbo'`, `timestamps: false`)

### Identity & Access
- `UserModel` (`dbo.Users`): `Id` (UUID PK), `Name`, `Email`, `Password`, `User_Type` (e.g. `admin`, `agent`), `Phone_Number`, `WhatsApp_Id`, `User_Id`, `Token_Version` (int, default `1`), audit fields (`Created_By/At`, `Updated_By/At`, `Approved_By/At`). `HasMany(ChatActivityModel)`.
- `UserTempModel` (`dbo.User_Temp`): Maker-checker staging table with `Target_User_Id`, `Action_Type` (`CREATE`/`UPDATE`/`DELETE`), `Status` (`PENDING`/`APPROVED`/`REJECTED`), `Remarks`, user fields, and audit fields.
- `UserOtpModel` (`dbo.User_OTP`): `Id` (UUID PK), `User_Id`, `Email`, `Otp_Hash`, `Type` (`PASSWORD_RESET`), `Attempts`, `Is_Used`, `Expires_At`, `Created_At`, `Updated_At`.
- `UserTypeModel` (`dbo.User_Type`): `Id` (auto-inc int PK), `Name`.

### Messaging & Customers
- `CustomerModel` (`dbo.Customer`): `Id` (UUID PK), `Phone_Number`, `WhatsApp_Id`, `Name`. `HasMany(ChatActivityModel)`.
- `ChatActivityModel` (`dbo.Chat_Activity`): `Activity_Id` (UUID PK), `Customer_Id`, `Agent_Id`, `Status` (`0=WAITING`, `1=RESOLVED`, `2=AI_ACTIVE`, `3=HUMAN_ACTIVE`), `Priority` (`1=LOW`, `2=MEDIUM`, `3=HIGH`, `4=URGENT`), `Started_At`, `Human_Takeover_At`. `HasMany(ChatModel)`, `HasOne(CustomerModel)`, `HasOne(UserModel)`.
- `ChatModel` (`dbo.Chats`): `Id` (UUID PK), `Activity_Id`, `From`, `To`, `Timestamp`, `Type`, `Content`, `Message_Id`, `User_type` (`customer`, `bot`, etc.).

### Notifications & Logging
- `PushSubscriptionModel` (`dbo.Push_Subscriptions`): `Id` (UUID PK), `User_Id`, `Endpoint` (unique), `P256dh`, `Auth`, `User_Agent`, `Is_Active`, `Created_At`, `Updated_At`.
- `LogModel` (`logs`, no `dbo` schema): `id` (BIGINT auto-inc PK), `level`, `message`, `createdAt`, `appname`, `transactionid`.

---

## 6. Request Lifecycle, Auth, Error Handling & Async Flows

1. **Middleware & CORS**: `app.enableCors({ origin: true, credentials: true })` in `src/main.ts`; `localize` (`i18n-2` from `Accept-Language`: `en`/`bn`) + `LoggerMiddleware` (logs request body with password filtering and route/status on `finish`).
2. **Global Pipes**: `ValidateInputPipe` (`src/middleware/validate.ts`) transforms `class-validator` errors into `UnprocessableEntityException`.
3. **Interceptors & Filters** (`src/helpers/interceptor.ts` via `AppModule`):
   - `ApiLoggerInterceptor` (`ApiLoggerModule`): Logs inbound requests/responses to `logs` table asynchronously.
   - `TimeoutInterceptor`: 50,000 ms request timeout (`RequestTimeoutException`); bypassed for `@Sse()` handlers (`__sse__` metadata).
   - `TransformInterceptor`: Wraps handler return values in `{ issuccess: true, statusCode: 200, payload, message }` (uses `data.res_message` if present); bypassed for `@Sse()` handlers (`__sse__` metadata).
   - `ErrorsInterceptor`: Normalizes `UnprocessableEntityException` (422), `NotFoundException` (404), `UnauthorizedException` (401), `BadRequestException` (400), `ForbiddenException` (403), and fallback `InternalServerErrorException` (500) using `src/helpers/responseHelper.ts`.
   - `HttpExceptionFilter`: Catches `NotFoundException` and returns `NOT_FOUND` payload.
4. **Auth Patterns**:
   - `JwtAuthGuard` (`jwt` strategy): Stateless Bearer token verification using `JWTKEY`.
   - `JwtAdminAuthGuard`: Requires `user.user_type` / `User_Type` === `'admin'` (case-insensitive).
   - `JwtRefreshAuthGuard` (`jwt-refresh` strategy): Extracts `refresh_token` from request body, verifies with `REFRESH_KEY`, and checks `UserModel.Token_Version` in DB.
   - `AuthModuleGuard` / `SkipModuleGuard` (`skipModule`): Header `module` check against `AUTH_MODULE` (currently commented out globally in `main.ts`, available per-route).
5. **WhatsApp Async, Caching, SSE & Handoff Flow** (`ChatActivityService.processWhatsAppTextMessage`):
   - Webhook returns `200 OK` immediately and processes messages in background.
   - Resolves/upserts `CustomerModel` and `ChatActivityModel` via `ChatSessionService` (Redis cache `wa_session:` / `wa_activity_key:`, 3600s TTL) and saves inbound `ChatModel`.
   - Emits real-time SSE events via `ChatStreamService.emitChatEvent` to subscribers on `GET /nbapi/chat-activity/v1/stream/:id`.
   - Skips bot if `msg.isEcho` (`smb_message_echoes`).
   - If `Status === HUMAN_ACTIVE`, sends background Web Push to assigned agent(s).
   - Calls external ChatBot API using Redis-cached Bearer token (`CHATBOT_ACCESS_TOKEN`, 1-day TTL, in-memory fallback).
   - If `botResponse.human_support === true` or WhatsApp send fails after 3 retries (500ms * attempt backoff), calls `WhatsAppService.escalateToHumanAgents`: sets `Status = HUMAN_ACTIVE`, `Human_Takeover_At = now`, invalidates session cache, emails all agents via `EmailSendService.sendAgentHandoffAlert`, and sends Web Push via `WebPushService.sendPushNotificationToAgents` (deactivating 404/410 subscriptions).
6. **Kafka & Presence**:
   - `EmailSendService.onModuleInit` starts a Kafka consumer on `KAFKA_CONSUMER_TOPIC` (`KAFKA_GROUP_ID`).
   - `DashboardService.agentPresenceMap` tracks agent heartbeats in-memory (not persisted across restarts/instances).

---

## 7. Environment Variables (Names & Purposes Only)

- **App / Server**: `NODE_ENV`, `PORT`, `SSL`, `SERVICE_NAME`, `IS_CRD_PLAIN` (when `'true'`, reads DB/Kafka/JWT/AuthModule env vars as plaintext instead of AES-256-GCM decrypting via `src/helpers/cipher.ts`)
- **Database**: `DB_DIALECT` (`mssql`/`pg`), `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME_DEVELOPMENT`, `DB_NAME_TEST`, `DB_NAME_PRODUCTION`, `DB_USE_UTC`, `DB_TIMEZONE`
- **Auth & Security**: `JWTKEY`, `TOKEN_EXPIRATION`, `REFRESH_KEY`, `REFRESH_TOKEN_EXPIRATION`, `AUTH_MODULE`
- **Redis**: `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASS`
- **Kafka**: `KAFKA_BROKERS`, `KAFKA_GROUP_ID`, `KAFKA_CONSUMER_TOPIC`, `KAFKA_PRODUCER_TOPIC`
- **WhatsApp Cloud API**: `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_TOKEN` (fallback), `WHATSAPP_API_VERSION`, `WHATSAPP_API_URL`
- **External ChatBot & Integrations**: `CHATBOT_BASE_URL`, `CALL_BOT_API_URL`, `CALL_BOT_API_KEY`, `CHATBOT_USERNAME`, `CHATBOT_PASSWORD`, `kaios_integration_service_base_url`, `kaios_header_module_key`
- **Email & Web Push**: `ALERT_EMAIL_FROM`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`

---

## 8. Build, Test & Deployment Commands

```bash
pnpm run start:dev       # Watch mode development server
pnpm run build           # Clean dist/ and compile NestJS app
pnpm run start:prod      # Run compiled dist/main
pnpm test                # Run Jest unit tests (*.spec.ts in src/)
pnpm run test:watch      # Jest watch mode
pnpm run test:cov        # Jest coverage report
pnpm run test:e2e        # E2E tests (test/jest-e2e.json)
pnpm run lint            # ESLint with --fix
pnpm run format          # Prettier write
pnpm run test:push-client # Run standalone push test client (test-client/server.js)
```

**Docker**: Multi-stage `Dockerfile` (`node:24`) builds `dist/` and runs `CMD ["node", "dist/main"]` with `.env`, `ssl/`, and `locales/` copied into `/nestjs_core`.
