# Plan: Bot Login Token Caching in Redis (1-Day TTL)

Save the external ChatBot Bearer token in Redis for 1 day (`86400` seconds) during `botLogin`, and retrieve it from Redis before calling the external ChatBot chat API (`callBotApi`).

---

## Architecture & Design Decisions

1. **Redis Key & TTL**:
   - Key: `CHATBOT_REDIS_TOKEN_KEY = 'CHATBOT_ACCESS_TOKEN'`
   - TTL: `CHATBOT_TOKEN_TTL_SECONDS = 86400` (24 hours / 1 day)
   - Injected via `@Optional() @Inject(REDIS_CONNECTION) private readonly redisClient?: any` in `ChatBotService` (`src/modules/chat-activity/chat-bot.service.ts`), keeping `ChatBotService.tokenCache` in-memory as a fallback when Redis is unavailable.
2. **Saving Token (`ChatBotService.botLogin`)**:
   - Supports passing a pre-obtained token directly (`credentials.token` via `BotLoginDto`) or authenticating against the external `/auth/login` endpoint.
   - Stores `{ token, token_type, expires_at }` in Redis with `EX = 86400` (and updates `ChatBotService.tokenCache`).
3. **Pulling Token (`ChatBotService.getValidToken` & `callBotApi`)**:
   - `getValidToken()` checks Redis first (`getCachedTokenFromRedis()`), then in-memory `tokenCache`, and only calls `botLogin()` if no valid cached token exists.
   - `callBotApi()` attaches the retrieved `Bearer` token to outbound `POST /chat` requests.
4. **401 Token Eviction & Retry**:
   - If the external ChatBot API responds with HTTP `401`, `callBotApi()` deletes `CHATBOT_ACCESS_TOKEN` from Redis, clears `tokenCache`, calls `botLogin()` for a fresh token, and retries the request once (`_isRetry: true`).

---

## Files Created / Modified

- `src/modules/chat-activity/chat-activity.module.ts` — imported `RedisModule`
- `src/modules/chat-activity/chat-bot.service.ts` — injected `REDIS_CONNECTION`, added `CHATBOT_REDIS_TOKEN_KEY`, `CHATBOT_TOKEN_TTL_SECONDS`, `getCachedTokenFromRedis()`, Redis save in `botLogin()`, Redis lookup in `getValidToken()`, and 401 eviction/retry in `callBotApi()`
- `src/dto/auth.dto.ts` — added optional `token?: string` to `BotLoginDto`
- `src/modules/chat-activity/chat-bot.service.spec.ts` — added 10 unit tests covering Redis save, Redis read, fallback, and 401 retry

---

## Edge Cases

- **Redis Unavailable**: `@Optional()` injection + `try/catch` around Redis `get`/`set`/`del` ensures the service falls back to `ChatBotService.tokenCache` and still works without crashing.
- **Raw String vs JSON in Redis**: `getCachedTokenFromRedis()` handles both JSON `{ token, token_type }` and raw string tokens.
- **Infinite 401 Loop Prevention**: `_isRetry` guard limits re-authentication retries to 1 attempt per `callBotApi` call.

---

## Verification Plan

- **Unit Tests**: Run `npx jest src/modules/chat-activity/chat-bot.service.spec.ts` (10 tests) and `npx jest src/modules/chat-activity/chat-activity.service.spec.ts`.
- **Build**: Run `npm run build` and verify zero errors.
