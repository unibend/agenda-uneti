# Sub-Plan 3: Spanish Homepage, Onboarding, Settings Hub, Moodle Views & Full PWA

> **Execution Order**: Run **third** (3 of 3), after Sub-Plans 1 and 2. Rebuilds the client UI into a cohesive, Spanish-first V2.0.0 PWA with a modern landing homepage, guided onboarding, top-bar server connection pinger, 3-tab Settings hub (with hidden Legacy v1.0 import), checkbox corpus selector, UNETI Moodle sync views, and offline-first IndexedDB hydration.

---

## 1. Objectives & Deliverables

1. Build a modern **Spanish Homepage** for unauthenticated visitors explaining the app and opening a clean **Auth Modal** for Firebase Auth (**Google Sign-In** or **Email/Password**).
2. Build a **First-Run Onboarding Flow** for newly registered users with an empty workspace (configure AI key -> sync UNETI or upload files / restore backup -> build first AI report).
3. Add a **Top Bar Server Connection Status Indicator** (color + Spanish text label: `Desconectado`, `Sin MongoDB`, `Conectado`) with click-to-connect/wake functionality (`GET /api/health`) and clean 3-zone header layout.
4. Build the **3-Tab Settings Hub** (`Configuración` in the main sidebar) and remove cluttering import/export/reset buttons from the sidebar footer and top bar.
5. Upgrade **Preguntar al Corpus** to use a **checkbox-based corpus selector** with **"Incluir todo"** and **"Ninguno"** controls.
6. Integrate **UNETI Moodle Sync** silently as a report/corpus data source inside `Configuración → Conexiones y Datos` (locked endpoint `https://www.uneti.edu.ve/campus`, manual sync only, zero Moodle change alerts, grade feeds, or raw diagnostic logs shown).
7. Configure **Full PWA Compliance** (`vite-plugin-pwa`, manifest, 192/512/maskable/Apple icons, subtle dismissible install banner + Settings install button, offline indicator, and IndexedDB last-state caching).

---

## 2. Step-by-Step Implementation Checklist

### Step 1: Offline-First Client Sync & Authenticated API Client
- Create `src/lib/apiClient.ts`:
  - Attaches the current user's Firebase ID token (`Authorization: Bearer <token>`) automatically to every request.
  - Provides `fetchAuthenticatedMediaBlobUrl` to fetch GridFS audio/PDF streams cleanly into authenticated Blob URLs if a short-lived signed playback token expires.
  - Tracks live server connection health + round-trip `latencyMs` via an explicit `pingHealth()` function—never polling automatically in the background.
- Upgrade `src/db/indexedDb.ts` for V2 multi-user offline caching:
  - Namespace IndexedDB state per `userId` (`uneti_academic_db_v2`), caching the user's last synced `reportState`, `chats`, `audios`, `pdfs`, `completionMap`, `chatThreads`, `pendingRegeneration`, `moodleSnapshot`, and sanitized `userConfig` locally.
  - On app launch when authenticated: immediately hydrate UI from IndexedDB cache (zero blocking wait if Render is asleep!), fetch fresh MongoDB workspace data when reachable, and preserve cached `userConfig` + `moodleSnapshot` gracefully when offline.

### Step 2: Spanish Homepage & Firebase Auth Modal
- Create `src/components/HomePageView.tsx` (all copy in natural Spanish):
  - Clean 3-zone top bar (`UNETI Tracker` — concise anchor links: `Funciones`, `Flujo`, `Privacidad y PWA` — primary CTA `Iniciar sesión`).
  - Hero section with generated academic workspace photography (`src/assets/images/uneti_workspace_hero_*.jpg` + CSS/SVG fallback) explaining what UNETI Tracker V2.0.0 does: centralizes UNETI Moodle context, Telegram course chats, PDFs, and voice notes into one offline-ready academic intelligence hub using your own AI keys.
  - Clear 3-step visual workflow (`01. Conecta tu cuenta` -> `02. Sincroniza UNETI o sube archivos` -> `03. Genera tu reporte con tu propia IA`) and privacy highlights (encrypted keys, manual-only sync, PWA offline cache).
  - Dismissible **Auth Modal** supporting Google Sign-In (`signInWithPopup`) and Email/Password Sign-In / Registration with clear Spanish validation and error messages.

### Step 3: Top Bar Server Indicator & First-Run Onboarding
- Update `src/App.tsx` shell:
  - Add the **Server Connection Indicator** in the top bar:
    - Shows status dot + crisp Spanish label (`Desconectado`, `Sin MongoDB`, `Conectado`, or spinner while checking).
    - Clicking it triggers `pingHealth()` (`GET /api/health`) so users can wake Render before sending an AI prompt or upload (startup auto-ping also respects `preferences.autoConnectServer`).
  - Clean up the sidebar footer: remove the old v1 `Respaldo ZIP` / `Restaurar` / `Restaurar base inicial` buttons (moved to `Configuración`), keeping concise course quick-links, repository/cache counts, and the `Configuración` sidebar view.
- Create `src/components/OnboardingGuide.tsx`:
  - Shown automatically inside `Entregas y Fechas` when `chats.length === 0 && pdfs.length === 0 && audios.length === 0 && reportState.deadlines.length === 0 && reportState.courses.length === 0`.
  - Interactive 3-step checklist:
    1. Configura tu clave de Google AI Studio (u otro proveedor compatible) en **Configuración**.
    2. Sincroniza tu campus **UNETI Moodle** manualmente, sube tus archivos (JSON/PDF/Audio) o importa un respaldo **v1.0 / v2** desde Configuración.
    3. Genera tu primer reporte académico consolidado.

### Step 4: 3-Tab Settings Hub (`src/components/SettingsView.tsx`)
Organize `Configuración` into exactly 3 clean tabs in Spanish:
- **Tab 1 — Conexiones y Datos** (grouped into two distinct sections):
  - *Sección 1: Proveedores de IA, Endpoints y UNETI*:
    - **Google AI Studio (Predeterminado)**: API key input (masked placeholder when already saved), model selector (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-3.5-flash-lite`), save/clear buttons.
    - **Modelo Compatible con OpenAI (Opcional)**: Fields for custom `baseUrl`, `apiKey`, and `model` + provider switcher (`Google AI Studio` vs `OpenAI-compatible`), noting browser-side PDF text preparation.
    - **Transcripción de Audio (STT)**: Selector between `Gemini`, `Groq Whisper` (`whisper-large-v3-turbo`), and `OpenAI-compatible Audio`.
    - **Campus UNETI (Moodle)**: Locked non-editable endpoint (`https://www.uneti.edu.ve/campus`), UNETI username/password connection form (submits once to get `wstoken`, never saves password), "Sincronizar UNETI ahora" manual trigger, and optional "Modo Simulador (Mock)" toggle. No change alerts, grade feeds, or raw diagnostic logs are displayed.
  - *Sección 2: Carga Manual de Datos, Respaldos y Migración*:
    - Direct navigation buttons for **Importar Chat JSON**, **Subir Documento PDF**, and **Subir Audio / Nota de Voz**.
    - **Respaldo y Exportación**: Export V2 `.zip` archive (full database + GridFS media) and Import V2/V1 backup with an explicit **Combinar (Merge)** vs **Reemplazar (Replace)** confirmation modal.
    - **Importación Legacy v1.0 (Oculta / Desplegable)**: Collapsible disclosure panel (`"¿Vienes de la versión v1.0? Importar respaldo legacy"`) accepting v1.0 `.zip` or `.json` backups.
    - Local cache reset button with two-step confirmation.
- **Tab 2 — Cuenta y Sesión**:
  - Authenticated user profile (`email`, `UID`, editable `displayName`), UNETI Moodle linked account summary + "Desvincular UNETI" button, "Cerrar sesión" button, and "Eliminar todos mis datos en la nube" button with confirmation.
- **Tab 3 — Preferencias y Detalles Técnicos**:
  - **Preferencias Generales**: `compactMode` (compact academic tables in `DeadlinesView` and `ExecutiveReportView`), `autoConnectServer` toggle, and **PWA Install Button** (`PWAInstallButton`).
  - **Detalles Técnicos**: App version `V2.0.0`, live server status + round-trip latency (`ms`) & manual reconnect button, and MongoDB/workspace entity counts (`chats`, `courses`, `audios`, `pdfs`, `threads`).

### Step 5: Checkbox Corpus Selector & Silent UNETI Moodle Integration
- Upgrade `src/components/AskCorpusView.tsx`:
  - Replace the single `<select>` scope dropdown with a clean **checkbox selector panel** listing each active course (from chats/report) plus `Documentos PDF Generales` and `UNETI Moodle (Cursos, Notas y Calendario)`.
  - Include **"Incluir todo"** and **"Ninguno"** buttons at the top of the selector, show a concise count summary (e.g. `5 de 6 fuentes seleccionadas`), and pass `selectedCourseIds` to `/api/ask-corpus`.
- Silent UNETI Moodle consumption:
  - Keep `DeadlinesView.tsx` and `CoursesView.tsx` clean of Moodle change alerts or separate Moodle dump panels—Moodle data enters the consolidated report during `/api/regenerate-report` and `/api/ask-corpus` whenever the user chooses to synthesize.

### Step 6: PWA Configuration & Final Verification
- Install `vite-plugin-pwa` (devDependency) and add `"vite-plugin-pwa/client"` to `tsconfig.json`.
- Generate clean SVG + PNG icon assets in `/public/` (`icon.svg`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png` with 15% safe padding, `apple-touch-icon.png` 180x180).
- Configure `VitePWA` in `vite.config.ts` (`registerType: 'autoUpdate'`, Workbox runtime caching for fonts and app shell, `devOptions: { enabled: true }`) and add iOS meta tags in `index.html`.
- Implement `usePWAInstall`, `PWAInstallBanner` (subtle dismissible workspace banner), `PWAInstallButton` (inside Settings Tab 3), and `OfflineIndicator` in Spanish (`Modo sin conexión — Usando datos guardados localmente`).
- Run `npm run lint`, `npm run build`, and end-to-end verification across: homepage -> Firebase login -> onboarding -> API key setup -> Moodle mock/live sync -> legacy v1.0 `.zip` import -> checkbox corpus Q&A -> report regeneration -> offline reload.

---

## 3. Verification Criteria for Sub-Plan 3

- Unauthenticated users land on the Spanish homepage and sign in via the Firebase Auth modal before accessing workspace views.
- New users see the blank-slate onboarding flow; importing a v1.0 `.zip` backup (choosing Merge or Replace) or syncing Moodle + adding an AI key produces a full working workspace.
- Top-bar server connection indicator updates accurately on click and measures round-trip latency without background polling.
- Settings hub cleanly houses all 3 tabs, masked API keys, manual upload triggers, export/import, hidden legacy v1.0 import, account controls, wired preferences (`compactMode`, `autoConnectServer`), and V2.0.0 technical details.
- Corpus selector uses checkboxes with "Incluir todo" and "Ninguno".
- App passes PWA installability checks (manifest, icons, service worker, offline fallback rendering cached IndexedDB report, preferences, and Moodle snapshot).
