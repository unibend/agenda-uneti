# Sub-Plan 1: Infrastructure, Data Scrubbing, Firebase Auth & MongoDB Persistence

> **Execution Order**: Run **first** (1 of 3). Establishes a clean `V2.0.0` foundation with zero personal data, MongoDB + GridFS persistence, AES-256-GCM secret encryption, Firebase Authentication, server health check, and Render/GitHub/self-hosting deployment configuration.

---

## 1. Objectives & Deliverables

1. Scrub all personal v1.0 datasets, screenshots, audios, PDFs, and hardcoded report payloads so the repository is a 100% clean blank slate.
2. Bump application metadata, package version, and HTML titles to **V2.0.0**.
3. Provision and wire **Firebase Authentication** (Google Sign-In + Email/Password) on client and server.
4. Implement **MongoDB + GridFS** persistence scoped strictly per authenticated user (`userId`).
5. Implement server-side **AES-256-GCM encryption** for stored user AI API keys and Moodle tokens.
6. Add `/api/health` server ping endpoint and prepare Render + GitHub + self-hosting configuration (`render.yaml`, `.env.example`, `README.md`).

---

## 2. Step-by-Step Implementation Checklist

### Step 1: Scrub Personal Data & Bump to V2.0.0
- Remove all personal static assets and generated report artifacts:
  - Delete all files in `/public/assets/aistudio/` (personal Telegram JSONs, PDFs, MP3s, PNG/JPG screenshots, terminal logs, and the attached reference `.py` files once reviewed for Sub-Plan 2—or keep a sanitized note before Sub-Plan 2 completes; recommended: move/reference Python specs in Sub-Plan 2 and delete `/public/assets/aistudio/*` here).
  - Delete `/public/evidencias-evaluacion1/`, `/public/Grupo_15_Evaluacion1.html`, `/public/Grupo_15_Evaluacion1.pdf`, `/public/guia-mongodb-lubuntu-uneti.html`, `/public/guia-mongodb-parte2-equipo2.html`, `/public/instrucciones-companero-mongodb.html`, and `/scripts/generateEvaluacion1Report.ts`.
- Scrub `/src/data/academicReportData.ts`:
  - Replace `INITIAL_REPORT_STATE`, `VOICE_NOTES`, and `SEEDED_PDFS` with empty blank-slate factories (`createEmptyReportState()`), keeping only reusable TypeScript constants/helpers (status labels, empty stats structure, default reference date helper using current date).
- Scrub `/server.ts` v1 seed logic:
  - Remove `CORPUS_SPECS`, `buildSeedChats()`, `/api/seed-chats`, and `/api/exports` static asset readers.
- Update version to `2.0.0` in `package.json`, `metadata.json`, and `index.html`.
- Update `.gitignore` to ignore `.env`, `dist/`, `dist-server/`, `node_modules/`, and any local Mongo/cert dumps.

### Step 2: Dependencies & Environment Configuration
- Install required packages in a single batched `install_applet_package` call:
  - Runtime: `mongodb`, `firebase`, `firebase-admin`, `helmet`, `cors` (and `vite-plugin-pwa` in devDependencies or Sub-Plan 3).
- Update `.env.example` with clear, uncommented variable keys (no secret values):
  - `PORT=3000`
  - `MONGODB_URI=`
  - `MONGODB_DB_NAME=uneti_tracker_v2`
  - `ENCRYPTION_SECRET=` (32-byte hex/base64 secret for AES-256-GCM; server falls back cleanly or throws descriptive error in production if missing)
  - `FIREBASE_PROJECT_ID=`
  - `VITE_FIREBASE_API_KEY=`
  - `VITE_FIREBASE_AUTH_DOMAIN=`
  - `VITE_FIREBASE_PROJECT_ID=`
  - `VITE_FIREBASE_APP_ID=`
  - `APP_URL=`
  - Note: Also support `firebase-applet-config.json` automatically if provisioned inside AI Studio, while allowing `VITE_FIREBASE_*` env vars on Render and self-hosted setups!

### Step 3: MongoDB + GridFS Data Layer & AES-256-GCM Crypto
- Create server database module (`src/server/db/mongo.ts`):
  - Singleton `MongoClient` connection pool with graceful startup, health ping (`db.command({ ping: 1 })`), and GridFS bucket (`GridFSBucket` named `media`).
  - Create startup indexes scoped by `userId`:
    - `user_configs`: unique index on `{ userId: 1 }`
    - `chats`, `audios`, `pdfs`, `threads`, `moodle_changes`: compound indexes on `{ userId: 1, id: 1 }` / `{ userId: 1, detectedAt: -1 }`
    - `reports`, `moodle_snapshots`: unique index on `{ userId: 1 }`
- Create server crypto module (`src/server/security/crypto.ts`):
  - `encryptSecret(plaintext: string): string` and `decryptSecret(ciphertext: string): string` using Node `crypto` `aes-256-gcm` with random 12-byte IV + auth tag.
  - `maskSecret(value: string): string` returning e.g. `AIza••••9f2A` or `sk-••••4c10` so UI can show that a key is configured without ever returning the raw secret.
- Create user-scoped repository (`src/server/db/repository.ts`):
  - Clean CRUD methods for `UserConfig` (AI provider settings, encrypted keys, Moodle credentials metadata, UI preferences), `StoredChatRecord`, `VoiceNoteItem`, `StoredPdfRecord`, `AcademicReportState`, `completionMap`, `AskChatThread`, and `MoodleSnapshot`.
  - Complete user data wipe method (`deleteAllUserData(userId)`) deleting all collections and GridFS files owned by `userId`.

### Step 4: Firebase Auth Setup & Protected API Middleware
- Follow `firebase-integration-rpc` workflow (`show_aistudio_ui` -> `ProvisionFirebase` if needed for AI Studio preview, plus standard `VITE_FIREBASE_*` fallback for Render/self-hosting).
- Create client Firebase initialization (`src/lib/firebase.ts`):
  - Loads from `firebase-applet-config.json` if present, otherwise reads `import.meta.env.VITE_FIREBASE_*`.
  - Exports `auth`, `signInWithGoogle()`, `signInWithEmail()`, `registerWithEmail()`, `signOutUser()`, and `getIdToken()`.
- Create server Firebase token verification middleware (`src/server/middleware/auth.ts`):
  - Extracts `Authorization: Bearer <idToken>`.
  - Verifies signature, expiry, and `aud`/`iss` against `FIREBASE_PROJECT_ID` using `firebase-admin` (or Google public JWKS endpoint via `jose` / `firebase-admin` `verifyIdToken` without requiring GCP IAM credentials).
  - Attaches `req.user = { uid, email, name, picture }` and rejects unauthenticated requests with `401`.
- Add `GET /api/health` (unauthenticated lightweight ping returning `{ ok: true, dbConnected: boolean, version: "2.0.0", timestamp }`) for the top-bar Render wake-up indicator.
- Add core account & state sync endpoints:
  - `GET /api/workspace` — Returns full hydrated user state (excluding decrypted secrets; includes masked key indicators).
  - `PUT /api/settings/preferences` — Updates UI/general preferences.
  - `PUT /api/settings/ai` — Validates, encrypts, and stores Gemini / OpenAI-compatible / Groq keys and selected provider/models.
  - `DELETE /api/account/data` — Wipes all user data (MongoDB + GridFS) on account reset/deletion.

### Step 5: Render, GitHub & Self-Hosting Documentation
- Update `package.json` scripts so Render builds both frontend and server cleanly:
  - `"dev": "tsx server.ts"`
  - `"build": "vite build && esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/server.mjs"` (or `tsx` production `"start": "node dist-server/server.mjs"` / `"start": "tsx server.ts"`). Ensure `PORT` reads `Number(process.env.PORT) || 3000`.
- Add `render.yaml` Blueprint for 1-click Render Web Service deployment (build command, start command, health check `/api/health`, required env vars).
- Write comprehensive `README.md` (in English/Spanish friendly structure) covering:
  - Project overview (`V2.0.0`).
  - Deploying to **Render + MongoDB Atlas + Firebase Auth**.
  - **Self-hosting locally** with Node.js + Docker/local MongoDB + Firebase project configuration.
  - Generating a `ENCRYPTION_SECRET` and configuring Google AI Studio / Groq / OpenAI-compatible keys inside Settings.

---

## 3. Verification Criteria for Sub-Plan 1

- `npm run lint` (`tsc --noEmit`) and `npm run build` succeed cleanly.
- Zero personal v1.0 files or hardcoded student data remain in `/public` or `/src/data`.
- `GET /api/health` returns `200 OK` with MongoDB connectivity status.
- Unauthenticated calls to protected `/api/*` routes return `401 Unauthorized`.
- Authenticated users can sign in with Firebase, save/mask an encrypted AI key in MongoDB, and reload their blank-slate workspace scoped strictly to their `uid`.
