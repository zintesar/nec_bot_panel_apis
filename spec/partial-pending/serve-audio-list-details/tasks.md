# Task List: Serve Audio on Chat List & Chat Details

- [ ] Add extension-based audio MIME type fallback (`.ogg`, `.opus`, `.mp3`, `.m4a`, `.aac`, `.amr`, `.wav`) in `ChatActivityService.getMediaFilePath`
- [ ] Add `Cache-Control: private, max-age=3600` header in `MediaController.getMediaFile`
- [ ] Ensure CORS `exposedHeaders` in `src/main.ts` includes `Content-Range`, `Accept-Ranges`, and `Content-Length`
- [x] Confirm Option A (strict RBAC via `getChatDetails`: only `admin` or assigned `agent` in `HUMAN_ACTIVE`) for `getMediaFilePath`
- [ ] Add unit tests in `chat-activity.service.spec.ts` for `getChatList` audio preview, `getChatDetails` audio transcript, and `getMediaFilePath` MIME fallback
- [ ] Run `npm test` and `npm run build` to verify
