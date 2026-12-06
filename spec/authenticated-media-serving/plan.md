# Plan: Authenticated Media Serving (`Option 1`)

Serve inbound WhatsApp **images** and **audio** directly from this NestJS service behind JWT authentication and chat-level RBAC, replacing the need for a public MinIO bucket.

---

## 1. Route Design (Compatible with Existing `Media_Url` File Slugs)

`dbo.Chats.Media_Url` already stores the relative file slug `{activityId}/{messageId}.{ext}`.

- **Endpoint**: `GET /nbapi/chat-activity/v1/media/:activityId/:fileName`
- **Base URL**: Set `MEDIA_BASE_URL` (falling back to `MINIO_MEDIA_BASE_URL` for backwards compatibility) to `<api-origin>/nbapi/chat-activity/v1/media`.
- **Frontend Usage**:
  - `getChatList` and `getChatDetails` already return `media_base_url` at the top level.
  - The frontend renders `<img src={`${media_base_url}/${msg.Media_Url}?token=${jwt}`} />` and `<audio src={`${media_base_url}/${msg.Media_Url}?token=${jwt}`} controls />` (or fetches with `Authorization: Bearer <jwt>`).

---

## 2. Authentication & RBAC

1. **Shared JWT Verification Helper** ([chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts)):
   - Extract the token-verification logic currently in `streamChat` into a private helper `verifyRequestToken(authHeader?: string, queryToken?: string): Promise<any>`:
     - Reads `Authorization: Bearer <token>` or `?token=<jwt>`.
     - Verifies signature/expiry via `this.jwtService.verifyAsync(token)`.
     - Enforces single-session check via `this.authService.isSessionActive(userId, user.session_id)`.
   - Reuse this helper in both `streamChat` and `getMediaFile`.

2. **RBAC & File Lookup** ([chat-activity.service.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.service.ts)):
   - Add `getMediaFilePath(activityId: string, fileName: string, currentUser: any)`:
     - Enforce access control using `getChatDetails(activityId, currentUser)` (only `admin` or the assigned `agent` when `Status === 3`).
     - Sanitize `activityId` and `fileName` (`replace(/[^a-zA-Z0-9._-]/g, '_')`) and resolve `path.resolve(mediaDir, safeActivityId, safeFileName)`.
     - Verify the resolved path starts with `path.resolve(mediaDir) + path.sep` to prevent path traversal.
     - Verify the file exists on disk (`fs.promises.access`); throw `NotFoundException` if missing.
     - Optionally look up `ChatModel` by `{ Activity_Id: activityId, Media_Url: `${safeActivityId}/${safeFileName}` }` to retrieve `Media_Mime_Type`.
     - Return `{ filePath, mimeType }`.

---

## 3. Streaming Response & Audio Range Support

- In [chat-activity.controller.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.controller.ts):
  - Decorate with `@UseGuards(skipModule)` (no custom `Module` header required for browser `<img>`/`<audio>` tags) and `@Get('v1/media/:activityId/:fileName')`.
  - Inject `@Res() res: Response`. Using `@Res()` bypasses `TransformInterceptor` so raw binary bytes are streamed.
  - Set `Content-Type` from `mimeType` (if available) and `Content-Disposition: inline`.
  - Call `res.sendFile(filePath)`, which natively handles `Accept-Ranges: bytes` and HTTP `206 Partial Content` for HTML5 `<audio>` seeking/scrubbing.
- Add Swagger decorator `ApiGetMediaDoc()` in [chat-activity.swagger.ts](file:///home/user/intesar/nec_bot/src/modules/chat-activity/chat-activity.swagger.ts).

---

## 4. Environment Configuration

- Support `MEDIA_BASE_URL` (with `MINIO_MEDIA_BASE_URL` fallback) in `ChatActivityService.getMediaBaseUrl()` and `WhatsAppService.downloadMedia()`.
- Update `.env` so `MEDIA_BASE_URL` points to `/nbapi/chat-activity/v1/media` (or full API base URL).

---

## 5. Verification Plan

- **Unit Tests**:
  - `chat-activity.service.spec.ts`: test `getMediaFilePath` (admin access, assigned agent access, unassigned agent `ForbiddenException`, path-traversal rejection, missing file `NotFoundException`).
  - `chat-activity.controller.spec.ts`: test `getMediaFile` JWT verification (Bearer header & `?token=`), single-session rejection, and `res.sendFile` invocation.
- **Build & Test**: Run `npx jest` on chat-activity specs and `npm run build`.
