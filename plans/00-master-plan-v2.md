# UNETI Tracker V2.0.0 — Master Rewrite Plan

> **Goal**: Rewrite the V1.0 academic prototype into **UNETI Tracker V2.0.0**, a full-stack, multi-user, offline-capable Progressive Web App powered by **Firebase Authentication**, **MongoDB + GridFS**, a **pure-TypeScript UNETI Moodle sync engine** (ported from the Python v4 client), and **user-supplied AI keys** (Google AI Studio default + OpenAI-compatible + Groq STT), starting from a clean blank slate with zero personal data.

---

## 1. Confirmed Architectural Decisions

1. **Binary Media Persistence**: Store uploaded PDFs, voice notes, and legacy v1.0 `.zip` media binaries in **MongoDB GridFS** on the server, mirrored to **IndexedDB** on the client for instant offline/cold-start playback and zero 16 MB BSON document limit issues.
2. **User Secrets Security**: Encrypt each user's AI API keys (Gemini, OpenAI-compatible, Groq) and UNETI Moodle `wstoken` at rest in MongoDB using **AES-256-GCM** with a server-side `ENCRYPTION_SECRET`. Plaintext secrets never leave the server once saved, and raw Moodle passwords are never stored.
3. **Authentication**: **Firebase Authentication** (Google Sign-In + Email/Password) on the client, verified on every protected `/api/*` endpoint via Firebase ID token verification. All MongoDB documents and GridFS files are strictly scoped by the verified `uid`.
4. **Manual-Only Server & Moodle Sync**: No background polling loops. Users wake/check the Render server on demand from the top-bar status indicator and trigger UNETI Moodle syncs or AI report builds manually.
5. **Spanish UI / English Engineering**: All user-facing UI, homepage, onboarding, Settings, and AI prompts remain in natural Spanish; code, schemas, documentation, and plans are written in English.

---

## 2. System Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                     BROWSER CLIENT (React 19 + Vite PWA)                     │
│  ┌──────────────────┐   ┌────────────────────┐   ┌────────────────────────┐  │
│  │ Spanish Homepage │   │   Workspace Views  │   │  3-Tab Settings Hub    │  │
│  │ & Firebase Auth  │──▶│ Deadlines · Courses│◀─▶│ AI Keys · Manual Data  │  │
│  │ (Google / Email) │   │ Ask (Checkboxes)   │   │ Legacy v1 Import · App │  │
│  └────────┬─────────┘   │ Audio · PDFs · Rep │   └───────────┬────────────┘  │
│           │             └─────────┬──────────┘               │               │
│           ▼                       ▼                          ▼               │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │   IndexedDB Last-State Cache + Workbox SW + Top Bar Health Pinger      │  │
│  └────────────────────────────────┬───────────────────────────────────────┘  │
└───────────────────────────────────┼──────────────────────────────────────────┘
                                    │ HTTPS + Bearer Firebase ID Token
                                    ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                 EXPRESS NODE.JS SERVER (Render / Self-Hosted)                │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Auth Middleware (Verify Firebase Token -> req.uid) + SSRF/Input Guards │  │
│  └─────────┬────────────────────────┬─────────────────────────┬───────────┘  │
│            ▼                        ▼                         ▼              │
│  ┌───────────────────┐   ┌────────────────────┐   ┌───────────────────────┐  │
│  │ TypeScript Moodle │   │ Multi-Provider AI  │   │  MongoDB + GridFS     │  │
│  │ Sync & Diff Engine│   │ Gemini (Default)   │   │  Repository           │  │
│  │ Live & Mock Client│   │ OpenAI-Compat/Groq │   │  AES-256-GCM Secrets  │  │
│  └─────────┬─────────┘   └─────────┬──────────┘   └───────────┬───────────┘  │
└────────────┼───────────────────────┼──────────────────────────┼──────────────┘
             ▼                       ▼                          ▼
   UNETI Moodle Campus      Google AI Studio /         MongoDB Atlas or
   (webservice/rest)        OpenAI-Compat / Groq       Local Docker MongoDB
```

---

## 3. Core Functional Pillars

### A. Clean Blank Slate & Legacy v1.0 Import
- Scrub all personal student/course exports, screenshots, audios, PDFs, HTML guides, and hardcoded report data from the repository.
- Provide a hidden/collapsible **Importación Legacy v1.0** panel inside **Configuración → Conexiones y Datos** that ingests both V1 `.zip` archives (`backup.json` + `media/audios/*` + `media/pdfs/*`) and standalone `.json` exports directly into the signed-in user's MongoDB + GridFS storage, prompting the user to choose **Combinar (Merge)** or **Reemplazar (Replace)**.

### B. UNETI Moodle TypeScript Sync Engine (Silent Report-Only Source)
- Full Node.js/TypeScript port of the Python `Verificador de Notas UNETI v4` core (`moodle_client.py`, `sync_service.py`, `diff_engine.py`, `models.py`, `auth.py`), locked strictly to `https://www.uneti.edu.ve/campus` (non-editable).
- Fetches enrolled courses, grades, assignments, submission statuses, quizzes, glossaries, forums, workshops, lessons, calendar events, course contents, completion statuses, and Telegram/WhatsApp/Discord/Meet communication links from course HTML blocks.
- Feeds extracted Moodle context silently into report regeneration and corpus Q&A—no Moodle change alerts, grade feeds, or raw diagnostic logs are displayed in the UI.

### C. Multi-Provider AI & Groq STT
- **Default**: Google AI Studio (`@google/genai`) with the user's personal free-tier API key (plus optional host fallback only when explicitly enabled via `ALLOW_HOST_GEMINI_FALLBACK=true`).
- **Custom OpenAI-Compatible**: Optional user-configured `baseUrl`, `apiKey`, and `model` for text/JSON synthesis and Q&A; PDFs are prepared/extracted in the browser (`pdfjs-dist`) before sending text to the server.
- **Audio Transcription**: Choice between Gemini (`gemini-3.5-transcribe` / multimodal fallback), **Groq Whisper** (`whisper-large-v3-turbo`), and OpenAI-compatible audio endpoints.

### D. PWA Offline-First & Server Connection Control
- `vite-plugin-pwa` with manifest, compliant icons, dismissible install banner + Settings install button (including iOS Safari instructions).
- Last-state workspace (corpus, report, completion map, Moodle snapshot, and sanitized preferences) persisted in IndexedDB so the app opens immediately offline or while the server is waking up.
- Interactive top-bar server status indicator (`Desconectado`, `Sin MongoDB`, `Conectado`) that pings `/api/health` on click (and optionally on startup when enabled) with round-trip latency tracking.

---

## 4. Sequential Execution Plan (3 Sub-Plans)

1. **`plans/01-subplan-infra-auth-mongo.md`** — Infrastructure, Data Scrubbing, MongoDB + GridFS, Firebase Auth, Encryption, Render & Self-Hosting Docs (`V2.0.0`).
2. **`plans/02-subplan-ai-moodle-corpus.md`** — TypeScript UNETI Moodle Port, Multi-Provider AI Engine (Gemini + OpenAI-Compatible + Groq STT), GridFS Media & Backup Migration APIs.
3. **`plans/03-subplan-ui-settings-pwa.md`** — Spanish Homepage + Auth Modal, Onboarding, Top Bar Server Status, 3-Tab Settings Hub, Checkbox Corpus Selector, Silent Moodle Integration & Full PWA Integration.
