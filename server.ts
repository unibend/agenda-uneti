import 'dotenv/config';
import { Type, type Schema } from '@google/genai';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { ObjectId } from 'mongodb';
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
import { createEmptyReportState } from './src/data/academicReportData.ts';
import {
  formatCanonicalMessages,
  normalizeTelegramExport,
} from './src/lib/telegramNormalizer.ts';
import {
  AiConfigurationError,
  SsrfBlockedError,
  generateStructuredJson,
  transcribeAudioWithUserProvider,
} from './src/server/ai/aiProviderService.ts';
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
import {
  clearMoodleConnection,
  deleteAllUserData,
  deleteUserAudio,
  deleteUserChat,
  deleteUserPdf,
  deleteUserThread,
  findGridFsFileForUser,
  getMoodleStatusPayload,
  hydrateUserWorkspace,
  isHostGeminiFallbackEnabled,
  loadUserCorpusForAi,
  saveMoodleConnection,
  saveUserCompletionMap,
  saveUserReportState,
  updateUserAiConfig,
  updateUserPreferences,
  upsertUserAudio,
  upsertUserChat,
  upsertUserPdf,
  upsertUserThread,
  type UpdateAiSettingsInput,
  type UserPreferences,
} from './src/server/db/repository.ts';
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
  const message = error instanceof Error ? error.message : fallbackMessage;
  return res.status(500).json({ error: message });
}

function sanitizeFilenameForHeader(name: string): string {
  return (name || 'archivo').replace(/[\r\n"]/g, '_');
}

async function startServer() {
  await initMongo();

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
      allowedHeaders: ['Content-Type', 'Authorization', 'Range'],
      exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
    })
  );

  app.use(express.json({ limit: '45mb' }));

  // Public health endpoint used by Render & top-bar server status indicator
  app.get('/api/health', async (_req, res) => {
    const dbStatus = await pingDb();
    return res.json({
      ok: true,
      version: '2.0.0',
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
      const saved = await upsertUserChat(req.authUser!.uid, chat);
      return res.json({ chat: saved });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el chat en MongoDB.');
    }
  });

  app.delete('/api/data/chats/:id', requireFirebaseAuth, async (req, res) => {
    try {
      await deleteUserChat(req.authUser!.uid, String(req.params.id || ''));
      return res.json({ ok: true });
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
      const saved = await upsertUserAudio(req.authUser!.uid, audio);
      return res.json({ audio: saved });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el audio en MongoDB.');
    }
  });

  app.delete('/api/data/audios/:id', requireFirebaseAuth, async (req, res) => {
    try {
      await deleteUserAudio(req.authUser!.uid, String(req.params.id || ''));
      return res.json({ ok: true });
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
      const saved = await upsertUserPdf(req.authUser!.uid, pdf);
      return res.json({ pdf: saved });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el PDF en MongoDB.');
    }
  });

  app.delete('/api/data/pdfs/:id', requireFirebaseAuth, async (req, res) => {
    try {
      await deleteUserPdf(req.authUser!.uid, String(req.params.id || ''));
      return res.json({ ok: true });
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
      if (!completionMap || typeof completionMap !== 'object') {
        return res.status(400).json({ error: 'Mapa de progreso inválido.' });
      }
      await saveUserCompletionMap(req.authUser!.uid, completionMap);
      return res.json({ ok: true });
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
      const saved = await upsertUserThread(req.authUser!.uid, thread);
      return res.json({ thread: saved });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo guardar el hilo en MongoDB.');
    }
  });

  app.delete('/api/data/threads/:id', requireFirebaseAuth, async (req, res) => {
    try {
      await deleteUserThread(req.authUser!.uid, String(req.params.id || ''));
      return res.json({ ok: true });
    } catch (error) {
      return handleServerError(res, error, 'No se pudo eliminar el hilo.');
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
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al analizar documento.';
      console.error('PDF/Image analysis error:', message);
      return handleServerError(res, error, 'Error al analizar documento.');
    }
  });

  app.post('/api/analyze-export', requireFirebaseAuth, async (req, res) => {
    try {
      const { chatJson, filename, relativePath } = req.body as {
        chatJson?: unknown;
        filename?: string;
        relativePath?: string;
      };
      const normalized = normalizeTelegramExport(chatJson, { filename, relativePath });
      if (!normalized.ok) {
        return res.status(400).json({
          error: `Exportación JSON de Telegram inválida: ${normalized.reason}`,
        });
      }

      const canonicalChat = normalized.chat;
      const formattedMessages = formatCanonicalMessages(canonicalChat.messages, {
        maxMessages: 260,
      });

      const exportSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          courseName: { type: Type.STRING },
          professor: { type: Type.STRING },
          schedule: { type: Type.STRING },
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
              required: ['title', 'dueDate', 'status', 'submissionChannel', 'requirements'],
            },
          },
          projectRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
          conflictsOrOpenQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'courseName',
          'professor',
          'schedule',
          'summary',
          'deadlines',
          'projectRequirements',
          'conflictsOrOpenQuestions',
        ],
      };

      const aiResponse = await generateStructuredJson({
        uid: req.authUser!.uid,
        prompt: `Analiza la siguiente exportación de chat de Telegram de una materia universitaria (${canonicalChat.name || 'Curso'}) y extrae todas las fechas límite, entregas, requisitos de proyecto, reglas de equipos, canales de entrega y conflictos o dudas abiertas. Incluye la información proveniente de temas (foros), encuestas, archivos adjuntos y eventos de servicio relevantes. Responde en español con máxima precisión basada únicamente en los mensajes.\n\nMENSAJES:\n${formattedMessages.slice(0, 65000)}`,
        geminiSchema: exportSchema,
        jsonShapeHint:
          '{"courseName": string, "professor": string, "schedule": string, "summary": string, "deadlines": [{"title": string, "dueDate": string, "status": string, "submissionChannel": string, "requirements": string, "sourceMessageIds": string}], "projectRequirements": string[], "conflictsOrOpenQuestions": string[]}',
      });

      return res.json({
        analysis: aiResponse.data,
        messageCount: canonicalChat.messages.length,
        normalizedChatName: canonicalChat.name,
        sourceFormat: canonicalChat.sourceFormat,
        model: aiResponse.model,
        provider: aiResponse.provider,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al analizar exportación.';
      console.error('Export analysis error:', message);
      return handleServerError(res, error, 'Error al analizar exportación.');
    }
  });

  app.post('/api/regenerate-report', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const body = (req.body || {}) as {
        chats?: StoredChatRecord[];
        audios?: VoiceNoteItem[];
        pdfs?: StoredPdfRecord[];
        currentCourses?: Array<Record<string, unknown>>;
        referenceDate?: string;
      };

      const dbData = isDbConnected() ? await loadUserCorpusForAi(uid) : null;
      const chats =
        dbData && dbData.chats.length > 0 ? dbData.chats : body.chats || [];
      const audios =
        dbData && dbData.audios.length > 0 ? dbData.audios : body.audios || [];
      const pdfs =
        dbData && dbData.pdfs.length > 0 ? dbData.pdfs : body.pdfs || [];
      const moodle = dbData?.moodle;
      const hasMoodle = Boolean(
        moodle &&
          (moodle.courses.length > 0 || moodle.events.length > 0 || moodle.grades.length > 0)
      );

      if (chats.length === 0 && audios.length === 0 && pdfs.length === 0 && !hasMoodle) {
        return res.status(400).json({
          error:
            'Agrega al menos un chat, audio, PDF o sincroniza UNETI Moodle antes de regenerar el reporte.',
        });
      }

      const referenceDate = body.referenceDate || new Date().toISOString().slice(0, 10);

      const chatDigest = chats
        .map(
          (c) =>
            `=== CHAT: ${c.courseName} (id=${c.courseId}, code=${c.courseCode}, archivo=${c.filename}, msgs=${c.messageCount}, rango=${c.dateRange}) ===\n${(c.formattedCorpus || '').slice(-26000)}`
        )
        .join('\n\n');

      const audioDigest = audios
        .map(
          (a) =>
            `- [${a.courseName} | ${a.speaker} | ${a.recordedAt} | ${a.filename}]: Resumen: ${a.verifiedSummary}. Puntos: ${(a.extractedPoints || []).join('; ')}.${a.transcript ? ` Transcripción literal: ${a.transcript}` : ''}`
        )
        .join('\n');

      const pdfDigest = pdfs
        .map(
          (p) =>
            `=== PDF: ${p.title} (${p.filename}, materia=${p.courseName}, courseId=${p.courseId}) ===\nResumen: ${p.summary}\nFechas clave: ${(p.keyDeadlines || []).join(' | ')}\nRequisitos: ${(p.keyRequirements || []).join(' | ')}\nDiscrepancias: ${(p.discrepancies || []).join(' | ')}\nContenido: ${(p.extractedText || '').slice(0, 6000)}`
        )
        .join('\n\n');

      const moodleDigest = hasMoodle
        ? [
            '=== DATOS OFICIALES DE UNETI MOODLE ===',
            `Cursos inscritos (${moodle!.courses.length}): ${moodle!.courses
              .map(
                (c) =>
                  `${c.fullname} [${c.shortname}]${c.channelUrl ? ` (Canal ${c.channelPlatform}: ${c.channelUrl})` : ''}`
              )
              .join(' | ')}`,
            `Eventos y tareas (${moodle!.events.length}):\n${moodle!.events
              .map(
                (ev) =>
                  `- [${ev.courseName}] ${ev.title} | Tipo=${ev.eventType} | Estado=${ev.status}/${ev.submissionStatus} | Fecha=${ev.dueAt ? new Date(ev.dueAt * 1000).toISOString().slice(0, 16) : 'Sin fecha'}`
              )
              .join('\n')}`,
            `Calificaciones (${moodle!.grades.length}):\n${moodle!.grades
              .map(
                (g) =>
                  `- [${g.courseName}] ${g.assignmentName}: ${g.grade !== null ? `${g.grade}/${g.maxGrade ?? 20}` : 'Sin calificar'}`
              )
              .join('\n')}`,
          ].join('\n\n')
        : '';

      const currentCourses =
        dbData && dbData.reportState.courses.length > 0
          ? dbData.reportState.courses
          : body.currentCourses || [];

      const courseSkeleton = JSON.stringify(
        currentCourses.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          telegramTitle: c.telegramTitle,
          exportFile: c.exportFile,
          messageCount: c.messageCount,
          dateRange: c.dateRange,
        }))
      );

      const prompt = `Eres un auditor académico de precisión para UNETI. Fecha de corte actual: ${referenceDate}.
Debes REGENERAR por completo el modelo consolidado del dashboard y el informe ejecutivo sintetizando TODAS las fuentes vigentes entregadas abajo:
1. Chats de Telegram almacenados.
2. Notas de voz y sus transcripciones.
3. Documentos PDF cargados.
4. Datos oficiales sincronizados desde UNETI Moodle (cursos, calificaciones y entregas).

Reglas críticas:
- Usa los courseId exactos existentes cuando aplique (${courseSkeleton}) o crea ids consistentes tipo slug para nuevas materias detectadas.
- Detecta explícitamente conflictos entre plataformas (Moodle vs Telegram vs PDFs).
- Mantén "severity" de deadlines estrictamente en uno de: "critical", "upcoming", "postponed", "ongoing", "unconfirmed".
- Mantén "severity" de discrepancies estrictamente en uno de: "high", "medium", "low".
- Responde íntegramente en español claro y profesional.

FUENTES DE CHATS:
${chatDigest || '(Sin chats)'}

NOTAS DE VOZ Y TRANSCRIPCIONES (${audios.length} totales):
${audioDigest || '(Sin audios)'}

DOCUMENTOS PDF ANALIZADOS (${pdfs.length} totales):
${pdfDigest || '(Sin PDFs)'}

${moodleDigest}`;

      const reportSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          deadlines: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                courseId: { type: Type.STRING },
                courseCode: { type: Type.STRING },
                courseName: { type: Type.STRING },
                title: { type: Type.STRING },
                dueDate: { type: Type.STRING },
                displayDate: { type: Type.STRING },
                severity: { type: Type.STRING },
                submissionChannel: { type: Type.STRING },
                modality: { type: Type.STRING },
                weight: { type: Type.STRING },
                requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                discrepancyNote: { type: Type.STRING },
                sourceMessages: { type: Type.STRING },
              },
              required: [
                'id',
                'courseId',
                'courseCode',
                'courseName',
                'title',
                'dueDate',
                'displayDate',
                'severity',
                'submissionChannel',
                'modality',
                'requirements',
                'sourceMessages',
              ],
            },
          },
          courses: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                code: { type: Type.STRING },
                name: { type: Type.STRING },
                telegramTitle: { type: Type.STRING },
                exportFile: { type: Type.STRING },
                messageCount: { type: Type.INTEGER },
                dateRange: { type: Type.STRING },
                professor: { type: Type.STRING },
                schedule: { type: Type.STRING },
                scheduleChangeNote: { type: Type.STRING },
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
                submissionChannels: { type: Type.ARRAY, items: { type: Type.STRING } },
                aiPolicy: { type: Type.STRING },
                projectRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
                technicalDeliverables: { type: Type.ARRAY, items: { type: Type.STRING } },
                openQuestionsAndRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
                unexportedReferences: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'id',
                'code',
                'name',
                'telegramTitle',
                'exportFile',
                'messageCount',
                'dateRange',
                'professor',
                'schedule',
                'modality',
                'gradingWeights',
                'teamPolicy',
                'submissionChannels',
                'aiPolicy',
                'projectRequirements',
                'technicalDeliverables',
                'openQuestionsAndRisks',
                'unexportedReferences',
              ],
            },
          },
          discrepancies: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                courseId: { type: Type.STRING },
                courseName: { type: Type.STRING },
                severity: { type: Type.STRING },
                title: { type: Type.STRING },
                conflictDetail: { type: Type.STRING },
                evidenceMessages: { type: Type.STRING },
                recommendedAction: { type: Type.STRING },
              },
              required: [
                'id',
                'courseId',
                'courseName',
                'severity',
                'title',
                'conflictDetail',
                'evidenceMessages',
                'recommendedAction',
              ],
            },
          },
          missingArtifacts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                courseName: { type: Type.STRING },
                artifactName: { type: Type.STRING },
                artifactType: { type: Type.STRING },
                context: { type: Type.STRING },
                sourceMessage: { type: Type.STRING },
              },
              required: [
                'courseName',
                'artifactName',
                'artifactType',
                'context',
                'sourceMessage',
              ],
            },
          },
        },
        required: [
          'executiveSummary',
          'deadlines',
          'courses',
          'discrepancies',
          'missingArtifacts',
        ],
      };

      const aiResponse = await generateStructuredJson<{
        executiveSummary?: string;
        deadlines?: AcademicReportState['deadlines'];
        courses?: AcademicReportState['courses'];
        discrepancies?: AcademicReportState['discrepancies'];
        missingArtifacts?: AcademicReportState['missingArtifacts'];
      }>({
        uid,
        prompt,
        geminiSchema: reportSchema,
        jsonShapeHint:
          '{"executiveSummary": string, "deadlines": [...], "courses": [...], "discrepancies": [...], "missingArtifacts": [...]}',
      });

      const regenerated = aiResponse.data;
      const generatedAt = new Date().toISOString();

      if (dbData) {
        const prevReport = dbData.reportState || createEmptyReportState();
        const nextMissing = Array.isArray(regenerated.missingArtifacts)
          ? regenerated.missingArtifacts
          : prevReport.missingArtifacts;
        const totalMessages = chats.reduce((acc, c) => acc + (c.messageCount || 0), 0);
        const totalVoiceRefs = chats.reduce((acc, c) => acc + (c.voiceRefsCount || 0), 0);
        const seededAudioCount = audios.filter((a) => !a.isCustom).length;

        const nextReportState: AcademicReportState = {
          version: (prevReport.version || 1) + 1,
          generatedAt,
          generatedBy: 'gemini-regenerated',
          executiveSummary: regenerated.executiveSummary || prevReport.executiveSummary,
          auditStats: {
            totalChatsAnalyzed: chats.length,
            totalMessagesProcessed: totalMessages,
            totalVoiceFilesAvailable: audios.length,
            totalPdfDocuments: pdfs.length,
            unexportedVoiceNotesCount: Math.max(0, totalVoiceRefs - seededAudioCount),
            unexportedPdfCount: nextMissing.filter((item) => item.artifactType === 'PDF').length,
            dateWindow: referenceDate,
          },
          deadlines:
            Array.isArray(regenerated.deadlines) && regenerated.deadlines.length > 0
              ? regenerated.deadlines
              : prevReport.deadlines,
          courses:
            Array.isArray(regenerated.courses) && regenerated.courses.length > 0
              ? regenerated.courses
              : prevReport.courses,
          discrepancies: Array.isArray(regenerated.discrepancies)
            ? regenerated.discrepancies
            : prevReport.discrepancies,
          missingArtifacts: nextMissing,
        };
        await saveUserReportState(uid, nextReportState, false);
      }

      return res.json({
        regenerated,
        model: aiResponse.model,
        provider: aiResponse.provider,
        generatedAt,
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

      const corpusBlocks: string[] = [];
      const searchedCourses: string[] = [];

      const scopedChats = chats.filter((c) => matchesCourse(c.courseId));
      for (const c of scopedChats) {
        searchedCourses.push(c.courseName);
        corpusBlocks.push(
          `=== CHAT: ${c.courseName} (${c.telegramTitle}, ${c.filename}, ${c.messageCount} mensajes) ===\n${c.formattedCorpus}`
        );
      }

      const scopedAudios = audios.filter((a) =>
        matchesCourse(a.courseId, a.courseId === 'general' || Boolean(a.isCustom))
      );
      if (scopedAudios.length > 0) {
        const audioLines = scopedAudios.map(
          (a) =>
            `- [AUDIO ${a.filename} | ${a.courseName} | ${a.speaker} | ${a.recordedAt} | ${a.telegramMsgId}]: Resumen: ${a.verifiedSummary}. Puntos: ${(a.extractedPoints || []).join('; ')}.${a.transcript ? ` Transcripción literal: ${a.transcript}` : ''}`
        );
        corpusBlocks.push(`=== NOTAS DE VOZ Y TRANSCRIPCIONES ===\n${audioLines.join('\n')}`);
      }

      const scopedPdfs = pdfs.filter((p) => matchesCourse(p.courseId, p.courseId === 'general'));
      if (scopedPdfs.length > 0) {
        for (const p of scopedPdfs) {
          if (!searchedCourses.includes(p.courseName)) {
            searchedCourses.push(p.courseName);
          }
        }
        const pdfLines = scopedPdfs.map(
          (p) =>
            `--- PDF: ${p.title} (${p.filename}, ${p.courseName}) ---\nResumen: ${p.summary}\nFechas: ${(p.keyDeadlines || []).join('; ')}\nRequisitos: ${(p.keyRequirements || []).join('; ')}\nTexto:\n${p.extractedText}`
        );
        corpusBlocks.push(`=== DOCUMENTOS PDF CARGADOS ===\n${pdfLines.join('\n\n')}`);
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

          corpusBlocks.push(moodleBlock);
        }
      }

      if (corpusBlocks.length === 0) {
        return res.status(400).json({
          error:
            'No hay documentos, chats ni datos de Moodle en las fuentes seleccionadas para responder.',
        });
      }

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
