# Plan: Single-Session Enforcement per User (Redis + Last-Login-Wins)

Enforce **1 active session per user** using Redis and a **last-login-wins** policy, while preserving `Token_Version` in `Users` as defense-in-depth for password resets, password changes, and admin revocations.

---

## Architecture

1. **Session Identifier (`session_id`)**:
   - On `AuthService.login(user)`, generate a single `sessionId` (UUID / `jti`) shared by both the newly issued `access_token` and `refresh_token`.
   - Store `sessionId` in Redis under `auth_session:<userId>` with TTL equal to `REFRESH_TOKEN_EXPIRATION` (parsed in seconds via `parseDurationToSeconds`).
2. **Last-Login-Wins**:
   - Calling `POST /nbapi/auth/v1/login` overwrites `auth_session:<userId>` in Redis with the new `sessionId`, immediately invalidating any previously issued access and refresh tokens for that user.
3. **Request Validation (`JwtStrategy` & `RefreshTokenStrategy`)**:
   - Both strategies verify that `payload.session_id` matches the value stored in Redis at `auth_session:<userId>`.
   - If the key is missing or `session_id` mismatches, throw `UnauthorizedException('Session expired or logged in from another device')`.
   - If Redis is unavailable (`!this.redisClient` or connection error), log a warning and fall back gracefully (or configure fail-closed if strict mode is desired).
4. **Logout & Password Changes**:
   - `AuthService.logout(userId)`: delete `auth_session:<userId>` from Redis **and** increment `UserModel.Token_Version`.
   - `AuthService.changePassword`, `adminChangeAgentPassword`, and `verifyOtpAndGenerateTemporaryPassword`: delete `auth_session:<targetUserId>` from Redis in addition to incrementing `Token_Version`, so active access tokens are revoked immediately rather than waiting for `TOKEN_EXPIRATION`.
5. **SSE Stream Endpoint (`ChatActivityController.streamChat`)**:
   - Because `GET /nbapi/chat-activity/v1/stream/:id` verifies the JWT manually via `jwtService.verifyAsync(token)` (outside `JwtAuthGuard`), also validate `payload.session_id` against Redis (via a shared `AuthService.isSessionActive(userId, sessionId)` helper) so stale SSE connections cannot be opened with a superseded token.

---

## Files to Modify
- `src/modules/auth/auth.module.ts`: import `RedisModule`.
- `src/modules/auth/auth.service.ts`:
  - Inject `@Optional() @Inject(REDIS_CONNECTION) private readonly redisClient?: any`.
  - Add `AUTH_SESSION_PREFIX = 'auth_session:'`.
  - Update `login`, `generateAccessToken`, `generateRefreshToken` to embed and store `session_id`.
  - Add `isSessionActive(userId, sessionId)` and `revokeRedisSession(userId)` helpers.
  - Call `revokeRedisSession` in `logout`, `changePassword`, `adminChangeAgentPassword`, and `verifyOtpAndGenerateTemporaryPassword`.
- `src/modules/auth/jwt.strategy.ts`: inject `REDIS_CONNECTION` (or `AuthService`) and validate `session_id` in `validate(payload)`.
- `src/modules/auth/jwt-refresh.strategy.ts`: inject `REDIS_CONNECTION` (or `AuthService`) and validate `session_id` alongside `Token_Version`.
- `src/modules/chat-activity/chat-activity.controller.ts`: validate `session_id` in `streamChat` using `AuthService.isSessionActive` (if `AuthService` is injected as `@Optional()`).

---

## Verification Plan
- **Unit Tests** (`auth.service.spec.ts`, `jwt.strategy.spec.ts` / `auth.controller.spec.ts`):
  - Verify `login` writes `auth_session:<userId>` to Redis with `session_id` matching both tokens.
  - Verify a second `login` overwrites `auth_session:<userId>`, causing the first token's `session_id` to fail `isSessionActive` / `JwtStrategy.validate`.
  - Verify `logout`, `changePassword`, and `adminChangeAgentPassword` delete `auth_session:<userId>` from Redis.
  - Verify graceful behavior when `redisClient` is unavailable.
- **Build & Test**: Run `npm test` and `npm run build`.
