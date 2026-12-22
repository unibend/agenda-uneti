import 'dotenv/config';
import { Type, type Schema } from '@google/genai';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { ObjectId } from 'mongodb';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  DatabaseBackupPayload,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from './src/types/academic.ts';
import {
  getDecisionCandidateIndices,
  normalizeTelegramExport,
  selectSignalMessagesAndFormat,
} from './src/lib/telegramNormalizer.ts';
import {
  AiConfigurationError,
  SsrfBlockedError,
  generateStructuredJson,
  transcribeAudioWithUserProvider,
} from './src/server/ai/aiProviderService.ts';
import {
  rankCorpusSourcesWithDecision,
  scoreChatMessagesWithDecision,
  triageMediaWithDecision,
  type CorpusSourceCandidate,
} from './src/server/ai/decisionService.ts';
import {
  exportBackupZipForUser,
  importBackupForUser,
  type BackupImportMode,
} from './src/server/backup/backupService.ts';
import {
  DatabaseUnavailableError,
  getGridFsBucket,
  initMongo,
  isDbConnected,
  pingDb,
} from './src/server/db/mongo.ts';
import { runIdempotentMutation } from './src/server/db/idempotency.ts';
import {
  bulkDeleteUserScope,
  clearMoodleConnection,
  deleteAllUserData,
  deleteUserAudio,
  deleteUserChat,
  deleteUserPdf,
  deleteUserThread,
  failStaleReportJobsOnStartup,
  findGridFsFileForUser,
  getMoodleStatusPayload,
  hydrateUserWorkspace,
  isHostGeminiFallbackEnabled,
  loadUserCorpusForAi,
  saveMoodleConnection,
  saveUserCompletionMap,
  updateUserAiConfig,
  updateUserPreferences,
  upsertUserAudio,
  upsertUserChat,
  upsertUserPdf,
  upsertUserThread,
  type BulkDeleteScope,
  type UpdateAiSettingsInput,
  type UserPreferences,
} from './src/server/db/repository.ts';
import {
  getReportJobStatus,
  runReportGenerationSync,
  startBackgroundReportJob,
  type RegenerateReportInputBody,
} from './src/server/reports/reportJobService.ts';
import {
  isFirebaseServerConfigured,
  requireFirebaseAuth,
  verifyFirebaseIdToken,
} from './src/server/middleware/auth.ts';
import { LiveMoodleClient, MockMoodleClient } from './src/server/moodle/moodleClient.ts';
import { executeUserMoodleSync } from './src/server/moodle/moodleSyncService.ts';
import {
  LOCKED_UNETI_CAMPUS_URL,
  MoodleAuthError,
  MoodleNetworkError,
  validateCredentials,
} from './src/server/moodle/moodleTypes.ts';
import { isEncryptionConfigured, verifyMediaToken } from './src/server/security/crypto.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();

const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 60 * 1024 * 1024,
  },
});

function resolvePublicFirebaseConfig() {
  const apiKey =
    process.env.FIREBASE_API_KEY?.trim() || process.env.VITE_FIREBASE_API_KEY?.trim() || '';
  const authDomain =
    process.env.FIREBASE_AUTH_DOMAIN?.trim() ||
    process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ||
    '';
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || '';
  const storageBucket =
    process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ||
    '';
  const messagingSenderId =
    process.env.FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    process.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    '';
  const appId =
    process.env.FIREBASE_APP_ID?.trim() || process.env.VITE_FIREBASE_APP_ID?.trim() || '';
  const measurementId =
    process.env.FIREBASE_MEASUREMENT_ID?.trim() ||
    process.env.VITE_FIREBASE_MEASUREMENT_ID?.trim() ||
    '';

  const configured = Boolean(apiKey && authDomain && projectId && appId);
  return {
    configured,
    firebase: {
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
      ...(measurementId ? { measurementId } : {}),
    },
  };
}

function handleServerError(res: express.Response, error: unknown, fallbackMessage: string) {
  if (error instanceof DatabaseUnavailableError) {
    return res.status(503).json({ error: error.message });
  }
  if (error instanceof AiConfigurationError || error instanceof SsrfBlockedError) {
    return res.status(400).json({ error: error.message });
  }
  if (error instanceof MoodleAuthError) {
    return res.status(401).json({ error: error.message });
  }
  if (error instanceof MoodleNetworkError) {
    return res.status(502).json({ error: error.message });
  }
  const statusCode =
    error && typeof error === 'object' && typeof (error as { statusCode?: number }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : 500;
  const message = error instanceof Error ? error.message : fallbackMessage;
  return res.status(statusCode).json({ error: message });
}

function sanitizeFilenameForHeader(name: string): string {
  return (name || 'archivo').replace(/[\r\n"]/g, '_');
}

async function startServer() {
  const mongoOk = await initMongo();
  if (mongoOk) {
    await failStaleReportJobsOnStartup().catch(() => undefined);
  }

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      xFrameOptions: false,
    })
  );

  const allowedOrigin = process.env.APP_URL?.trim();
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:') ||
          (allowedOrigin && origin === allowedOrigin)
        ) {
          return callback(null, true);
        }
        return callback(null, true);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Range', 'X-Idempotency-Key'],
      exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'X-Idempotent-Replay'],
    })
  );

  app.use(express.json({ limit: '45mb' }));

  const resolveServerBuildMeta = (): {
    version: string;
    buildId: string;
    cacheSchemaVersion: number;
  } => {
    const envBuildId =
      process.env.APP_BUILD_ID?.trim() ||
      process.env.RENDER_GIT_COMMIT?.trim().slice(0, 12) ||
      '';
    if (process.env.NODE_ENV === 'production') {
      try {
        const metaPath = path.resolve(ROOT_DIR, 'dist', 'build-meta.json');
        if (fs.existsSync(metaPath)) {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
            version?: string;
            buildId?: string;
            cacheSchemaVersion?: number;
          };
          return {
            version: parsed.version || '2.0.0',
            buildId: parsed.buildId || envBuildId || 'prod-unknown',
            cacheSchemaVersion:
              typeof parsed.cacheSchemaVersion === 'number' ? parsed.cacheSchemaVersion : 2,
          };
        }
      } catch {
        // fall through to env / default
      }
    }
    return {
      version: '2.0.0',
      buildId: envBuildId || 'dev-local',
      cacheSchemaVersion: 2,
    };
  };

  // Public health endpoint used by Render & top-bar server status indicator
  app.get('/api/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const dbStatus = await pingDb();
    const buildMeta = resolveServerBuildMeta();
    return res.json({
      ok: true,
      version: buildMeta.version,
      buildId: buildMeta.buildId,
      cacheSchemaVersion: buildMeta.cacheSchemaVersion,
      dbConnected: dbStatus.connected,
      dbConfigured: dbStatus.configured,
      dbError: dbStatus.error,
      firebaseConfigured: isFirebaseServerConfigured(),
      encryptionConfigured: isEncryptionConfigured(),
      hostGeminiFallbackEnabled: isHostGeminiFallbackEnabled(),
      timestamp: new Date().toISOString(),
    });
  });

  // Public client-safe Firebase configuration fallback
  app.get('/api/public-config', (_req, res) => {
    return res.json(resolvePublicFirebaseConfig());
  });

  // Hydrate authenticated user's blank or saved workspace from MongoDB
  app.get('/api/workspace', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const email = req.authUser!.email;
      const payload = await hydrateUserWorkspace(uid, email);
      return res.json(payload);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo cargar el espacio académico.');
    }
  });

  // Update user UI & workspace preferences
  app.put('/api/settings/preferences', requireFirebaseAuth, async (req, res) => {
    try {
      const body = req.body as Partial<UserPreferences>;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Preferencias inválidas.' });
      }
      const config = await updateUserPreferences(req.authUser!.uid, {
        autoConnectServer:
          typeof body.autoConnectServer === 'boolean' ? body.autoConnectServer : undefined,
        compactMode: typeof body.compactMode === 'boolean' ? body.compactMode : undefined,
        displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      });
      return res.json({ config });
    } catch (error) {
      return handleServerError(res, error, 'No se pudieron guardar las preferencias.');
    }
  });

  // Encrypt and save user-supplied AI provider settings & API keys
  app.put('/api/settings/ai', requireFirebaseAuth, async (req, res) => {
    try {
      const body = req.body as UpdateAiSettingsInput;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Configuración de IA inválida.' });
      }
      const config = await updateUserAiConfig(req.authUser!.uid, body);
      return res.json({ config });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo guardar la configuración de IA.';
      if (message.includes('URL') || message.includes('https://')) {
        return res.status(400).json({ error: message });
      }
      return handleServerError(res, error, 'No se pudo guardar la configuración de IA.');
    }
  });

  // Permanently delete all MongoDB + GridFS records owned by the authenticated user
  app.delete('/api/account/data', requireFirebaseAuth, async (req, res) => {
    try {
      const result = await deleteAllUserData(req.authUser!.uid);
      return res.json({ ok: true, deletedFiles: result.deletedFiles });
    } catch (error) {
      return handleServerError(res, error, 'No se pudieron eliminar los datos de la cuenta.');
    }
  });

  // ============================================================
  // UNETI Moodle Sync Routes (Locked strictly to https://www.uneti.edu.ve/campus)
  // ============================================================

  app.get('/api/moodle/status', requireFirebaseAuth, async (req, res) => {
    try {
      const moodle = await getMoodleStatusPayload(req.authUser!.uid);
      return res.json({ moodle });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo consultar el estado de Moodle.');
    }
  });

  app.post('/api/moodle/connect', requireFirebaseAuth, async (req, res) => {
    try {
      const { username, password, useMock, autoSync } = req.body as {
        username?: string;
        password?: string;
        useMock?: boolean;
        autoSync?: boolean;
      };

      const uid = req.authUser!.uid;
      let cleanUser = (username || '').trim();
      let token: string;

      if (useMock) {
        cleanUser = cleanUser || 'estudiante.uneti';
        const mockClient = new MockMoodleClient();
        token = await mockClient.login(cleanUser);
      } else {
        const validated = validateCredentials(username || '', password || '');
        cleanUser = validated.username;
        const liveClient = new LiveMoodleClient();
        token = await liveClient.login(validated.username, validated.password);
      }

      const config = await saveMoodleConnection({
        uid,
        username: cleanUser,
        token,
        useMock: Boolean(useMock),
      });

      if (autoSync) {
        const syncOutcome = await executeUserMoodleSync({
          uid,
          useMock: Boolean(useMock),
          injectMockChanges: false,
        });
        return res.json({
          config,
          moodle: syncOutcome.moodle,
          result: syncOutcome.result,
          lockedEndpoint: LOCKED_UNETI_CAMPUS_URL,
        });
      }

      const moodle = await getMoodleStatusPayload(uid);
      return res.json({
        config,
        moodle,
        lockedEndpoint: LOCKED_UNETI_CAMPUS_URL,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('usuario') ||
          error.message.includes('contraseña') ||
          error.message.includes('caracteres'))
      ) {
        return res.status(400).json({ error: error.message });
      }
      return handleServerError(res, error, 'No se pudo autenticar en UNETI Moodle.');
    }
  });

  app.post('/api/moodle/sync', requireFirebaseAuth, async (req, res) => {
    try {
      const { useMock, injectMockChanges } = (req.body || {}) as {
        useMock?: boolean;
        injectMockChanges?: boolean;
      };
      const outcome = await executeUserMoodleSync({
        uid: req.authUser!.uid,
        useMock: typeof useMock === 'boolean' ? useMock : undefined,
        injectMockChanges,
      });

      if (!outcome.result.success) {
        const status = outcome.result.tokenExpired ? 401 : 502;
        return res.status(status).json({
          error: outcome.result.errorMessage || 'La sincronización con Moodle falló.',
          tokenExpired: outcome.result.tokenExpired,
          moodle: outcome.moodle,
        });
      }

      return res.json({
        result: {
          success: true,
          syncedAt: outcome.result.syncedAt,
          isInitialSync: outcome.result.isInitialSync,
          coursesCount: outcome.result.courses.length,
          gradesCount: outcome.result.grades.length,
          eventsCount: outcome.result.events.length,
          changesCount: outcome.result.changes.length,
          changes: outcome.result.changes,
        },
        moodle: outcome.moodle,
      });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo sincronizar con UNETI Moodle.');
    }
  });

  app.delete('/api/moodle/disconnect', requireFirebaseAuth, async (req, res) => {
    try {
      const clearSnapshot = req.query.clearSnapshot === 'true';
      const config = await clearMoodleConnection(req.authUser!.uid, clearSnapshot);
      const moodle = await getMoodleStatusPayload(req.authUser!.uid);
      return res.json({ config, moodle });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo desvincular la cuenta de Moodle.');
    }
  });

  // ============================================================
  // GridFS Authenticated Media Streaming (Range-enabled for audio & PDFs)
  // ============================================================

  app.get('/api/media/:fileId', async (req, res) => {
    try {
      const fileId = String(req.params.fileId || '').trim();
      if (!ObjectId.isValid(fileId)) {
        return res.status(400).json({ error: 'Identificador de archivo inválido.' });
      }

      let uid: string | null = null;
      const authHeader = req.headers.authorization || '';
      if (authHeader.startsWith('Bearer ')) {
        const decoded = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        uid = decoded.uid;
      } else if (typeof req.query.mt === 'string' && req.query.mt.trim()) {
        const verified = verifyMediaToken(req.query.mt.trim(), fileId);
        uid = verified?.uid || null;
      }

      if (!uid) {
        return res.status(401).json({ error: 'No autorizado para acceder a este archivo.' });
      }

      const fileDoc = await findGridFsFileForUser(uid, fileId);
      if (!fileDoc) {
        return res.status(404).json({ error: 'Archivo multimedia no encontrado.' });
      }

      const contentType = fileDoc.metadata?.contentType || 'application/octet-stream';
      const totalLength = Number(fileDoc.length || 0);
      const bucket = getGridFsBucket();
      const rangeHeader = req.headers.range;

      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${sanitizeFilenameForHeader(fileDoc.filename)}"`
      );

      if (rangeHeader && totalLength > 0) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), totalLength - 1) : totalLength - 1;
          if (start >= 0 && start <= end && start < totalLength) {
            const chunkSize = end - start + 1;
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${totalLength}`);
            res.setHeader('Content-Length', String(chunkSize));
            const stream = bucket.openDownloadStream(fileDoc._id, {
              start,
              end: end + 1,
            });
            stream.on('error', () => {
              if (!res.headersSent) res.status(500).end();
            });
            return stream.pipe(res);
          }
        }
      }

      if (totalLength > 0) {
        res.setHeader('Content-Length', String(totalLength));
      }
      const stream = bucket.openDownloadStream(fileDoc._id);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      return stream.pipe(res);
    } catch (error) {
      return handleServerError(res, error, 'Error al transmitir el archivo multimedia.');
    }
  });

  // ============================================================
  // Workspace Corpus MongoDB CRUD Endpoints
  // ============================================================

  app.post('/api/data/chats', requireFirebaseAuth, async (req, res) => {
    try {
      const chat = req.body as StoredChatRecord;
      if (!chat || !chat.id) {
        return res.status(400).json({ error: 'Registro de chat inválido.' });
      }
      const idempKey = req.header('X-Idempotency-Key');
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: idempKey,
        action: `chat:upsert:${chat.id}`,
        execute: async () => ({ chat: await upsertUserChat(req.authUser!.uid, chat) }),
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el chat en MongoDB.');
    }
  });

  app.delete('/api/data/chats/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `chat:delete:${targetId}`,
        execute: async () => {
          await deleteUserChat(req.authUser!.uid, targetId);
          return { ok: true };
        },
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo eliminar el chat.');
    }
  });

  app.post('/api/data/audios', requireFirebaseAuth, async (req, res) => {
    try {
      const audio = req.body as VoiceNoteItem;
      if (!audio || !audio.id) {
        return res.status(400).json({ error: 'Registro de audio inválido.' });
      }
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `audio:upsert:${audio.id}`,
        execute: async () => ({ audio: await upsertUserAudio(req.authUser!.uid, audio) }),
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el audio en MongoDB.');
    }
  });

  app.delete('/api/data/audios/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `audio:delete:${targetId}`,
        execute: async () => {
          await deleteUserAudio(req.authUser!.uid, targetId);
          return { ok: true };
        },
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo eliminar el audio.');
    }
  });

  app.post('/api/data/pdfs', requireFirebaseAuth, async (req, res) => {
    try {
      const pdf = req.body as StoredPdfRecord;
      if (!pdf || !pdf.id) {
        return res.status(400).json({ error: 'Registro de PDF inválido.' });
      }
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `pdf:upsert:${pdf.id}`,
        execute: async () => ({ pdf: await upsertUserPdf(req.authUser!.uid, pdf) }),
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el PDF en MongoDB.');
    }
  });

  app.delete('/api/data/pdfs/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `pdf:delete:${targetId}`,
        execute: async () => {
          await deleteUserPdf(req.authUser!.uid, targetId);
          return { ok: true };
        },
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo eliminar el PDF.');
    }
  });

  app.put('/api/data/completion', requireFirebaseAuth, async (req, res) => {
    try {
      const completionMap = (req.body?.completionMap || req.body) as Record<
        string,
        CompletionStatus
      >;
      const completionUpdatedAt =
        req.body && typeof req.body === 'object' && req.body.completionUpdatedAt
          ? (req.body.completionUpdatedAt as Record<string, string>)
          : undefined;
      if (!completionMap || typeof completionMap !== 'object') {
        return res.status(400).json({ error: 'Mapa de progreso inválido.' });
      }
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: 'completion:merge',
        execute: async () => {
          const merged = await saveUserCompletionMap(
            req.authUser!.uid,
            completionMap,
            completionUpdatedAt
          );
          return {
            ok: true,
            completionMap: merged.completionMap,
            completionUpdatedAt: merged.completionUpdatedAt,
          };
        },
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el estado de entregas.');
    }
  });

  app.put('/api/data/threads', requireFirebaseAuth, async (req, res) => {
    try {
      const thread = req.body as AskChatThread;
      if (!thread || !thread.id) {
        return res.status(400).json({ error: 'Hilo de conversación inválido.' });
      }
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `thread:upsert:${thread.id}`,
        execute: async () => ({ thread: await upsertUserThread(req.authUser!.uid, thread) }),
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el hilo en MongoDB.');
    }
  });

  app.delete('/api/data/threads/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `thread:delete:${targetId}`,
        execute: async () => {
          await deleteUserThread(req.authUser!.uid, targetId);
          return { ok: true };
        },
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo eliminar el hilo.');
    }
  });

  app.delete('/api/data/bulk/:scope', requireFirebaseAuth, async (req, res) => {
    try {
      const rawScope = String(req.params.scope || '').trim().toLowerCase();
      const allowedScopes: BulkDeleteScope[] = [
        'chats',
        'audios',
        'pdfs',
        'threads',
        'report',
        'corpus',
      ];
      if (!allowedScopes.includes(rawScope as BulkDeleteScope)) {
        return res.status(400).json({ error: 'Categoría de limpieza masiva inválida.' });
      }
      const scope = rawScope as BulkDeleteScope;
      const { result, replayed } = await runIdempotentMutation({
        uid: req.authUser!.uid,
        key: req.header('X-Idempotency-Key'),
        action: `bulk:delete:${scope}`,
        execute: async () => ({
          ok: true,
          ...(await bulkDeleteUserScope(req.authUser!.uid, scope)),
        }),
      });
      if (replayed) res.setHeader('X-Idempotent-Replay', '1');
      return res.json(result);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo completar la limpieza masiva.');
    }
  });

  // ============================================================
  // Legacy v1.0 & V2 Backup Import (Replace / Merge) and Export
  // ============================================================

  app.post(
    '/api/backup/import',
    requireFirebaseAuth,
    backupUpload.single('file'),
    async (req, res) => {
      try {
        const rawMode = String(req.body?.mode || req.query.mode || 'replace').toLowerCase();
        const mode: BackupImportMode = rawMode === 'merge' ? 'merge' : 'replace';

        let directPayload: DatabaseBackupPayload | undefined;
        if (!req.file && req.body && typeof req.body === 'object') {
          directPayload = (req.body.payload || req.body) as DatabaseBackupPayload;
        }

        if (!req.file && !directPayload) {
          return res
            .status(400)
            .json({ error: 'Adjunta un archivo .zip o .json de respaldo para importar.' });
        }

        const result = await importBackupForUser({
          uid: req.authUser!.uid,
          fileBuffer: req.file?.buffer,
          filename: req.file?.originalname,
          directPayload,
          mode,
        });

        return res.json(result);
      } catch (error) {
        return handleServerError(res, error, 'No se pudo importar el archivo de respaldo.');
      }
    }
  );

  app.get('/api/backup/export', requireFirebaseAuth, async (req, res) => {
    try {
      const { buffer, filename } = await exportBackupZipForUser(req.authUser!.uid);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilenameForHeader(filename)}"`
      );
      res.setHeader('Content-Length', String(buffer.length));
      return res.send(buffer);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo exportar el respaldo V2.');
    }
  });

  // ============================================================
  // User-Keyed Multi-Provider AI & STT Routes
  // ============================================================

  app.post('/api/transcribe', requireFirebaseAuth, async (req, res) => {
    try {
      const { audioId, base64Data, mimeType, fileName, courseName, speakerHint } = req.body as {
        audioId?: string;
        base64Data?: string;
        mimeType?: string;
        fileName?: string;
        courseName?: string;
        speakerHint?: string;
      };

      const uid = req.authUser!.uid;
      let audioBuffer: Buffer | null = null;
      let resolvedMime = mimeType || fileName || 'audio/mp3';
      let resolvedFilename = fileName || 'audio.mp3';
      let storedAudioRecord: VoiceNoteItem | null = null;

      if (base64Data && typeof base64Data === 'string') {
        audioBuffer = Buffer.from(base64Data, 'base64');
      } else if (audioId && isDbConnected()) {
        const corpus = await loadUserCorpusForAi(uid);
        storedAudioRecord = corpus.audios.find((a) => a.id === audioId) || null;
        if (storedAudioRecord?.gridFsFileId && ObjectId.isValid(storedAudioRecord.gridFsFileId)) {
          const bucket = getGridFsBucket();
          const chunks: Buffer[] = [];
          await new Promise<void>((resolve, reject) => {
            const s = bucket.openDownloadStream(new ObjectId(storedAudioRecord!.gridFsFileId!));
            s.on('data', (c: Buffer) => chunks.push(c));
            s.on('end', resolve);
            s.on('error', reject);
          });
          audioBuffer = Buffer.concat(chunks);
          resolvedFilename = storedAudioRecord.filename || resolvedFilename;
          resolvedMime = resolvedFilename;
        }
      }

      if (!audioBuffer || audioBuffer.length === 0) {
        return res
          .status(400)
          .json({ error: 'Proporciona el contenido de audio o un audioId válido.' });
      }

      const sttResult = await transcribeAudioWithUserProvider({
        uid,
        audioBuffer,
        mimeType: resolvedMime,
        filename: resolvedFilename,
        courseName: courseName || storedAudioRecord?.courseName,
        speakerHint: speakerHint || storedAudioRecord?.speaker,
      });

      const transcribedAt = new Date().toISOString();
      if (storedAudioRecord && isDbConnected()) {
        await upsertUserAudio(
          uid,
          {
            ...storedAudioRecord,
            transcript: sttResult.transcript,
            transcriptModel: `${sttResult.provider}:${sttResult.model}`,
            transcribedAt,
          },
          true
        );
      }

      return res.json({
        transcript: sttResult.transcript,
        model: sttResult.model,
        provider: sttResult.provider,
        transcribedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al transcribir audio.';
      console.error('Transcription error:', message);
      return handleServerError(res, error, 'Error al transcribir audio.');
    }
  });

  const inferDocumentMime = (rawMime?: string, rawFilename?: string): string => {
    const lowerMime = (rawMime || '').toLowerCase().trim();
    if (lowerMime.startsWith('image/') || lowerMime === 'application/pdf') {
      return lowerMime === 'image/jpg' ? 'image/jpeg' : lowerMime;
    }
    const lowerName = (rawFilename || '').toLowerCase();
    if (lowerName.endsWith('.png')) return 'image/png';
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerName.endsWith('.webp')) return 'image/webp';
    if (lowerName.endsWith('.gif')) return 'image/gif';
    return 'application/pdf';
  };

  app.post('/api/analyze-pdf', requireFirebaseAuth, async (req, res) => {
    try {
      const {
        base64Data,
        mimeType,
        extractedText,
        filename,
        courseHint,
        courseId,
        id,
        fileSizeBytes,
        saveToDb,
        forceAnalyze,
      } = req.body as {
        base64Data?: string;
        mimeType?: string;
        extractedText?: string;
        filename?: string;
        courseHint?: string;
        courseId?: string;
        id?: string;
        fileSizeBytes?: number;
        saveToDb?: boolean;
        forceAnalyze?: boolean;
      };

      const uid = req.authUser!.uid;
      const cleanExtracted = (extractedText || '').trim();
      const resolvedMime = inferDocumentMime(mimeType, filename);
      const isImage = resolvedMime.startsWith('image/');

      if ((!base64Data || typeof base64Data !== 'string') && !cleanExtracted) {
        return res
          .status(400)
          .json({ error: 'Proporciona el archivo PDF/imagen o su texto extraído.' });
      }

      const workspaceData = isDbConnected() ? await hydrateUserWorkspace(uid) : null;
      const activeProvider = workspaceData?.config.aiProvider || 'gemini';

      if (!isImage && activeProvider === 'openai-compatible' && !cleanExtracted) {
        return res.status(400).json({
          error:
            'El proveedor OpenAI-compatible requiere preparar el texto del PDF en el navegador antes de enviarlo.',
        });
      }

      // Low-resolution Decision 2 media triage (skipped if user clicked one-click override)
      const triageResult = forceAnalyze
        ? {
            used: false,
            threshold: workspaceData?.config.decisionThreshold ?? 0.35,
            isRelevant: true,
            fallbackReason: 'Análisis forzado manualmente por el usuario.',
          }
        : await triageMediaWithDecision({
            uid,
            filename: filename || (isImage ? 'imagen.png' : 'documento.pdf'),
            mimeType: resolvedMime,
            base64Data,
            extractedText: cleanExtracted,
            courseHint,
          });

      if (triageResult.used && !triageResult.isRelevant) {
        return res.json({
          triagedSkipped: true,
          triageMeta: {
            used: true,
            model: triageResult.model,
            threshold: triageResult.threshold,
            score: triageResult.score,
            confidence: triageResult.confidence,
            forced: false,
          },
          reason: `Relevancia académica estimada en ${Math.round((triageResult.score ?? 0) * 100)}% (umbral ${Math.round(triageResult.threshold * 100)}%). Análisis completo omitido para ahorrar tokens.`,
        });
      }

      const pdfSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          courseIdGuess: { type: Type.STRING },
          courseName: { type: Type.STRING },
          summary: { type: Type.STRING },
          extractedText: { type: Type.STRING },
          keyDeadlines: { type: Type.ARRAY, items: { type: Type.STRING } },
          keyRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
          discrepancies: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'title',
          'courseIdGuess',
          'courseName',
          'summary',
          'extractedText',
          'keyDeadlines',
          'keyRequirements',
          'discrepancies',
        ],
      };

      const promptParts = [
        isImage
          ? `Analiza esta imagen académica universitaria (${filename || 'imagen.png'}${courseHint ? `, pista de materia: ${courseHint}` : ''}) que puede ser una captura, horario, rúbrica, guía o foto de pizarra.`
          : `Analiza este documento PDF universitario (${filename || 'documento.pdf'}${courseHint ? `, pista de materia: ${courseHint}` : ''}).`,
        isImage
          ? 'Transcribe fielmente todo el texto visible en la imagen, extrae el título, a qué materia de UNETI corresponde (o "general" si aplica a toda la malla), un resumen ejecutivo fiel, todas las fechas límite con ponderación, requisitos técnicos o académicos, y posibles discrepancias o reglas estrictas. Responde en español.'
          : 'Extrae el título del documento, a qué materia de UNETI corresponde (o "general" si aplica a toda la malla), un resumen ejecutivo fiel, el texto/contenido clave completo en formato limpio, todas las fechas límite con ponderación, todos los requisitos técnicos o académicos, y cualquier posible discrepancia o regla estricta. Responde en español.',
        cleanExtracted
          ? `\nTEXTO EXTRAÍDO EN EL NAVEGADOR:\n${cleanExtracted.slice(0, 65000)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const shouldSendInlineMedia = Boolean(
        base64Data && (isImage || (activeProvider === 'gemini' && !cleanExtracted))
      );

      const aiResponse = await generateStructuredJson<{
        title?: string;
        courseIdGuess?: string;
        courseName?: string;
        summary?: string;
        extractedText?: string;
        keyDeadlines?: string[];
        keyRequirements?: string[];
        discrepancies?: string[];
      }>({
        uid,
        prompt: promptParts,
        geminiSchema: pdfSchema,
        thinkingDepth: 'medium',
        inlineMedia: shouldSendInlineMedia
          ? { mimeType: resolvedMime, data: base64Data! }
          : undefined,
        jsonShapeHint:
          '{"title": string, "courseIdGuess": string, "courseName": string, "summary": string, "extractedText": string, "keyDeadlines": string[], "keyRequirements": string[], "discrepancies": string[]}',
      });

      const parsed = aiResponse.data;
      if (cleanExtracted && (!parsed.extractedText || parsed.extractedText.length < 120)) {
        parsed.extractedText = cleanExtracted;
      }

      let savedRecord: StoredPdfRecord | undefined;
      if (saveToDb !== false && isDbConnected()) {
        const resolvedCourseId =
          courseId && courseId !== 'auto'
            ? courseId
            : parsed.courseIdGuess || 'general';
        const resolvedCourseName =
          courseId && courseId !== 'auto' && courseHint
            ? courseHint
            : parsed.courseName || 'General';
        const recordId = id || `pdf-${Date.now()}`;
        let gridFsFileId: string | undefined;
        let pdfUrl = '';

        if (base64Data) {
          const docBuffer = Buffer.from(base64Data, 'base64');
          if (docBuffer.length > 0) {
            const { uploadBufferToGridFs } = await import('./src/server/db/repository.ts');
            gridFsFileId = await uploadBufferToGridFs({
              uid,
              filename: filename || (isImage ? `${recordId}.png` : `${recordId}.pdf`),
              contentType: resolvedMime,
              buffer: docBuffer,
              kind: 'pdf',
              itemId: recordId,
            });
            pdfUrl = `/api/media/${gridFsFileId}`;
          }
        }

        savedRecord = await upsertUserPdf(uid, {
          id: recordId,
          courseId: resolvedCourseId,
          courseName: resolvedCourseName,
          filename: filename || (isImage ? `${recordId}.png` : `${recordId}.pdf`),
          title: parsed.title || filename || (isImage ? 'Imagen Académica' : 'Documento PDF'),
          fileSizeBytes: Number(fileSizeBytes || 0),
          pdfUrl,
          gridFsFileId,
          uploadedAt: new Date().toISOString(),
          isSeeded: false,
          summary: parsed.summary || '',
          extractedText: parsed.extractedText || cleanExtracted,
          keyDeadlines: Array.isArray(parsed.keyDeadlines) ? parsed.keyDeadlines : [],
          keyRequirements: Array.isArray(parsed.keyRequirements) ? parsed.keyRequirements : [],
          discrepancies: Array.isArray(parsed.discrepancies) ? parsed.discrepancies : [],
        });
      }

      return res.json({
        pdfAnalysis: parsed,
        pdfRecord: savedRecord,
        model: aiResponse.model,
        provider: aiResponse.provider,
        triageMeta: {
          used: triageResult.used,
          model: 'model' in triageResult ? triageResult.model : undefined,
          threshold: triageResult.threshold,
          score: 'score' in triageResult ? triageResult.score : undefined,
          confidence: 'confidence' in triageResult ? triageResult.confidence : undefined,
          forced: Boolean(forceAnalyze),
          fallbackReason: triageResult.fallbackReason,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al analizar documento.';
      console.error('PDF/Image analysis error:', message);
      return handleServerError(res, error, 'Error al analizar documento.');
    }
  });

  app.post('/api/analyze-export', requireFirebaseAuth, async (req, res) => {
    try {
      const { chatJson, filename, relativePath, manualAdminNames } = req.body as {
        chatJson?: unknown;
        filename?: string;
        relativePath?: string;
        manualAdminNames?: string[];
      };
      const normalized = normalizeTelegramExport(chatJson, { filename, relativePath });
      if (!normalized.ok) {
        return res.status(400).json({
          error: `Exportación JSON de Telegram inválida: ${normalized.reason}`,
        });
      }

      const canonicalChat = normalized.chat;
      const cleanManualAdmins = Array.isArray(manualAdminNames)
        ? manualAdminNames
            .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
            .map((n) => n.trim().slice(0, 120))
        : [];

      const candidateIndices = getDecisionCandidateIndices(
        canonicalChat.messages,
        cleanManualAdmins
      );

      const decisionResult = await scoreChatMessagesWithDecision({
        uid: req.authUser!.uid,
        chatTitle: canonicalChat.name || filename || 'Curso',
        messages: canonicalChat.messages,
        candidateIndices,
      });

      const selection = selectSignalMessagesAndFormat(canonicalChat.messages, {
        manualAdminNames: cleanManualAdmins,
        maxChars: 65_000,
        recentTailCount: 120,
        decisionScores: decisionResult.used ? decisionResult.scores : undefined,
        decisionThreshold: decisionResult.threshold,
        useDecisionUnion: decisionResult.used,
      });

      const exportSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          courseName: { type: Type.STRING },
          professor: { type: Type.STRING },
          schedule: { type: Type.STRING },
          modality: { type: Type.STRING },
          gradingWeights: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                weight: { type: Type.STRING },
              },
              required: ['label', 'weight'],
            },
          },
          teamPolicy: { type: Type.STRING },
          aiPolicy: { type: Type.STRING },
          summary: { type: Type.STRING },
          deadlines: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                dueDate: { type: Type.STRING },
                status: { type: Type.STRING },
                submissionChannel: { type: Type.STRING },
                requirements: { type: Type.STRING },
                sourceMessageIds: { type: Type.STRING },
              },
              required: [
                'title',
                'dueDate',
                'status',
                'submissionChannel',
                'requirements',
                'sourceMessageIds',
              ],
            },
          },
          projectRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
          technicalDeliverables: { type: Type.ARRAY, items: { type: Type.STRING } },
          conflictsOrOpenQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          unexportedReferences: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'courseName',
          'professor',
          'schedule',
          'modality',
          'gradingWeights',
          'teamPolicy',
          'aiPolicy',
          'summary',
          'deadlines',
          'projectRequirements',
          'technicalDeliverables',
          'conflictsOrOpenQuestions',
          'unexportedReferences',
        ],
      };

      const adminNote =
        selection.effectiveAdminNames.length > 0
          ? `Los mensajes marcados con [ADMIN] corresponden a administradores del grupo o docentes (${selection.effectiveAdminNames.join(', ')}); dales máxima prioridad ante contradicciones con otros estudiantes. `
          : '';

      const aiResponse = await generateStructuredJson({
        uid: req.authUser!.uid,
        thinkingDepth: 'medium',
        prompt: `Analiza la siguiente exportación curada de chat de Telegram de una materia universitaria (${canonicalChat.name || 'Curso'}). ${adminNote}Los mensajes marcados con [FIJADO] son avisos fijados y se incluyen las cadenas completas de respuesta (resp. #ID) hasta el mensaje raíz para preservar el contexto exacto.

Extrae con máxima precisión (basado únicamente en los mensajes):
- courseName, professor, schedule, modality (presencial, virtual o mixta).
- gradingWeights: plan de evaluación con etiqueta y porcentaje/puntos.
- teamPolicy (individual, parejas, grupos y tamaño) y aiPolicy (reglas sobre uso de IA si se mencionan).
- summary: resumen fiel del estado del curso.
- deadlines: TODAS las entregas, exámenes, prórrogas, cambios de fecha o cierres. Incluye siempre sourceMessageIds con los #ID exactos de respaldo. Si un mensaje posterior o de [ADMIN] cambia una fecha, conserva la fecha vigente y anota el cambio en requirements.
- projectRequirements y technicalDeliverables.
- conflictsOrOpenQuestions y unexportedReferences (PDFs, notas de voz .ogg o enlaces mencionados que no estén adjuntos/exportados).

Responde íntegramente en español.\n\nMENSAJES (${selection.selectedMessages} seleccionados de ${selection.totalMessages} totales):\n${selection.formattedText}`,
        geminiSchema: exportSchema,
        jsonShapeHint:
          '{"courseName": string, "professor": string, "schedule": string, "modality": string, "gradingWeights": [{"label": string, "weight": string}], "teamPolicy": string, "aiPolicy": string, "summary": string, "deadlines": [{"title": string, "dueDate": string, "status": string, "submissionChannel": string, "requirements": string, "sourceMessageIds": string}], "projectRequirements": string[], "technicalDeliverables": string[], "conflictsOrOpenQuestions": string[], "unexportedReferences": string[]}',
      });

      return res.json({
        analysis: aiResponse.data,
        messageCount: canonicalChat.messages.length,
        normalizedChatName: canonicalChat.name,
        sourceFormat: canonicalChat.sourceFormat,
        detectedAdmins: selection.effectiveAdminNames,
        selectionStats: {
          totalMessages: selection.totalMessages,
          selectedMessages: selection.selectedMessages,
          adminMessagesCount: selection.adminMessagesCount,
          dateMessagesCount: selection.dateMessagesCount,
          anchoredMessagesCount: selection.anchoredMessagesCount,
          decisionPromotedCount: selection.decisionPromotedCount,
          decisionOmittedCount: selection.decisionOmittedCount,
          replyChainAddedCount: selection.replyChainAddedCount,
          wasTrimmedForBudget: selection.wasTrimmedForBudget,
        },
        decisionScores: decisionResult.used ? decisionResult.scores : undefined,
        decisionMeta: {
          used: decisionResult.used,
          model: decisionResult.model,
          threshold: decisionResult.threshold,
          scoredCount: decisionResult.scoredCount,
          promotedCount: decisionResult.promotedCount,
          fallbackReason: decisionResult.fallbackReason,
        },
        model: aiResponse.model,
        provider: aiResponse.provider,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al analizar exportación.';
      console.error('Export analysis error:', message);
      return handleServerError(res, error, 'Error al analizar exportación.');
    }
  });

  app.post('/api/regenerate-report/start', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const body = (req.body || {}) as RegenerateReportInputBody;
      const started = await startBackgroundReportJob({ uid, body });
      return res.status(202).json(started);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo iniciar la generación del reporte.';
      console.error('Start background report error:', message);
      return handleServerError(res, error, 'No se pudo iniciar la generación del reporte.');
    }
  });

  app.get('/api/regenerate-report/status', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const jobId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : undefined;
      const status = await getReportJobStatus(uid, jobId);
      return res.json(status);
    } catch (error) {
      return handleServerError(res, error, 'No se pudo consultar el estado del reporte.');
    }
  });

  app.post('/api/regenerate-report', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const body = (req.body || {}) as RegenerateReportInputBody;
      const result = await runReportGenerationSync({ uid, body });
      return res.json({
        regenerated: result.regenerated,
        model: result.model,
        provider: result.provider,
        generatedAt: result.generatedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al regenerar el reporte.';
      console.error('Regenerate report error:', message);
      return handleServerError(res, error, 'Error al regenerar el reporte.');
    }
  });

  app.post('/api/ask-corpus', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const {
        question,
        selectedCourseIds,
        courseScope = 'all',
        history = [],
        liveCorpus,
      } = req.body as {
        question?: string;
        selectedCourseIds?: string[];
        courseScope?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        liveCorpus?: {
          chats?: StoredChatRecord[];
          audios?: VoiceNoteItem[];
          pdfs?: StoredPdfRecord[];
        };
      };

      const trimmedQuestion = (question || '').trim();
      if (!trimmedQuestion) {
        return res.status(400).json({ error: 'Escribe una pregunta para consultar el corpus.' });
      }

      if (Array.isArray(selectedCourseIds) && selectedCourseIds.length === 0) {
        return res.status(400).json({
          error: 'Selecciona al menos una materia o fuente (checkbox) para realizar la consulta.',
        });
      }

      const dbCorpus = isDbConnected() ? await loadUserCorpusForAi(uid) : null;
      const chats =
        dbCorpus && dbCorpus.chats.length > 0 ? dbCorpus.chats : liveCorpus?.chats || [];
      const audios =
        dbCorpus && dbCorpus.audios.length > 0 ? dbCorpus.audios : liveCorpus?.audios || [];
      const pdfs =
        dbCorpus && dbCorpus.pdfs.length > 0 ? dbCorpus.pdfs : liveCorpus?.pdfs || [];
      const moodle = dbCorpus?.moodle;

      const selectedSet = Array.isArray(selectedCourseIds)
        ? new Set(selectedCourseIds)
        : null;
      const useAllScope = !selectedSet && courseScope === 'all';

      const matchesCourse = (id: string, isGeneral = false) => {
        if (useAllScope) return true;
        if (selectedSet) {
          if (selectedSet.has('all')) return true;
          if (isGeneral && selectedSet.has('general')) return true;
          return selectedSet.has(id);
        }
        return id === courseScope || (isGeneral && courseScope === 'general');
      };

      const candidateSources: CorpusSourceCandidate[] = [];
      const searchedCourses: string[] = [];

      const scopedChats = chats.filter((c) => matchesCourse(c.courseId));
      for (const c of scopedChats) {
        searchedCourses.push(c.courseName);
        candidateSources.push({
          key: `chat:${c.id || c.courseId}:${candidateSources.length}`,
          label: `${c.courseName} (${c.telegramTitle})`,
          kind: 'chat',
          text: `=== CHAT: ${c.courseName} (${c.telegramTitle}, ${c.filename}, ${c.messageCount} mensajes) ===\n${c.formattedCorpus}`,
        });
      }

      const scopedAudios = audios.filter((a) =>
        matchesCourse(a.courseId, a.courseId === 'general' || Boolean(a.isCustom))
      );
      if (scopedAudios.length > 0) {
        const audioLines = scopedAudios.map(
          (a) =>
            `- [AUDIO ${a.filename} | ${a.courseName} | ${a.speaker} | ${a.recordedAt} | ${a.telegramMsgId}]: Resumen: ${a.verifiedSummary}. Puntos: ${(a.extractedPoints || []).join('; ')}.${a.transcript ? ` Transcripción literal: ${a.transcript}` : ''}`
        );
        candidateSources.push({
          key: 'audios:all',
          label: `Notas de voz (${scopedAudios.length})`,
          kind: 'audio',
          text: `=== NOTAS DE VOZ Y TRANSCRIPCIONES ===\n${audioLines.join('\n')}`,
        });
      }

      const scopedPdfs = pdfs.filter((p) => matchesCourse(p.courseId, p.courseId === 'general'));
      if (scopedPdfs.length > 0) {
        for (const p of scopedPdfs) {
          if (!searchedCourses.includes(p.courseName)) {
            searchedCourses.push(p.courseName);
          }
          candidateSources.push({
            key: `pdf:${p.id || p.filename}:${candidateSources.length}`,
            label: `${p.title} (${p.courseName})`,
            kind: 'pdf',
            text: `--- PDF: ${p.title} (${p.filename}, ${p.courseName}) ---\nResumen: ${p.summary}\nFechas: ${(p.keyDeadlines || []).join('; ')}\nRequisitos: ${(p.keyRequirements || []).join('; ')}\nTexto:\n${p.extractedText}`,
          });
        }
      }

      // Include synced UNETI Moodle data if 'moodle' is selected, 'all' is active, or a Moodle courseId matches
      const includeMoodleAll =
        useAllScope ||
        Boolean(selectedSet?.has('moodle') || selectedSet?.has('all')) ||
        courseScope === 'moodle';

      if (moodle && (moodle.courses.length > 0 || moodle.events.length > 0 || moodle.grades.length > 0)) {
        const matchingMoodleCourseIds = new Set(
          moodle.courses
            .filter(
              (mc) =>
                includeMoodleAll ||
                selectedSet?.has(`moodle-${mc.courseId}`) ||
                selectedSet?.has(String(mc.courseId))
            )
            .map((mc) => mc.courseId)
        );

        if (includeMoodleAll || matchingMoodleCourseIds.size > 0) {
          if (!searchedCourses.includes('UNETI Moodle')) {
            searchedCourses.push('UNETI Moodle');
          }
          const mCourses = moodle.courses.filter((c) => matchingMoodleCourseIds.has(c.courseId));
          const mEvents = moodle.events.filter(
            (e) => includeMoodleAll || matchingMoodleCourseIds.has(e.courseId)
          );
          const mGrades = moodle.grades.filter(
            (g) =>
              includeMoodleAll || (g.courseId !== null && matchingMoodleCourseIds.has(g.courseId))
          );

          const moodleBlock = [
            `=== AULA VIRTUAL UNETI MOODLE (Última sincronización: ${moodle.lastSyncedAt || 'reciente'}) ===`,
            `Cursos (${mCourses.length}): ${mCourses
              .map(
                (c) =>
                  `${c.fullname} (${c.shortname})${c.channelUrl ? ` · ${c.channelPlatform}: ${c.channelUrl}` : ''}`
              )
              .join(' | ')}`,
            `Entregas y eventos (${mEvents.length}):\n${mEvents
              .map(
                (e) =>
                  `- [${e.courseName}] ${e.title} (${e.eventType}, estado=${e.status}/${e.submissionStatus}, límite=${e.dueAt ? new Date(e.dueAt * 1000).toISOString().slice(0, 16) : 'Sin fecha'}): ${e.description}`
              )
              .join('\n')}`,
            `Calificaciones (${mGrades.length}):\n${mGrades
              .map(
                (g) =>
                  `- [${g.courseName}] ${g.assignmentName}: ${g.grade !== null ? `${g.grade}/${g.maxGrade ?? 20} (${g.percentage})` : 'Sin calificar'}`
              )
              .join('\n')}`,
          ].join('\n\n');

          candidateSources.push({
            key: 'moodle:snapshot',
            label: 'Aula Virtual UNETI Moodle',
            kind: 'moodle',
            text: moodleBlock,
          });
        }
      }

      if (candidateSources.length === 0) {
        return res.status(400).json({
          error:
            'No hay documentos, chats ni datos de Moodle en las fuentes seleccionadas para responder.',
        });
      }

      const rankingResult = await rankCorpusSourcesWithDecision({
        uid,
        question: trimmedQuestion,
        sources: candidateSources,
      });

      const sourceMap = new Map(candidateSources.map((s) => [s.key, s]));
      const corpusBlocks = rankingResult.selectedKeys
        .map((k) => sourceMap.get(k)?.text)
        .filter((t): t is string => Boolean(t));

      const recentHistoryText = history
        .slice(-6)
        .map((turn) => `${turn.role === 'user' ? 'Estudiante' : 'Asistente'}: ${turn.text}`)
        .join('\n');

      const systemInstruction = `Eres un asistente analítico estrictamente fundamentado en el corpus académico de UNETI proporcionado (chats de Telegram, notas de voz, documentos PDF y datos sincronizados de Moodle).
Reglas obligatorias:
1. Responde ÚNICAMENTE usando hechos verificables dentro del CORPUS proporcionado. Nunca inventes fechas, porcentajes, nombres de profesores ni requisitos externos.
2. Si el dato solicitado no aparece en el corpus, indícalo con honestidad y fija groundedStatus en "not_found" o "partial".
3. Responde en el MISMO IDIOMA en que el usuario formuló la pregunta (español o inglés), conservando citas textuales e identificadores exactos.
4. Incluye siempre citas concretas en "citations" con el nombre de la materia o documento, la referencia exacta y un extracto breve fiel al texto original.`;

      const promptParts = [
        recentHistoryText ? `HISTORIAL RECIENTE DE LA CONVERSACIÓN:\n${recentHistoryText}\n` : '',
        `PREGUNTA DEL USUARIO:\n${trimmedQuestion}\n`,
        `CORPUS COMPLETO VIGENTE:\n${corpusBlocks.join('\n\n')}`,
      ]
        .filter(Boolean)
        .join('\n');

      const askSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          answer: { type: Type.STRING },
          groundedStatus: { type: Type.STRING },
          citations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                courseName: { type: Type.STRING },
                messageRef: { type: Type.STRING },
                excerpt: { type: Type.STRING },
              },
              required: ['courseName', 'messageRef', 'excerpt'],
            },
          },
        },
        required: ['answer', 'groundedStatus', 'citations'],
      };

      const aiResponse = await generateStructuredJson<{
        answer?: string;
        groundedStatus?: string;
        citations?: Array<{ courseName: string; messageRef: string; excerpt: string }>;
      }>({
        uid,
        prompt: promptParts,
        systemInstruction,
        geminiSchema: askSchema,
        jsonShapeHint:
          '{"answer": string, "groundedStatus": "grounded" | "partial" | "not_found", "citations": [{"courseName": string, "messageRef": string, "excerpt": string}]}',
      });

      const parsed = aiResponse.data;
      const normalizedStatus =
        parsed.groundedStatus === 'partial' || parsed.groundedStatus === 'not_found'
          ? parsed.groundedStatus
          : 'grounded';

      return res.json({
        answer: parsed.answer || 'No se generó respuesta.',
        groundedStatus: normalizedStatus,
        citations: Array.isArray(parsed.citations) ? parsed.citations : [],
        model: aiResponse.model,
        provider: aiResponse.provider,
        searchedCourses,
        decisionMeta: {
          used: rankingResult.used,
          model: rankingResult.model,
          threshold: rankingResult.threshold,
          totalSources: rankingResult.totalSources,
          keptSources: rankingResult.keptSources,
          fallbackReason: rankingResult.fallbackReason,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al consultar el corpus.';
      console.error('Ask corpus error:', message);
      return handleServerError(res, error, 'Error al consultar el corpus.');
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/manifest.webmanifest') ||
            normalized.endsWith('/build-meta.json') ||
            /\/workbox-[^/]+\.js$/.test(normalized)
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/api/') ||
        /\.(js|mjs|css|png|jpg|jpeg|svg|ico|webp|woff2?|webmanifest|json)$/i.test(req.path)
      ) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`UNETI Tracker V2.0.0 escuchando en http://localhost:${PORT}`);
  });
}

startServer();
