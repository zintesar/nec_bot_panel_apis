# Task List: Single-Session Enforcement per User (Redis + Last-Login-Wins)

- [x] Import `RedisModule` into `AuthModule` in `src/modules/auth/auth.module.ts`
- [x] Inject `@Optional() @Inject(REDIS_CONNECTION)` in `AuthService` (`src/modules/auth/auth.service.ts`)
- [x] Add `AUTH_SESSION_PREFIX` (`auth_session:`), `isSessionActive(userId, sessionId)`, and `revokeRedisSession(userId)` helpers in `AuthService`
- [x] Update `AuthService.login`, `generateAccessToken`, and `generateRefreshToken` to share a `session_id` and store it in Redis with `REFRESH_TOKEN_EXPIRATION` TTL
- [x] Call `revokeRedisSession` in `logout`, `changePassword`, `adminChangeAgentPassword`, and `verifyOtpAndGenerateTemporaryPassword`
- [x] Update `JwtStrategy.validate` (`src/modules/auth/jwt.strategy.ts`) to reject tokens whose `session_id` does not match Redis
- [x] Update `RefreshTokenStrategy.validate` (`src/modules/auth/jwt-refresh.strategy.ts`) to also verify `session_id` against Redis
- [x] Update `ChatActivityController.streamChat` (`src/modules/chat-activity/chat-activity.controller.ts`) to check `isSessionActive` on SSE JWT verification
- [x] Add unit tests in `auth.service.spec.ts` (single-session overwrite, mismatch rejection, logout/password-change Redis cleanup, Redis-unavailable fallback)
- [x] Run `npm test` and `npm run build` to verify
