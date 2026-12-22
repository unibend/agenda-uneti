import { ObjectId } from 'mongodb';
import { Readable } from 'node:stream';
import type {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  MoodleChangeEvent,
  MoodleCourse,
  MoodleGradeItem,
  MoodleRawApiDump,
  MoodleSnapshotPayload,
  MoodleUpcomingEvent,
  ReportJobSummary,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../../types/academic.ts';
import { createEmptyReportState } from '../../data/academicReportData.ts';
import {
  buildCourseSummaries,
  LOCKED_UNETI_CAMPUS_URL,
} from '../moodle/moodleTypes.ts';
import {
  decryptSecret,
  encryptSecret,
  maskEncryptedSecret,
  signMediaToken,
} from '../security/crypto.ts';
import { getGridFsBucket, requireDb } from './mongo.ts';

export type AiProviderKind = 'gemini' | 'openai-compatible';
export type SttProviderKind = 'gemini' | 'groq' | 'openai-compatible';
export type DecisionModelId = 'gemini-decision-2' | 'gemini-decision-1' | '';

export interface UserPreferences {
  autoConnectServer: boolean;
  compactMode: boolean;
  displayName: string;
  courseNicknames?: Record<string, string>;
}

export interface UserConfigDocument {
  userId: string;
  email: string;
  aiProvider: AiProviderKind;
  geminiModel: string;
  openAiBaseUrl: string;
  openAiModel: string;
  aiSameModelRetries: number;
  aiFallbackEnabled: boolean;
  aiFallbackModel: string;
  aiFallbackRetries: number;
  decisionEnabled?: boolean;
  decisionModel?: DecisionModelId;
  decisionThreshold?: number;
  sttProvider: SttProviderKind;
  sttModel: string;
  encryptedKeys: {
    gemini: string;
    openAi: string;
    groq: string;
  };
  moodleBaseUrl: string;
  moodleUsername: string;
  encryptedMoodleToken: string;
  moodleUseMock?: boolean;
  moodleMockStep?: number;
  moodleLastSyncedAt?: string;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUserConfigSummary {
  aiProvider: AiProviderKind;
  geminiModel: string;
  openAiBaseUrl: string;
  openAiModel: string;
  aiSameModelRetries: number;
  aiFallbackEnabled: boolean;
  aiFallbackModel: string;
  aiFallbackRetries: number;
  decisionEnabled: boolean;
  decisionModel: DecisionModelId;
  decisionThreshold: number;
  sttProvider: SttProviderKind;
  sttModel: string;
  hasGeminiKey: boolean;
  hasOpenAiKey: boolean;
  hasGroqKey: boolean;
  hasMoodleCredentials: boolean;
  maskedKeys: {
    gemini: string;
    openAi: string;
    groq: string;
  };
  moodleBaseUrl: string;
  moodleUsername: string;
  moodleUseMock: boolean;
  moodleLastSyncedAt: string;
  preferences: UserPreferences;
}

export interface WorkspaceHydrationPayload {
  user: {
    uid: string;
    email: string;
  };
  config: PublicUserConfigSummary;
  hostGeminiFallbackEnabled: boolean;
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  threads: AskChatThread[];
  reportState: AcademicReportState;
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt?: Record<string, string>;
  pendingRegeneration: boolean;
  moodle: MoodleSnapshotPayload;
  activeReportJob?: ReportJobSummary | null;
}

export interface MoodleSnapshotDocument {
  userId: string;
  username: string;
  useMock: boolean;
  isInitialSync: boolean;
  lastSyncedAt: string;
  courses: MoodleCourse[];
  grades: MoodleGradeItem[];
  events: MoodleUpcomingEvent[];
  rawDumps?: MoodleRawApiDump[];
}

export interface MoodleChangeDocument extends MoodleChangeEvent {
  userId: string;
  syncRunAt: string;
}

interface ReportWrapperDocument {
  userId: string;
  reportState: AcademicReportState;
  pendingRegeneration: boolean;
  updatedAt: string;
}

interface CompletionMapDocument {
  userId: string;
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt?: Record<string, string>;
  updatedAt: string;
}

export function isHostGeminiFallbackEnabled(): boolean {
  return (
    process.env.ALLOW_HOST_GEMINI_FALLBACK?.trim().toLowerCase() === 'true' &&
    Boolean(process.env.GEMINI_API_KEY?.trim())
  );
}

export function assertCleanUid(uid: string): string {
  const clean = typeof uid === 'string' ? uid.trim() : '';
  if (!clean || clean.length > 128 || clean.includes('$')) {
    throw new Error('Identificador de usuario inválido.');
  }
  return clean;
}

function clampRetryCount(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(5, Math.max(0, Math.round(value)));
}

function clampDecisionThresholdValue(value: unknown, fallback = 0.35): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(0.9, Math.max(0.1, value));
  return Math.round(clamped * 100) / 100;
}

function normalizeDecisionModelValue(value: unknown): DecisionModelId {
  if (value === 'gemini-decision-1') return 'gemini-decision-1';
  if (value === 'gemini-decision-2') return 'gemini-decision-2';
  if (value === '') return '';
  return 'gemini-decision-2';
}

function createDefaultUserConfig(uid: string, email = ''): UserConfigDocument {
  const now = new Date().toISOString();
  return {
    userId: uid,
    email,
    aiProvider: 'gemini',
    geminiModel: 'gemini-helium',
    openAiBaseUrl: '',
    openAiModel: '',
    aiSameModelRetries: 2,
    aiFallbackEnabled: false,
    aiFallbackModel: 'gemini-3.5-flash-lite',
    aiFallbackRetries: 1,
    decisionEnabled: true,
    decisionModel: 'gemini-decision-2',
    decisionThreshold: 0.35,
    sttProvider: 'gemini',
    sttModel: 'gemini-3.5-transcribe',
    encryptedKeys: {
      gemini: '',
      openAi: '',
      groq: '',
    },
    moodleBaseUrl: LOCKED_UNETI_CAMPUS_URL,
    moodleUsername: '',
    encryptedMoodleToken: '',
    moodleUseMock: false,
    moodleMockStep: 0,
    moodleLastSyncedAt: '',
    preferences: {
      autoConnectServer: true,
      compactMode: false,
      displayName: '',
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function buildPublicConfigSummary(doc: UserConfigDocument): PublicUserConfigSummary {
  return {
    aiProvider: doc.aiProvider,
    geminiModel: doc.geminiModel || 'gemini-helium',
    openAiBaseUrl: doc.openAiBaseUrl || '',
    openAiModel: doc.openAiModel || '',
    aiSameModelRetries: clampRetryCount(doc.aiSameModelRetries, 2),
    aiFallbackEnabled: typeof doc.aiFallbackEnabled === 'boolean' ? doc.aiFallbackEnabled : false,
    aiFallbackModel:
      typeof doc.aiFallbackModel === 'string' && doc.aiFallbackModel.trim()
        ? doc.aiFallbackModel.trim()
        : 'gemini-3.5-flash-lite',
    aiFallbackRetries: clampRetryCount(doc.aiFallbackRetries, 1),
    decisionEnabled: doc.decisionEnabled !== false,
    decisionModel:
      doc.decisionModel === undefined
        ? 'gemini-decision-2'
        : normalizeDecisionModelValue(doc.decisionModel),
    decisionThreshold: clampDecisionThresholdValue(doc.decisionThreshold, 0.35),
    sttProvider: doc.sttProvider || 'gemini',
    sttModel: doc.sttModel || 'gemini-3.5-transcribe',
    hasGeminiKey: Boolean(doc.encryptedKeys?.gemini),
    hasOpenAiKey: Boolean(doc.encryptedKeys?.openAi),
    hasGroqKey: Boolean(doc.encryptedKeys?.groq),
    hasMoodleCredentials: Boolean(doc.encryptedMoodleToken),
    maskedKeys: {
      gemini: maskEncryptedSecret(doc.encryptedKeys?.gemini),
      openAi: maskEncryptedSecret(doc.encryptedKeys?.openAi),
      groq: maskEncryptedSecret(doc.encryptedKeys?.groq),
    },
    moodleBaseUrl: LOCKED_UNETI_CAMPUS_URL,
    moodleUsername: doc.moodleUsername || '',
    moodleUseMock: Boolean(doc.moodleUseMock),
    moodleLastSyncedAt: doc.moodleLastSyncedAt || '',
    preferences: {
      autoConnectServer: Boolean(doc.preferences?.autoConnectServer ?? true),
      compactMode: Boolean(doc.preferences?.compactMode ?? false),
      displayName: String(doc.preferences?.displayName || ''),
      courseNicknames:
        doc.preferences?.courseNicknames && typeof doc.preferences.courseNicknames === 'object'
          ? doc.preferences.courseNicknames
          : {},
    },
  };
}

export async function getOrCreateUserConfig(
  rawUid: string,
  email = ''
): Promise<UserConfigDocument> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const col = db.collection<UserConfigDocument>('user_configs');

  const existing = await col.findOne({ userId: uid });
  if (existing) {
    const needsBaseUrlFix = existing.moodleBaseUrl !== LOCKED_UNETI_CAMPUS_URL;
    const needsEmailFix = Boolean(email && existing.email !== email);
    if (needsBaseUrlFix || needsEmailFix) {
      const updates: Partial<UserConfigDocument> = {
        moodleBaseUrl: LOCKED_UNETI_CAMPUS_URL,
        updatedAt: new Date().toISOString(),
      };
      if (needsEmailFix) updates.email = email;
      await col.updateOne({ userId: uid }, { $set: updates });
      return { ...existing, ...updates };
    }
    return existing;
  }

  const created = createDefaultUserConfig(uid, email);
  await col.insertOne(created);
  return created;
}

export async function getDecryptedUserSecrets(rawUid: string): Promise<{
  config: UserConfigDocument;
  geminiKey: string;
  openAiKey: string;
  groqKey: string;
  moodleToken: string;
}> {
  const config = await getOrCreateUserConfig(rawUid);
  return {
    config,
    geminiKey: decryptSecret(config.encryptedKeys?.gemini),
    openAiKey: decryptSecret(config.encryptedKeys?.openAi),
    groqKey: decryptSecret(config.encryptedKeys?.groq),
    moodleToken: decryptSecret(config.encryptedMoodleToken),
  };
}

export async function updateUserPreferences(
  rawUid: string,
  input: Partial<UserPreferences>
): Promise<PublicUserConfigSummary> {
  const uid = assertCleanUid(rawUid);
  const current = await getOrCreateUserConfig(uid);
  const db = requireDb();

  let nextNicknames: Record<string, string> =
    current.preferences.courseNicknames && typeof current.preferences.courseNicknames === 'object'
      ? { ...current.preferences.courseNicknames }
      : {};
  if (input.courseNicknames && typeof input.courseNicknames === 'object') {
    nextNicknames = {};
    for (const [k, v] of Object.entries(input.courseNicknames)) {
      const cleanKey = String(k || '').trim().slice(0, 80);
      const cleanVal = String(v || '').trim().slice(0, 48);
      if (cleanKey && cleanVal) {
        nextNicknames[cleanKey] = cleanVal;
      }
    }
  }

  const nextPreferences: UserPreferences = {
    autoConnectServer:
      typeof input.autoConnectServer === 'boolean'
        ? input.autoConnectServer
        : current.preferences.autoConnectServer,
    compactMode:
      typeof input.compactMode === 'boolean'
        ? input.compactMode
        : current.preferences.compactMode,
    displayName:
      typeof input.displayName === 'string'
        ? input.displayName.trim().slice(0, 80)
        : current.preferences.displayName,
    courseNicknames: nextNicknames,
  };

  const now = new Date().toISOString();
  await db.collection<UserConfigDocument>('user_configs').updateOne(
    { userId: uid },
    {
      $set: {
        preferences: nextPreferences,
        updatedAt: now,
      },
    }
  );

  return buildPublicConfigSummary({
    ...current,
    preferences: nextPreferences,
    updatedAt: now,
  });
}

export interface UpdateAiSettingsInput {
  aiProvider?: AiProviderKind;
  geminiModel?: string;
  openAiBaseUrl?: string;
  openAiModel?: string;
  aiSameModelRetries?: number;
  aiFallbackEnabled?: boolean;
  aiFallbackModel?: string;
  aiFallbackRetries?: number;
  decisionEnabled?: boolean;
  decisionModel?: DecisionModelId;
  decisionThreshold?: number;
  sttProvider?: SttProviderKind;
  sttModel?: string;
  geminiApiKey?: string;
  openAiApiKey?: string;
  groqApiKey?: string;
  clearGeminiKey?: boolean;
  clearOpenAiKey?: boolean;
  clearGroqKey?: boolean;
}

function validateSafeEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL del proveedor OpenAI-compatible no es válida.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('La URL del proveedor debe usar http:// o https://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('No se permiten direcciones privadas o locales en el endpoint de IA.');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new Error('En producción, la URL del proveedor OpenAI-compatible debe usar https://.');
  }
  return trimmed.replace(/\/+$/, '');
}

export async function updateUserAiConfig(
  rawUid: string,
  input: UpdateAiSettingsInput
): Promise<PublicUserConfigSummary> {
  const uid = assertCleanUid(rawUid);
  const current = await getOrCreateUserConfig(uid);
  const db = requireDb();

  const aiProvider: AiProviderKind =
    input.aiProvider === 'openai-compatible'
      ? 'openai-compatible'
      : input.aiProvider === 'gemini'
        ? 'gemini'
        : current.aiProvider;

  const sttProvider: SttProviderKind =
    input.sttProvider === 'groq' ||
    input.sttProvider === 'openai-compatible' ||
    input.sttProvider === 'gemini'
      ? input.sttProvider
      : current.sttProvider;

  const geminiModel =
    typeof input.geminiModel === 'string' && input.geminiModel.trim()
      ? input.geminiModel.trim().slice(0, 120)
      : current.geminiModel;

  const openAiBaseUrl =
    typeof input.openAiBaseUrl === 'string'
      ? validateSafeEndpointUrl(input.openAiBaseUrl)
      : current.openAiBaseUrl;

  const openAiModel =
    typeof input.openAiModel === 'string'
      ? input.openAiModel.trim().slice(0, 120)
      : current.openAiModel;

  const sttModel =
    typeof input.sttModel === 'string' && input.sttModel.trim()
      ? input.sttModel.trim().slice(0, 120)
      : current.sttModel;

  const aiSameModelRetries =
    input.aiSameModelRetries !== undefined
      ? clampRetryCount(input.aiSameModelRetries, 2)
      : clampRetryCount(current.aiSameModelRetries, 2);

  const aiFallbackEnabled =
    typeof input.aiFallbackEnabled === 'boolean'
      ? input.aiFallbackEnabled
      : Boolean(current.aiFallbackEnabled);

  const aiFallbackModel =
    typeof input.aiFallbackModel === 'string'
      ? input.aiFallbackModel.trim().slice(0, 120)
      : typeof current.aiFallbackModel === 'string' && current.aiFallbackModel.trim()
        ? current.aiFallbackModel.trim()
        : 'gemini-3.5-flash-lite';

  const aiFallbackRetries =
    input.aiFallbackRetries !== undefined
      ? clampRetryCount(input.aiFallbackRetries, 1)
      : clampRetryCount(current.aiFallbackRetries, 1);

  const decisionEnabled =
    typeof input.decisionEnabled === 'boolean'
      ? input.decisionEnabled
      : current.decisionEnabled !== false;

  const decisionModel: DecisionModelId =
    input.decisionModel !== undefined
      ? normalizeDecisionModelValue(input.decisionModel)
      : current.decisionModel === undefined
        ? 'gemini-decision-2'
        : normalizeDecisionModelValue(current.decisionModel);

  const decisionThreshold =
    input.decisionThreshold !== undefined
      ? clampDecisionThresholdValue(input.decisionThreshold, 0.35)
      : clampDecisionThresholdValue(current.decisionThreshold, 0.35);

  const nextEncryptedKeys = {
    gemini: input.clearGeminiKey
      ? ''
      : typeof input.geminiApiKey === 'string' && input.geminiApiKey.trim()
        ? encryptSecret(input.geminiApiKey)
        : current.encryptedKeys.gemini,
    openAi: input.clearOpenAiKey
      ? ''
      : typeof input.openAiApiKey === 'string' && input.openAiApiKey.trim()
        ? encryptSecret(input.openAiApiKey)
        : current.encryptedKeys.openAi,
    groq: input.clearGroqKey
      ? ''
      : typeof input.groqApiKey === 'string' && input.groqApiKey.trim()
        ? encryptSecret(input.groqApiKey)
        : current.encryptedKeys.groq,
  };

  const now = new Date().toISOString();
  await db.collection<UserConfigDocument>('user_configs').updateOne(
    { userId: uid },
    {
      $set: {
        aiProvider,
        geminiModel,
        openAiBaseUrl,
        openAiModel,
        aiSameModelRetries,
        aiFallbackEnabled,
        aiFallbackModel,
        aiFallbackRetries,
        decisionEnabled,
        decisionModel,
        decisionThreshold,
        sttProvider,
        sttModel,
        encryptedKeys: nextEncryptedKeys,
        updatedAt: now,
      },
    }
  );

  return buildPublicConfigSummary({
    ...current,
    aiProvider,
    geminiModel,
    openAiBaseUrl,
    openAiModel,
    aiSameModelRetries,
    aiFallbackEnabled,
    aiFallbackModel,
    aiFallbackRetries,
    decisionEnabled,
    decisionModel,
    decisionThreshold,
    sttProvider,
    sttModel,
    encryptedKeys: nextEncryptedKeys,
    updatedAt: now,
  });
}

// ============================================================
// Moodle Persistence
// ============================================================

export async function saveMoodleConnection(params: {
  uid: string;
  username: string;
  token: string;
  useMock: boolean;
}): Promise<PublicUserConfigSummary> {
  const uid = assertCleanUid(params.uid);
  const current = await getOrCreateUserConfig(uid);
  const db = requireDb();
  const now = new Date().toISOString();
  const encryptedMoodleToken = encryptSecret(params.token);

  await db.collection<UserConfigDocument>('user_configs').updateOne(
    { userId: uid },
    {
      $set: {
        moodleBaseUrl: LOCKED_UNETI_CAMPUS_URL,
        moodleUsername: params.username,
        encryptedMoodleToken,
        moodleUseMock: params.useMock,
        updatedAt: now,
      },
    }
  );

  return buildPublicConfigSummary({
    ...current,
    moodleBaseUrl: LOCKED_UNETI_CAMPUS_URL,
    moodleUsername: params.username,
    encryptedMoodleToken,
    moodleUseMock: params.useMock,
    updatedAt: now,
  });
}

export async function clearMoodleConnection(
  rawUid: string,
  clearSnapshot = false
): Promise<PublicUserConfigSummary> {
  const uid = assertCleanUid(rawUid);
  const current = await getOrCreateUserConfig(uid);
  const db = requireDb();
  const now = new Date().toISOString();

  await db.collection<UserConfigDocument>('user_configs').updateOne(
    { userId: uid },
    {
      $set: {
        moodleUsername: '',
        encryptedMoodleToken: '',
        moodleUseMock: false,
        moodleMockStep: 0,
        moodleLastSyncedAt: '',
        updatedAt: now,
      },
    }
  );

  if (clearSnapshot) {
    await Promise.all([
      db.collection('moodle_snapshots').deleteMany({ userId: uid }),
      db.collection('moodle_changes').deleteMany({ userId: uid }),
    ]);
  }

  return buildPublicConfigSummary({
    ...current,
    moodleUsername: '',
    encryptedMoodleToken: '',
    moodleUseMock: false,
    moodleMockStep: 0,
    moodleLastSyncedAt: '',
    updatedAt: now,
  });
}

export async function getMoodleSnapshotDoc(
  rawUid: string
): Promise<MoodleSnapshotDocument | null> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  return db.collection<MoodleSnapshotDocument>('moodle_snapshots').findOne({ userId: uid });
}

export async function saveMoodleSnapshotAndChanges(params: {
  uid: string;
  username: string;
  useMock: boolean;
  mockStep?: number;
  isInitialSync: boolean;
  syncedAt: string;
  courses: MoodleCourse[];
  grades: MoodleGradeItem[];
  events: MoodleUpcomingEvent[];
  changes: MoodleChangeEvent[];
  rawDumps: MoodleRawApiDump[];
}): Promise<void> {
  const uid = assertCleanUid(params.uid);
  const db = requireDb();
  const nowIso = new Date().toISOString();

  await db.collection<MoodleSnapshotDocument>('moodle_snapshots').updateOne(
    { userId: uid },
    {
      $set: {
        userId: uid,
        username: params.username,
        useMock: params.useMock,
        isInitialSync: params.isInitialSync,
        lastSyncedAt: params.syncedAt,
        courses: params.courses,
        grades: params.grades,
        events: params.events,
        rawDumps: params.rawDumps.slice(0, 40),
      },
    },
    { upsert: true }
  );

  if (params.changes.length > 0) {
    const changeDocs: MoodleChangeDocument[] = params.changes.map((c) => ({
      ...c,
      userId: uid,
      syncRunAt: nowIso,
    }));
    await db.collection<MoodleChangeDocument>('moodle_changes').insertMany(changeDocs);
  }

  const configSet: Partial<UserConfigDocument> = {
    moodleLastSyncedAt: params.syncedAt,
    moodleUseMock: params.useMock,
    updatedAt: nowIso,
  };
  if (typeof params.mockStep === 'number') {
    configSet.moodleMockStep = params.mockStep;
  }

  await db.collection<UserConfigDocument>('user_configs').updateOne(
    { userId: uid },
    { $set: configSet }
  );

  await setUserPendingRegeneration(uid, true);
}

export async function getMoodleStatusPayload(
  rawUid: string,
  configOverride?: UserConfigDocument
): Promise<MoodleSnapshotPayload> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const [config, snapshot, recentChangeDocs] = await Promise.all([
    configOverride ? Promise.resolve(configOverride) : getOrCreateUserConfig(uid),
    db.collection<MoodleSnapshotDocument>('moodle_snapshots').findOne({ userId: uid }),
    db
      .collection<MoodleChangeDocument>('moodle_changes')
      .find({ userId: uid }, { projection: { _id: 0, userId: 0, syncRunAt: 0 } })
      .sort({ detectedAt: -1 })
      .limit(50)
      .toArray(),
  ]);

  const grades = snapshot?.grades || [];
  return {
    connected: Boolean(config.encryptedMoodleToken) || Boolean(config.moodleUseMock),
    useMock: Boolean(config.moodleUseMock),
    username: config.moodleUsername || snapshot?.username || '',
    baseUrl: LOCKED_UNETI_CAMPUS_URL,
    lastSyncedAt: snapshot?.lastSyncedAt || config.moodleLastSyncedAt || '',
    isInitialSync: Boolean(snapshot?.isInitialSync),
    courses: snapshot?.courses || [],
    grades,
    gradeSummaries: buildCourseSummaries(grades),
    events: snapshot?.events || [],
    recentChanges: recentChangeDocs as MoodleChangeEvent[],
  };
}

// ============================================================
// GridFS Media Helpers & Signed Playback URLs
// ============================================================

export function attachSignedMediaToAudio(uid: string, audio: VoiceNoteItem): VoiceNoteItem {
  if (!audio.gridFsFileId) return audio;
  const mt = signMediaToken(uid, audio.gridFsFileId, 3600);
  return {
    ...audio,
    audioUrl: `/api/media/${audio.gridFsFileId}?mt=${encodeURIComponent(mt)}`,
  };
}

export function attachSignedMediaToPdf(uid: string, pdf: StoredPdfRecord): StoredPdfRecord {
  if (!pdf.gridFsFileId) return pdf;
  const mt = signMediaToken(uid, pdf.gridFsFileId, 3600);
  return {
    ...pdf,
    pdfUrl: `/api/media/${pdf.gridFsFileId}?mt=${encodeURIComponent(mt)}`,
  };
}

export async function uploadBufferToGridFs(params: {
  uid: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
  kind: 'audio' | 'pdf';
  itemId: string;
}): Promise<string> {
  const uid = assertCleanUid(params.uid);
  const bucket = getGridFsBucket();

  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(params.filename, {
      metadata: {
        userId: uid,
        kind: params.kind,
        itemId: params.itemId,
        contentType: params.contentType,
        uploadedAt: new Date().toISOString(),
      },
    });
    const readable = Readable.from(params.buffer);
    readable
      .pipe(uploadStream)
      .on('error', reject)
      .on('finish', () => {
        resolve(uploadStream.id.toString());
      });
  });
}

export async function deleteGridFsFileForUser(rawUid: string, fileId: string): Promise<void> {
  const uid = assertCleanUid(rawUid);
  if (!ObjectId.isValid(fileId)) return;
  const db = requireDb();
  const oid = new ObjectId(fileId);
  const fileDoc = await db.collection('media.files').findOne({ _id: oid, 'metadata.userId': uid });
  if (!fileDoc) return;
  const bucket = getGridFsBucket();
  await bucket.delete(oid).catch(() => undefined);
}

export async function findGridFsFileForUser(
  rawUid: string,
  fileId: string
): Promise<{
  _id: ObjectId;
  length: number;
  filename: string;
  metadata?: { userId?: string; contentType?: string; kind?: string };
} | null> {
  const uid = assertCleanUid(rawUid);
  if (!ObjectId.isValid(fileId)) return null;
  const db = requireDb();
  const oid = new ObjectId(fileId);
  const doc = await db.collection('media.files').findOne({ _id: oid, 'metadata.userId': uid });
  if (!doc) return null;
  return doc as {
    _id: ObjectId;
    length: number;
    filename: string;
    metadata?: { userId?: string; contentType?: string; kind?: string };
  };
}

// ============================================================
// Workspace Corpus CRUD
// ============================================================

export async function setUserPendingRegeneration(
  rawUid: string,
  pending: boolean
): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const existing = await db.collection<ReportWrapperDocument>('reports').findOne({ userId: uid });
  await db.collection<ReportWrapperDocument>('reports').updateOne(
    { userId: uid },
    {
      $set: {
        userId: uid,
        reportState: existing?.reportState || createEmptyReportState(),
        pendingRegeneration: pending,
        updatedAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );
}

export async function saveUserReportState(
  rawUid: string,
  reportState: AcademicReportState,
  pendingRegeneration = false
): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection<ReportWrapperDocument>('reports').updateOne(
    { userId: uid },
    {
      $set: {
        userId: uid,
        reportState,
        pendingRegeneration,
        updatedAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );
}

export async function upsertReportJob(rawUid: string, job: ReportJobSummary): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection<ReportJobSummary & { userId: string }>('report_jobs').updateOne(
    { jobId: job.jobId, userId: uid },
    { $set: { ...job, userId: uid } },
    { upsert: true }
  );
}

export async function getLatestReportJobForUser(
  rawUid: string,
  jobId?: string
): Promise<ReportJobSummary | null> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const filter = jobId ? { userId: uid, jobId } : { userId: uid };
  const doc = await db
    .collection<ReportJobSummary & { userId: string }>('report_jobs')
    .findOne(filter, { sort: { updatedAt: -1 }, projection: { _id: 0, userId: 0 } });
  return (doc as ReportJobSummary | null) || null;
}

export async function failStaleReportJobsOnStartup(): Promise<void> {
  const db = requireDb();
  const now = new Date().toISOString();
  await db.collection<ReportJobSummary & { userId: string }>('report_jobs').updateMany(
    { status: { $in: ['queued', 'running'] } },
    {
      $set: {
        status: 'failed',
        stage: 'Interrumpido por reinicio del servidor',
        error:
          'El servidor se reinició mientras se generaba el reporte. Pulsa Regenerar Reporte para intentarlo de nuevo.',
        updatedAt: now,
        completedAt: now,
      },
    }
  );
}

export async function upsertUserChat(
  rawUid: string,
  chat: StoredChatRecord,
  markPending = true
): Promise<StoredChatRecord> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection<StoredChatRecord & { userId: string }>('chats').updateOne(
    { userId: uid, id: chat.id },
    { $set: { ...chat, userId: uid } },
    { upsert: true }
  );
  if (markPending) {
    await setUserPendingRegeneration(uid, true);
  }
  return chat;
}

export async function deleteUserChat(rawUid: string, id: string): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection('chats').deleteOne({ userId: uid, id });
  await setUserPendingRegeneration(uid, true);
}

export async function upsertUserAudio(
  rawUid: string,
  audio: VoiceNoteItem,
  markPending = true
): Promise<VoiceNoteItem> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();

  let nextAudio = { ...audio };
  if (!nextAudio.gridFsFileId && nextAudio.audioDataUrl && nextAudio.audioDataUrl.includes(',')) {
    const commaIdx = nextAudio.audioDataUrl.indexOf(',');
    const meta = nextAudio.audioDataUrl.slice(0, commaIdx);
    const mimeMatch = /^data:([^;]+);base64/i.exec(meta);
    const contentType = mimeMatch?.[1] || 'audio/mpeg';
    const b64 = nextAudio.audioDataUrl.slice(commaIdx + 1);
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length > 0) {
      const fileId = await uploadBufferToGridFs({
        uid,
        filename: nextAudio.filename || `${nextAudio.id}.mp3`,
        contentType,
        buffer,
        kind: 'audio',
        itemId: nextAudio.id,
      });
      nextAudio.gridFsFileId = fileId;
      nextAudio.audioUrl = `/api/media/${fileId}`;
      delete nextAudio.audioDataUrl;
    }
  } else if (nextAudio.gridFsFileId) {
    delete nextAudio.audioDataUrl;
  }

  await db.collection<VoiceNoteItem & { userId: string }>('audios').updateOne(
    { userId: uid, id: nextAudio.id },
    { $set: { ...nextAudio, userId: uid } },
    { upsert: true }
  );
  if (markPending) {
    await setUserPendingRegeneration(uid, true);
  }
  return attachSignedMediaToAudio(uid, nextAudio);
}

export async function deleteUserAudio(rawUid: string, id: string): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const existing = await db
    .collection<VoiceNoteItem & { userId: string }>('audios')
    .findOne({ userId: uid, id });
  if (existing?.gridFsFileId) {
    await deleteGridFsFileForUser(uid, existing.gridFsFileId);
  }
  await db.collection('audios').deleteOne({ userId: uid, id });
  await setUserPendingRegeneration(uid, true);
}

export async function upsertUserPdf(
  rawUid: string,
  pdf: StoredPdfRecord,
  markPending = true
): Promise<StoredPdfRecord> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();

  let nextPdf = { ...pdf };
  if (!nextPdf.gridFsFileId && nextPdf.pdfDataUrl && nextPdf.pdfDataUrl.includes(',')) {
    const mimeMatch = /^data:([^;]+);base64,/i.exec(nextPdf.pdfDataUrl);
    const lowerName = (nextPdf.filename || '').toLowerCase();
    const fallbackMime = lowerName.endsWith('.png')
      ? 'image/png'
      : lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')
        ? 'image/jpeg'
        : lowerName.endsWith('.webp')
          ? 'image/webp'
          : lowerName.endsWith('.gif')
            ? 'image/gif'
            : 'application/pdf';
    const contentType = mimeMatch?.[1] || fallbackMime;
    const commaIdx = nextPdf.pdfDataUrl.indexOf(',');
    const b64 = nextPdf.pdfDataUrl.slice(commaIdx + 1);
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length > 0) {
      const fileId = await uploadBufferToGridFs({
        uid,
        filename: nextPdf.filename || `${nextPdf.id}.pdf`,
        contentType,
        buffer,
        kind: 'pdf',
        itemId: nextPdf.id,
      });
      nextPdf.gridFsFileId = fileId;
      nextPdf.pdfUrl = `/api/media/${fileId}`;
      delete nextPdf.pdfDataUrl;
    }
  } else if (nextPdf.gridFsFileId) {
    delete nextPdf.pdfDataUrl;
  }

  await db.collection<StoredPdfRecord & { userId: string }>('pdfs').updateOne(
    { userId: uid, id: nextPdf.id },
    { $set: { ...nextPdf, userId: uid } },
    { upsert: true }
  );
  if (markPending) {
    await setUserPendingRegeneration(uid, true);
  }
  return attachSignedMediaToPdf(uid, nextPdf);
}

export async function deleteUserPdf(rawUid: string, id: string): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const existing = await db
    .collection<StoredPdfRecord & { userId: string }>('pdfs')
    .findOne({ userId: uid, id });
  if (existing?.gridFsFileId) {
    await deleteGridFsFileForUser(uid, existing.gridFsFileId);
  }
  await db.collection('pdfs').deleteOne({ userId: uid, id });
  await setUserPendingRegeneration(uid, true);
}

export async function saveUserCompletionMap(
  rawUid: string,
  completionMap: Record<string, CompletionStatus>,
  incomingUpdatedAt?: Record<string, string>
): Promise<{
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt: Record<string, string>;
}> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const col = db.collection<CompletionMapDocument>('completion_maps');
  const nowIso = new Date().toISOString();

  if (!incomingUpdatedAt || Object.keys(incomingUpdatedAt).length === 0) {
    const fallbackTimes: Record<string, string> = {};
    for (const key of Object.keys(completionMap)) {
      fallbackTimes[key] = nowIso;
    }
    await col.updateOne(
      { userId: uid },
      {
        $set: {
          userId: uid,
          completionMap,
          completionUpdatedAt: fallbackTimes,
          updatedAt: nowIso,
        },
      },
      { upsert: true }
    );
    return { completionMap, completionUpdatedAt: fallbackTimes };
  }

  const existingDoc = await col.findOne({ userId: uid });
  const mergedMap: Record<string, CompletionStatus> = {
    ...(existingDoc?.completionMap || {}),
  };
  const mergedTimes: Record<string, string> = {
    ...(existingDoc?.completionUpdatedAt || {}),
  };

  for (const [id, status] of Object.entries(completionMap)) {
    const incomingTs = incomingUpdatedAt[id] || nowIso;
    const existingTs = mergedTimes[id] || '';
    if (!existingTs || incomingTs >= existingTs) {
      mergedMap[id] = status;
      mergedTimes[id] = incomingTs;
    }
  }

  await col.updateOne(
    { userId: uid },
    {
      $set: {
        userId: uid,
        completionMap: mergedMap,
        completionUpdatedAt: mergedTimes,
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  return { completionMap: mergedMap, completionUpdatedAt: mergedTimes };
}

export async function upsertUserThread(
  rawUid: string,
  thread: AskChatThread
): Promise<AskChatThread> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection<AskChatThread & { userId: string }>('threads').updateOne(
    { userId: uid, id: thread.id },
    { $set: { ...thread, userId: uid } },
    { upsert: true }
  );
  return thread;
}

export async function deleteUserThread(rawUid: string, id: string): Promise<void> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  await db.collection('threads').deleteOne({ userId: uid, id });
}

export async function loadUserCorpusForAi(rawUid: string): Promise<{
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  moodle: MoodleSnapshotPayload;
  reportState: AcademicReportState;
}> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();

  const [chats, audios, pdfs, reportDoc, moodle] = await Promise.all([
    db
      .collection<StoredChatRecord & { userId: string }>('chats')
      .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
      .toArray(),
    db
      .collection<VoiceNoteItem & { userId: string }>('audios')
      .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
      .toArray(),
    db
      .collection<StoredPdfRecord & { userId: string }>('pdfs')
      .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
      .toArray(),
    db.collection<ReportWrapperDocument>('reports').findOne({ userId: uid }),
    getMoodleStatusPayload(uid),
  ]);

  return {
    chats: chats as StoredChatRecord[],
    audios: audios as VoiceNoteItem[],
    pdfs: pdfs as StoredPdfRecord[],
    moodle,
    reportState: reportDoc?.reportState || createEmptyReportState(),
  };
}

export async function hydrateUserWorkspace(
  rawUid: string,
  email = ''
): Promise<WorkspaceHydrationPayload> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();

  const [configDoc, chats, rawAudios, rawPdfs, threads, reportDoc, completionDoc] =
    await Promise.all([
      getOrCreateUserConfig(uid, email),
      db
        .collection<StoredChatRecord & { userId: string }>('chats')
        .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
        .toArray(),
      db
        .collection<VoiceNoteItem & { userId: string }>('audios')
        .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
        .toArray(),
      db
        .collection<StoredPdfRecord & { userId: string }>('pdfs')
        .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
        .toArray(),
      db
        .collection<AskChatThread & { userId: string }>('threads')
        .find({ userId: uid }, { projection: { _id: 0, userId: 0 } })
        .sort({ updatedAt: -1 })
        .toArray(),
      db.collection<ReportWrapperDocument>('reports').findOne({ userId: uid }),
      db.collection<CompletionMapDocument>('completion_maps').findOne({ userId: uid }),
    ]);

  const moodle = await getMoodleStatusPayload(uid, configDoc);
  const activeReportJob = await getLatestReportJobForUser(uid).catch(() => null);
  const audios = (rawAudios as VoiceNoteItem[]).map((a) => attachSignedMediaToAudio(uid, a));
  const pdfs = (rawPdfs as StoredPdfRecord[]).map((p) => attachSignedMediaToPdf(uid, p));

  return {
    user: {
      uid,
      email: configDoc.email || email,
    },
    config: buildPublicConfigSummary(configDoc),
    hostGeminiFallbackEnabled: isHostGeminiFallbackEnabled(),
    chats: chats as StoredChatRecord[],
    audios,
    pdfs,
    threads: threads as AskChatThread[],
    reportState: reportDoc?.reportState || createEmptyReportState(),
    completionMap: completionDoc?.completionMap || {},
    completionUpdatedAt: completionDoc?.completionUpdatedAt || {},
    pendingRegeneration: Boolean(reportDoc?.pendingRegeneration),
    moodle,
    activeReportJob,
  };
}

export async function deleteAllUserMediaAndCorpus(rawUid: string): Promise<number> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const bucket = getGridFsBucket();

  const mediaFiles = await db
    .collection('media.files')
    .find({ 'metadata.userId': uid }, { projection: { _id: 1 } })
    .toArray();

  for (const file of mediaFiles) {
    try {
      await bucket.delete(file._id);
    } catch {
      // Continue deleting remaining files
    }
  }

  await Promise.all([
    db.collection('chats').deleteMany({ userId: uid }),
    db.collection('audios').deleteMany({ userId: uid }),
    db.collection('pdfs').deleteMany({ userId: uid }),
    db.collection('threads').deleteMany({ userId: uid }),
    db.collection('reports').deleteMany({ userId: uid }),
    db.collection('report_jobs').deleteMany({ userId: uid }),
    db.collection('completion_maps').deleteMany({ userId: uid }),
  ]);

  return mediaFiles.length;
}

export type BulkDeleteScope =
  | 'chats'
  | 'audios'
  | 'pdfs'
  | 'threads'
  | 'report'
  | 'corpus';

export async function bulkDeleteUserScope(
  rawUid: string,
  scope: BulkDeleteScope
): Promise<{ scope: BulkDeleteScope; deletedRecords: number; deletedFiles: number }> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const bucket = getGridFsBucket();

  if (scope === 'corpus') {
    const [chatRes, audioRes, pdfRes, threadRes, reportRes, jobRes, compRes] = await Promise.all([
      db.collection('chats').deleteMany({ userId: uid }),
      db.collection('audios').deleteMany({ userId: uid }),
      db.collection('pdfs').deleteMany({ userId: uid }),
      db.collection('threads').deleteMany({ userId: uid }),
      db.collection('reports').deleteMany({ userId: uid }),
      db.collection('report_jobs').deleteMany({ userId: uid }),
      db.collection('completion_maps').deleteMany({ userId: uid }),
    ]);
    const mediaFiles = await db
      .collection('media.files')
      .find({ 'metadata.userId': uid }, { projection: { _id: 1 } })
      .toArray();
    for (const file of mediaFiles) {
      try {
        await bucket.delete(file._id);
      } catch {
        // continue
      }
    }
    return {
      scope,
      deletedRecords:
        (chatRes.deletedCount || 0) +
        (audioRes.deletedCount || 0) +
        (pdfRes.deletedCount || 0) +
        (threadRes.deletedCount || 0) +
        (reportRes.deletedCount || 0) +
        (jobRes.deletedCount || 0) +
        (compRes.deletedCount || 0),
      deletedFiles: mediaFiles.length,
    };
  }

  if (scope === 'chats') {
    const res = await db.collection('chats').deleteMany({ userId: uid });
    await setUserPendingRegeneration(uid, true).catch(() => undefined);
    return { scope, deletedRecords: res.deletedCount || 0, deletedFiles: 0 };
  }

  if (scope === 'threads') {
    const res = await db.collection('threads').deleteMany({ userId: uid });
    return { scope, deletedRecords: res.deletedCount || 0, deletedFiles: 0 };
  }

  if (scope === 'report') {
    const [repRes, jobRes, compRes] = await Promise.all([
      db.collection('reports').deleteMany({ userId: uid }),
      db.collection('report_jobs').deleteMany({ userId: uid }),
      db.collection('completion_maps').deleteMany({ userId: uid }),
    ]);
    return {
      scope,
      deletedRecords:
        (repRes.deletedCount || 0) +
        (jobRes.deletedCount || 0) +
        (compRes.deletedCount || 0),
      deletedFiles: 0,
    };
  }

  // scope === 'audios' or 'pdfs': delete collection docs + their associated GridFS files
  const colName = scope === 'audios' ? 'audios' : 'pdfs';
  const docs = await db
    .collection(colName)
    .find({ userId: uid }, { projection: { gridFsFileId: 1 } })
    .toArray();
  let deletedFiles = 0;
  for (const doc of docs) {
    const fid = typeof doc.gridFsFileId === 'string' ? doc.gridFsFileId.trim() : '';
    if (fid && ObjectId.isValid(fid)) {
      try {
        await bucket.delete(new ObjectId(fid));
        deletedFiles += 1;
      } catch {
        // continue
      }
    }
  }
  const delRes = await db.collection(colName).deleteMany({ userId: uid });
  await setUserPendingRegeneration(uid, true).catch(() => undefined);
  return { scope, deletedRecords: delRes.deletedCount || 0, deletedFiles };
}

export async function deleteAllUserData(rawUid: string): Promise<{ deletedFiles: number }> {
  const uid = assertCleanUid(rawUid);
  const db = requireDb();
  const deletedFiles = await deleteAllUserMediaAndCorpus(uid);

  await Promise.all([
    db.collection('user_configs').deleteMany({ userId: uid }),
    db.collection('moodle_snapshots').deleteMany({ userId: uid }),
    db.collection('moodle_changes').deleteMany({ userId: uid }),
  ]);

  return { deletedFiles };
}
