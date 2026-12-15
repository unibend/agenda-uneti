# UNETI Tracker V2.0.0

Multiusuario, offline-first academic tracker and document intelligence platform for **UNETI**, built with React 19, Vite, Express (TypeScript/Node.js), **Firebase Authentication**, and **MongoDB + GridFS**.

## Key Features (V2.0.0)

- **Clean Blank-Slate Multi-User Architecture**: Every authenticated Firebase user (`uid`) has isolated MongoDB collections (`chats`, `audios`, `pdfs`, `threads`, `reports`, `completion_maps`, `user_configs`, and GridFS `media`).
- **AES-256-GCM Secret Storage**: User-supplied AI API keys and Moodle credentials are encrypted server-side before saving to MongoDB and returned to the browser only as masked previews.
- **Server & Database Health Ping (`GET /api/health`)**: Top-bar status indicator lets users verify or wake up Render instances and check live MongoDB connectivity on demand.
- **Deploy Anywhere**: Ready for GitHub + **Render** (free tier friendly via `render.yaml`) or **local self-hosting** on Node.js 22+ and MongoDB.

---

## Environment Variables

Copy `.env.example` to `.env` and fill in your values (never commit `.env` to Git):

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | Optional | HTTP port (`3000` locally; Render sets `PORT` automatically). |
| `APP_URL` | Recommended | Public URL of your deployed site (e.g. `https://your-app.onrender.com`). |
| `MONGODB_URI` | Yes (for persistence) | MongoDB Atlas connection string or local URI (`mongodb://127.0.0.1:27017`). |
| `MONGODB_DB_NAME` | Optional | Database name (default: `uneti_tracker_v2`). |
| `ENCRYPTION_SECRET` | Yes (production) | 32-byte hex or base64 key for AES-256-GCM (`openssl rand -hex 32`). |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID used to verify user ID tokens on the backend. |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` | Yes (runtime fallback) | Public Firebase Web SDK config served via `/api/public-config` if `VITE_FIREBASE_*` vars were not set at build time. |
| `VITE_FIREBASE_*` | Optional (build-time) | Vite build-time equivalents of the Firebase Web SDK config above. |
| `GEMINI_API_KEY` | Optional | Server fallback key if you want a shared key; in V2 users can supply their own keys in Settings. |

---

## Deploying to Render + MongoDB Atlas

1. **Create a MongoDB Atlas Cluster (Free M0)**:
   - Create a database user and copy your SRV connection string (`MONGODB_URI`).
   - Under **Network Access**, allow access from Render (`0.0.0.0/0` or Render outbound IPs).

2. **Configure Firebase Authentication**:
   - In **Firebase Console → Authentication → Sign-in method**, enable **Google** and **Email/Password**.
   - Under **Authentication → Settings → Authorized domains**, add your Render domain (e.g., `your-service.onrender.com`) and `localhost`.

3. **Deploy on Render**:
   - Push this repository to GitHub.
   - In Render, choose **New → Blueprint** (uses `render.yaml` automatically) or **New → Web Service**:
     - **Build Command**: `npm ci && npm run build`
     - **Start Command**: `npm run start:prod`
     - **Health Check Path**: `/api/health`
   - Add `MONGODB_URI`, `APP_URL`, `FIREBASE_PROJECT_ID`, and your Firebase Web SDK variables in Render **Environment**. Render automatically generates `ENCRYPTION_SECRET` if using `render.yaml`.

---

## Local Self-Hosting Guide

### Prerequisites

- **Node.js 22+**
- **MongoDB** (local Community Server, Docker `mongo:7`, or MongoDB Atlas URI)
- A **Firebase project** with Google and Email/Password providers enabled

### Setup Steps

```bash
# 1. Install dependencies
npm install

# 2. Create environment file
cp .env.example .env

# 3. Generate a 32-byte AES-256 encryption secret
openssl rand -hex 32
```

Edit `.env` with your `MONGODB_URI`, `ENCRYPTION_SECRET`, `FIREBASE_PROJECT_ID`, and `FIREBASE_*` / `VITE_FIREBASE_*` settings, then run:

```bash
# Development mode (Express + Vite middleware on port 3000)
npm run dev

# Or production build & run
npm run build
npm run start:prod
```

Open `http://localhost:3000` in your browser.
