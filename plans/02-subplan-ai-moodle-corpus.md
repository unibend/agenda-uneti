# Sub-Plan 2: TypeScript UNETI Moodle Port, Multi-Provider AI & Backup Migration

> **Execution Order**: Run **second** (2 of 3), immediately after Sub-Plan 1. Ports the attached Python UNETI Moodle engine to pure TypeScript, builds the user-keyed multi-provider AI & Groq STT pipeline, implements GridFS media storage, and delivers legacy v1.0 `.zip`/`.json` import + v2 export APIs.

---

## 1. Objectives & Deliverables

1. Port the attached Python `Verificador de Notas UNETI v4` Moodle sync logic (`auth.py`, `models.py`, `diff_engine.py`, `moodle_client.py`, `sync_service.py`) into pure Node.js TypeScript.
2. Implement manual-trigger UNETI Moodle login, sync, diff tracking, unlink, and optional mock transport routes backed by MongoDB.
3. Implement a multi-provider AI service using each user's decrypted keys:
   - **Google AI Studio** (`@google/genai`) as the default provider.
   - **Custom OpenAI-compatible** provider (`baseUrl`, `apiKey`, `model`) with SSRF protection.
   - **Groq Whisper STT** (`/openai/v1/audio/transcriptions`) as an alternative to Gemini transcription.
4. Upgrade `/api/ask-corpus` to accept multi-select `selectedCourseIds: string[]` (for the checkbox selector) and include synced Moodle courses/grades/events in the grounded context.
5. Implement GridFS media upload/streaming (`/api/media/:fileId`) and full **Legacy v1.0 `.zip`/`.json` Import** + **V2 Backup Export** endpoints.

---

## 2. Python-to-TypeScript Moodle Port Specification

Mapping the attached Python files cleanly into server TypeScript modules:

1. **Moodle Models & Validation (`moodleTypes.ts` — ported from `models_2f3b81fa.py`)**:
   - Port `validateCredentials(username, password)` (trimming, length bounds 3–100 / 6–200, safe character regex, weak password & injection pattern checks).
   - Port `classifyEventBucket(dueAt, submissionStatus, now)` returning `'overdue' | 'due_soon' | 'this_week' | 'upcoming' | 'submitted' | 'no_date'`.
   - Define `MoodleCourse`, `MoodleGradeItem`, `MoodleUpcomingEvent`, `MoodleChangeEvent`, `MoodleRawApiDump`, `MoodleSyncResult`, and `buildCourseSummaries()`.
2. **Moodle Transport (`moodleClient.ts` — ported from `moodle_client_19b86211.py`)**:
   - Typed errors: `MoodleError`, `MoodleAuthError`, `MoodleNetworkError`, `SyncCancelledError`.
   - Async sliding-window `RateLimiter` (60 calls/min + small random jitter + `AbortSignal` support).
   - `LiveMoodleClient` using Node `fetch`:
     - `login(username, password)`: `POST ${baseUrl}/login/token.php` with `service: 'moodle_mobile_app'` and mobile User-Agent header; redacts `token` / `privatetoken` from raw diagnostic dumps.
     - `_callWs(token, wsfunction, params)`: `POST ${baseUrl}/webservice/rest/server.php` with `wstoken`, `wsfunction`, `moodlewsrestformat=json`, and indexed array flattening (`courseids[0]`, `courseids[1]`, etc.).
     - Full 15-method Moodle API coverage:
       - `getSiteInfo`, `getEnrolledCourses`, `getCourseGrades`
       - `getAssignments`, `getAssignmentSubmissionStatus`, `getQuizzes`
       - `getCalendarEvents`, `getCalendarUpcomingView`, `getCourseContents`
       - `getActivitiesCompletionStatus`, `getCourseBlocks`
       - `getGlossaries`, `getForums`, `getWorkshops`, `getLessons`
    - `MockMoodleClient`: Deterministic simulator with optional step progression for testing/demo mode without touching UNETI servers.
    - Locked Campus Endpoint: Strictly fixed to `https://www.uneti.edu.ve/campus` (`LOCKED_UNETI_CAMPUS_URL`) — non-editable in both UI and server API.
3. **Diff Engine (`moodleDiffEngine.ts` — ported from `diff_engine_6f457e04.py`)**:
   - Port `diffSnapshots(currentCourses, previousCourses, currentGrades, previousGrades, currentEvents, previousEvents, isInitial)` detecting all 12 change categories internally.
4. **Sync Orchestrator (`moodleSyncService.ts` — ported from `sync_service_6e11463d.py`)**:
   - Port `extractCourseChannelInfo(blocksPayload)` to discover Telegram (`t.me`), WhatsApp, Discord, Google Meet, Zoom, and Teams links embedded inside Moodle HTML course blocks.
   - Port `extractModuleDueFromContents(mod)` and `normalizeEvents(...)` deduplicating assignments, quizzes, glossaries, forums, workshops, lessons, course contents, and calendar events by canonical `event_uid` and `cmid`.
   - Port concurrency-limited parallel execution (pool of 5 concurrent tasks) and atomic persistence of the new snapshot + `pendingRegeneration: true` flag into MongoDB scoped by `userId`.
5. **Moodle API Endpoints**:
   - `POST /api/moodle/connect` — Validates credentials, logs into `https://www.uneti.edu.ve/campus` to obtain `wstoken`, encrypts and stores `wstoken` + `moodleUsername` + locked `moodleBaseUrl` in `user_configs` (never stores password!).
   - `POST /api/moodle/sync` — Manual sync trigger. Decrypts user's `wstoken`, runs `MoodleSyncService`, saves snapshot to MongoDB, and marks `pendingRegeneration: true` so report synthesis reflects the latest Moodle data. Supports `{ useMock: boolean }`.
   - `DELETE /api/moodle/disconnect` — Clears encrypted `wstoken` and optionally clears cached Moodle snapshot.
   - `GET /api/moodle/status` — Returns connection status, username, last sync timestamp, courses, grades, and events for workspace synthesis.

---

## 3. Multi-Provider AI & Groq STT Engine

Create `src/server/ai/aiProviderService.ts` routing all AI calls through the authenticated user's decrypted configuration:

1. **Google AI Studio (Default Provider)**:
   - Uses `@google/genai` instantiated per request with the user's decrypted Gemini key (`new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } })`).
   - Supports `gemini-4-hydrogen` (default), `gemini-4-neon`, `gemini-3.5-flash-lite`, or custom user model string.
   - Transcription uses `gemini-3.5-transcribe` (`apiVersion: 'v1beta'`) with `gemini-4-hydrogen` multimodal fallback.
   - PDF analysis uses native multimodal `inlineData` (`application/pdf`).
2. **Custom OpenAI-Compatible Provider**:
   - Validates `baseUrl` against SSRF rules (`https:` only in production, blocking private/loopback/metadata IPs).
   - Calls `${baseUrl}/chat/completions` with `Authorization: Bearer ${decryptedKey}`, `response_format: { type: 'json_object' }` (with resilient JSON-block parsing fallback if a third-party endpoint omits strict JSON mode).
   - For PDF analysis when using an OpenAI-compatible model, the client prepares and extracts selectable PDF text in the browser (`pdfjs-dist` via `src/lib/pdfExtractor.ts`) before sending `extractedText` to `/api/analyze-pdf`.
3. **Groq STT Provider**:
   - When the user selects **Groq** for audio transcription, sends `multipart/form-data` (`file`, `model: 'whisper-large-v3-turbo'` or user-selected Groq Whisper model, `language: 'es'`) to `https://api.groq.com/openai/v1/audio/transcriptions` using their decrypted Groq API key.
4. **Updated AI Endpoints** (all require verified Firebase user + user-configured key unless `ALLOW_HOST_GEMINI_FALLBACK=true`, returning clear Spanish error messages pointing to `Configuración → Conexiones y Datos`):
   - `POST /api/transcribe` — Supports GridFS `audioId` or uploaded audio file; routes to Gemini, Groq STT, or OpenAI-compatible audio; updates MongoDB `audios` record.
   - `POST /api/analyze-pdf` — Stores PDF binary in GridFS, runs Gemini multimodal or browser-extracted OpenAI-compatible analysis, saves `StoredPdfRecord` in MongoDB.
   - `POST /api/analyze-export` — Parses uploaded Telegram JSON (`result.json`), analyzes via active AI provider, stores/replaces `StoredChatRecord` in MongoDB.
   - `POST /api/regenerate-report` — Synthesizes **all** user chats, audio transcripts, PDFs, **and synced UNETI Moodle courses/events/grades** stored in MongoDB into a new versioned `AcademicReportState`.
   - `POST /api/ask-corpus` — Accepts `selectedCourseIds: string[]` (supporting `'general'` for general PDFs and `'moodle'` or specific course IDs), loads matching records directly from MongoDB (or optional client-supplied delta), and returns grounded Spanish answers with exact citations.

---

## 4. GridFS Media Streaming & Legacy v1.0 / V2 Backup Migration

- **Media Streaming (`GET /api/media/:fileId`)**:
  - Verifies Firebase ID token (via `Authorization: Bearer` header fetched with `blob` URLs on client, or short-lived signed media token if `<audio>`/`<iframe>` needs direct URL access), checks `metadata.userId === req.user.uid`, and streams audio/PDF bytes directly from GridFS with proper `Content-Type` and `Range` support for `<audio>` scrubbing.
- **Upload & Delete Endpoints**:
  - `POST /api/data/chats`, `DELETE /api/data/chats/:id`
  - `POST /api/data/audios`, `DELETE /api/data/audios/:id` (cleans up GridFS file)
  - `POST /api/data/pdfs`, `DELETE /api/data/pdfs/:id` (cleans up GridFS file)
  - `PUT /api/data/completion` (persists `completionMap` in MongoDB)
  - `PUT /api/data/threads`, `DELETE /api/data/threads/:id`
- **Legacy v1.0 & V2 Backup Import (`POST /api/backup/import`)**:
  - Accepts multipart `.zip` (v1.0 `exportFullBackupZip()` format containing `backup.json` + `media/audios/*` + `media/pdfs/*`) OR `.json` (`DatabaseBackupPayload` v1 or v2) with `mode: 'replace' | 'merge'` selected by the user.
  - Unpacks media binaries from `media/audios/*` and `media/pdfs/*` (or `audioDataUrl`/`pdfDataUrl`), writes them into MongoDB GridFS scoped to `userId`, replaces `audioUrl`/`pdfUrl` with `/api/media/<gridFsId>`, and replaces or merges `chats`, `audios`, `pdfs`, `reportState`, `completionMap`, `chatThreads`, and `pendingRegeneration` into MongoDB.
- **Backup Export (`GET /api/backup/export`)**:
  - Generates a self-contained V2 `.zip` archive (`uneti-v2-backup-YYYY-MM-DD.zip`) containing `backup.json` (`appVersion: "2.0.0"`, `schemaVersion: 2`) plus all GridFS audio and PDF binaries.

---

## 5. Verification Criteria for Sub-Plan 2

- Running `POST /api/moodle/sync` in mock mode (and against live UNETI credentials) fetches courses, grades, deadlines, and Telegram/WhatsApp course links, stores the snapshot in MongoDB, and generates accurate `ChangeEvent` diffs on subsequent syncs.
- AI endpoints work with a user-configured Google AI Studio key, a custom OpenAI-compatible endpoint, and a Groq STT key.
- Importing a V1.0 `.zip` backup restores all chats, transcripts, PDFs, report state, and playable/viewable GridFS media under the signed-in user's account.
- `/api/ask-corpus` filters accurately by `selectedCourseIds[]` checkboxes (all, subset, or empty validation).
