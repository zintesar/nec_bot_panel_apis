# Task List: Serve Audio on Chat List & Chat Details

- [x] Add extension-based audio MIME type fallback (`.ogg`, `.opus`, `.mp3`, `.m4a`, `.aac`, `.amr`, `.wav`) in `ChatActivityService.getMediaFilePath`
- [x] Add `Cache-Control: private, max-age=3600` header in `MediaController.getMediaFile`
- [x] Ensure CORS `exposedHeaders` in `src/main.ts` includes `Content-Range`, `Accept-Ranges`, and `Content-Length`
- [x] Confirm Option A (strict RBAC via `getChatDetails`: only `admin` or assigned `agent` in `HUMAN_ACTIVE`) for `getMediaFilePath`
- [x] Add unit tests in `chat-activity.service.spec.ts` for `getChatList` audio preview, `getChatDetails` audio transcript, and `getMediaFilePath` MIME fallback
- [ ] Run `npm test` and `npm run build` to verify (unit tests in `chat-activity.service.spec.ts` passed 34/34; full `npm run build` awaits `npm install @aws-sdk/client-s3` from `cloudflare-r2-media-sync`)
