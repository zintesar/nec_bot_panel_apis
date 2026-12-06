# Task List: Authenticated Media Serving (`Option 1`)

- [x] Extract `verifyRequestToken(authHeader, queryToken)` helper in `src/modules/chat-activity/chat-activity.controller.ts` and reuse in `streamChat`
- [x] Add `MEDIA_BASE_URL` support (with `MINIO_MEDIA_BASE_URL` fallback) in `ChatActivityService.getMediaBaseUrl()` and `WhatsAppService.downloadMedia()`
- [x] Implement `ChatActivityService.getMediaFilePath(activityId, fileName, currentUser)` with RBAC, path-traversal guard, MIME lookup, and file existence check
- [x] Add `GET /nbapi/chat-activity/v1/media/:activityId/:fileName` in `src/modules/chat-activity/chat-activity.controller.ts` using `res.sendFile` for image & audio (`Range`) streaming
- [x] Add `ApiGetMediaDoc()` Swagger decorator in `src/modules/chat-activity/chat-activity.swagger.ts`
- [x] Update `.env` with `MEDIA_BASE_URL`
- [x] Add unit tests in `chat-activity.service.spec.ts` and `chat-activity.controller.spec.ts`
- [x] Run unit tests and `npm run build` to verify
