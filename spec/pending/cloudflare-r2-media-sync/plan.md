# Plan: Cloudflare R2 Media Sync & Local TTL Cleanup

Save inbound WhatsApp media files (images initially, or all file types via config) to a **Cloudflare R2** bucket, allow toggling the process on/off via `.env`, automatically catch up and upload any local files received while disabled once re-enabled, and delete expired local copies from `WHATSAPP_MEDIA_DIR` after a configurable retention period in `.env`, with transparent R2 fallback streaming in `MediaController`.

---

## 1. Dependencies & Environment Configuration

1. **Package**: Install `@aws-sdk/client-s3` in `package.json` (Cloudflare R2 is S3-compatible).
2. **Environment Variables (`.env`)**:
   ```env
   R2_ENABLED=true                           # Master toggle ("true" enables R2 upload, backfill & TTL cleanup; "false" keeps local-only)
   R2_ACCOUNT_ID=<cloudflare-account-id>
   R2_ACCESS_KEY_ID=<r2-access-key-id>
   R2_SECRET_ACCESS_KEY=<r2-secret-access-key>
   R2_BUCKET_NAME=nec-bot-media
   R2_UPLOAD_TYPES=image                     # "image" or "all"
   R2_BACKFILL_ON_STARTUP=true               # Upload any local files missed while R2_ENABLED=false
   WHATSAPP_MEDIA_LOCAL_TTL_HOURS=24         # Delete local files older than N hours (0/unset disables deletion)
   WHATSAPP_MEDIA_CLEANUP_INTERVAL_MINUTES=60
   ```

---

## 2. Reusable `R2StorageModule` & `R2StorageService` (`src/modules/storage/`)

Create a dedicated storage module so any future file upload feature can reuse it:
- **`R2StorageService`** (`src/modules/storage/r2-storage.service.ts`):
  - Initializes `S3Client` with `region: 'auto'`, `endpoint: https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, and R2 credentials when `R2_ENABLED === 'true'`.
  - `isEnabled(): boolean` — returns `true` only when `R2_ENABLED === 'true'` and required credentials/bucket are present. When `false`, no R2 uploads or local TTL deletions occur.
  - `shouldUploadMimeType(mimeType?: string): boolean` — returns `true` for all types when `R2_UPLOAD_TYPES === 'all'`, or `mimeType?.toLowerCase().startsWith('image/')` when `R2_UPLOAD_TYPES === 'image'`.
  - `uploadBuffer(key: string, body: Buffer, contentType: string): Promise<void>` — sends `PutObjectCommand`.
  - `objectExists(key: string): Promise<boolean>` — sends `HeadObjectCommand` (returns `false` on 404).
  - `getObject(key: string): Promise<{ stream: Readable; contentType?: string; contentLength?: number }>` — sends `GetObjectCommand` for fallback streaming.

---

## 3. Dual-Write Copy in `WhatsAppService.downloadMedia` (`src/modules/whatsapp/whatsapp.service.ts`)

In `downloadMedia` (after Step E writes `buffer` to `${mediaDir}/${fileSlug}`):
- Always write to `WHATSAPP_MEDIA_DIR` first so local storage works identically whether `R2_ENABLED` is `true` or `false`.
- If `r2StorageService.isEnabled()` and `r2StorageService.shouldUploadMimeType(mimeType)`:
  - Call `await this.r2StorageService.uploadBuffer(fileSlug, buffer, mimeType || 'application/octet-stream')`.
  - Wrap in `try/catch` and log errors via `winstonLog.error` so an R2 outage never drops an incoming WhatsApp message (the missed file will be picked up by the catch-up sync).

---

## 4. Catch-Up Backfill & Scheduled Local Cleanup (`src/modules/storage/media-r2-sync.service.ts`)

Create `MediaR2SyncService` implementing `OnModuleInit` and `OnModuleDestroy`:

1. **Master Toggle Behavior (`R2_ENABLED`)**:
   - When `R2_ENABLED !== 'true'`: logs that R2 sync & local TTL cleanup are disabled; skips both catch-up uploads and local file deletion so all files intercepted while disabled stay safely on local disk.
   - When `R2_ENABLED === 'true'`:
     - On `onModuleInit()` (when `R2_BACKFILL_ON_STARTUP !== 'false'`), triggers a non-blocking background `syncAndCleanupLocalMedia()` run so any files intercepted while `R2_ENABLED=false` (or missed during an earlier R2 outage) are immediately uploaded to R2.
     - Schedules `setInterval` (`.unref()`ed) every `WHATSAPP_MEDIA_CLEANUP_INTERVAL_MINUTES` (default `60`) to repeat `syncAndCleanupLocalMedia()`.

2. **Sync + Cleanup Algorithm (`syncAndCleanupLocalMedia()`)**:
   - Guard against overlapping runs with an in-memory `isRunning` flag.
   - Recursively walks `WHATSAPP_MEDIA_DIR` (`./uploads/whatsapp-media`).
   - For each file:
     - Computes `relativeKey = path.relative(mediaDir, filePath).replace(/\\/g, '/')` and resolves its MIME type from file extension (e.g. `.jpg` -> `image/jpeg`, `.ogg` -> `audio/ogg`).
     - **Step A — Catch-Up Upload (for files missed while disabled)**:
       - If `r2StorageService.shouldUploadMimeType(mimeType)` and `!(await r2StorageService.objectExists(relativeKey))`:
         - Reads the local file and calls `r2StorageService.uploadBuffer(relativeKey, buffer, mimeType)`.
     - **Step B — Local TTL Cleanup (only after R2 backup is confirmed)**:
       - If `WHATSAPP_MEDIA_LOCAL_TTL_HOURS > 0` and `stat.mtimeMs < Date.now() - TTL_HOURS * 3600 * 1000`:
         - **Safety Guard**: Confirms `await r2StorageService.objectExists(relativeKey)` is `true` before calling `fs.promises.unlink(filePath)` (never deletes a local file if it isn't in R2).
         - Removes the parent `<activityId>` directory if empty.

---

## 5. Transparent R2 Fallback in `MediaController` (`src/modules/chat-activity/`)

Once local files are deleted after `WHATSAPP_MEDIA_LOCAL_TTL_HOURS`, older messages must still load in the dashboard:
- In [chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts), update `getMediaFilePath` (or add `getMediaResource`) to:
  1. Run the existing path-traversal and `getChatDetails` RBAC checks.
  2. Check local disk (`fs.promises.access(resolvedPath, fs.constants.R_OK)`).
  3. If local file is missing and `r2StorageService.isEnabled()`, fetch from R2 via `r2StorageService.getObject(`${safeActivityId}/${safeFileName}`)` and return `{ stream, mimeType, contentLength }`.
  4. If missing in both local disk and R2, throw `NotFoundException('Media file not found')`.
- In [media.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/media.controller.ts), stream R2 responses with `Content-Type`, `Content-Length`, `Content-Disposition: inline`, and `Cache-Control: private, max-age=3600` when `stream` is returned instead of `filePath`.

---

## 6. Verification Plan
- **Unit Tests**:
  - `r2-storage.service.spec.ts`: test `R2_ENABLED` toggle, `PutObjectCommand`, `HeadObjectCommand`, `GetObjectCommand`, and `R2_UPLOAD_TYPES` (`image` vs `all`).
  - `media-r2-sync.service.spec.ts`: test disabled mode (no uploads, no deletions), catch-up backfill of files created while disabled, TTL expiration deletion, and `objectExists` safety guard.
  - `whatsapp.service.spec.ts`: test dual-write to R2 when enabled, skip when disabled, and fault tolerance when R2 upload throws.
  - `chat-activity.service.spec.ts`: test `getMediaResource` serving from local disk first and falling back to R2 when local file is absent.
- **Build & Test**: Run `npm test` and `npm run build`.
