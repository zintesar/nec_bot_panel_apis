# Task List: Bot Login Token Caching in Redis (1-Day TTL)

- [x] Import `RedisModule` into `ChatActivityModule` (`src/modules/chat-activity/chat-activity.module.ts`)
- [x] Add optional `token?: string` property to `BotLoginDto` in `src/dto/auth.dto.ts`
- [x] Inject `@Optional() @Inject(REDIS_CONNECTION)` in `ChatBotService` (`src/modules/chat-activity/chat-bot.service.ts`)
- [x] Define `CHATBOT_REDIS_TOKEN_KEY` (`CHATBOT_ACCESS_TOKEN`) and `CHATBOT_TOKEN_TTL_SECONDS` (`86400`)
- [x] Update `ChatBotService.botLogin` to save the token in Redis with a 1-day (`86400`s) TTL and support direct `credentials.token`
- [x] Update `ChatBotService.getValidToken` to pull the token from Redis first before falling back to in-memory cache or `botLogin`
- [x] Update `ChatBotService.callBotApi` to evict the Redis token and retry once on HTTP `401`
- [x] Add 10 unit tests in `src/modules/chat-activity/chat-bot.service.spec.ts`
- [x] Run `npx jest src/modules/chat-activity/chat-bot.service.spec.ts` and `npm run build`
