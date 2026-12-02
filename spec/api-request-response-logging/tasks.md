# Task List: Inbound & Outbound API Call Logging (`logs` Table)

- [x] Add `LOG_REPOSITORY` constant in `src/config/constants.ts`
- [x] Update `@Table({ tableName: 'logs', timestamps: false })` in `src/models/logs.model.ts`
- [x] Create `apiLoggerProviders` in `src/modules/api-logger/api-logger.providers.ts`
- [x] Implement `ApiLoggerService` (`logInbound`, `logOutbound`, `maskData`, `maskHeaders`) in `src/modules/api-logger/api-logger.service.ts`
- [x] Implement `ApiLoggerInterceptor` in `src/modules/api-logger/api-logger.interceptor.ts`
- [x] Implement `setupAxiosLogging`, `findCallerFunctionFromStack`, and `resolveOutboundFunctionName` in `src/modules/api-logger/axios-logger.ts`
- [x] Create global `ApiLoggerModule` in `src/modules/api-logger/api-logger.module.ts` and register in `src/app.module.ts`
- [x] Add unit tests in `api-logger.service.spec.ts` (10), `api-logger.interceptor.spec.ts` (3), and `axios-logger.spec.ts` (10)
- [x] Run `npx jest src/modules/api-logger/`, `npx jest src/modules/chat-activity/`, and `npm run build`
