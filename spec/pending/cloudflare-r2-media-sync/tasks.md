# Task List: Cloudflare R2 Media Sync & Local TTL Cleanup

## 1. Dependencies & Module Setup
- [ ] Install `@aws-sdk/client-s3` in `package.json`
- [ ] Document `R2_ENABLED`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_UPLOAD_TYPES`, `R2_BACKFILL_ON_STARTUP`, `WHATSAPP_MEDIA_LOCAL_TTL_HOURS`, and `WHATSAPP_MEDIA_CLEANUP_INTERVAL_MINUTES` in `.env.example` / config

## 2. R2 Storage Service
- [ ] Create `R2StorageModule` and `R2StorageService` in `src/modules/storage/` (`isEnabled`, `shouldUploadMimeType`, `uploadBuffer`, `objectExists`, `getObject`)
- [ ] Import `R2StorageModule` into `WhatsAppModule` and `ChatActivityModule`

## 3. Inbound Dual-Write Upload
- [ ] Inject `R2StorageService` into `WhatsAppService` (`src/modules/whatsapp/whatsapp.service.ts`) and upload a copy to R2 in `downloadMedia` when `R2_ENABLED=true` with defensive `try/catch`

## 4. Catch-Up Backfill & Scheduled Local Cleanup
- [ ] Create `MediaR2SyncService` (`src/modules/storage/media-r2-sync.service.ts`) with `OnModuleInit` / `OnModuleDestroy` interval driven by `R2_ENABLED`, `R2_BACKFILL_ON_STARTUP`, `WHATSAPP_MEDIA_LOCAL_TTL_HOURS`, and `WHATSAPP_MEDIA_CLEANUP_INTERVAL_MINUTES`
- [ ] Implement catch-up backfill to scan `WHATSAPP_MEDIA_DIR` and upload any local files missing in R2 (intercepted while `R2_ENABLED=false` or missed during R2 errors)
- [ ] Enforce `r2StorageService.objectExists(relativeKey)` safety guard before deleting expired local files and prune empty `<activityId>` directories

## 5. R2 Fallback Serving
- [ ] Update `ChatActivityService` (`src/modules/chat-activity/chat-activity.service.ts`) to fall back to `R2StorageService.getObject` when a local file has been deleted after TTL
- [ ] Update `MediaController.getMediaFile` (`src/modules/chat-activity/media.controller.ts`) to stream R2 `Readable` responses alongside local `res.sendFile`

## 6. Verification
- [ ] Add unit tests for `R2StorageService` (`R2_ENABLED` toggle, commands) and `MediaR2SyncService` (disabled skip, catch-up backfill, TTL cleanup + safety guard)
- [ ] Add unit tests in `whatsapp.service.spec.ts` (R2 dual-write + disabled skip + failure tolerance) and `chat-activity.service.spec.ts` (R2 fallback read)
- [ ] Run `npm test` and `npm run build` to verify
