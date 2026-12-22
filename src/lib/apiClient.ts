import type {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  MoodleChangeEvent,
  MoodleSnapshotPayload,
  ReportJobSummary,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';
import { getCurrentIdToken } from './firebase';

export type AiProviderKind = 'gemini' | 'openai-compatible';
export type SttProviderKind = 'gemini' | 'groq' | 'openai-compatible';
export type DecisionModelId = 'gemini-decision-2' | 'gemini-decision-1' | '';
export type BackupImportMode = 'replace' | 'merge';

export interface ServerHealthStatus {
  ok: boolean;
  version: string;
  buildId?: string;
  cacheSchemaVersion?: number;
  dbConnected: boolean;
  dbConfigured: boolean;
  dbError: string | null;
  firebaseConfigured: boolean;
  encryptionConfigured: boolean;
  hostGeminiFallbackEnabled?: boolean;
  timestamp: string;
  latencyMs?: number;
  isTimeout?: boolean;
}

export interface UserPreferences {
  autoConnectServer: boolean;
  compactMode: boolean;
  displayName: string;
  courseNicknames?: Record<string, string>;
}

export type BulkDeleteScope =
  | 'chats'
  | 'audios'
  | 'pdfs'
  | 'threads'
  | 'report'
  | 'corpus';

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
  moodleUseMock?: boolean;
  moodleLastSyncedAt?: string;
  preferences: UserPreferences;
}

export interface WorkspaceHydrationResponse {
  user: {
    uid: string;
    email: string;
  };
  config: PublicUserConfigSummary;
  hostGeminiFallbackEnabled?: boolean;
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  threads: AskChatThread[];
  reportState: AcademicReportState;
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt?: Record<string, string>;
  pendingRegeneration: boolean;
  moodle?: MoodleSnapshotPayload;
  activeReportJob?: ReportJobSummary | null;
}

export interface UpdateAiSettingsPayload {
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

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getCurrentIdToken();
  if (init.signal?.aborted) {
    throw new DOMException('La solicitud fue cancelada.', 'AbortError');
  }
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}

export function isTransientNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const name = err instanceof Error ? err.name : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const status = (err as { statusCode?: number })?.statusCode;
  if (status === 502 || status === 503 || status === 504 || status === 408) {
    return true;
  }
  return (
    name === 'TypeError' ||
    name === 'AbortError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
    msg.includes('timeout') ||
    msg.includes('tardó demasiado') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('gateway timeout') ||
    msg.includes('the internet connection appears to be offline')
  );
}

export async function startReportRegenerationJob(payload: {
  chats: Array<Record<string, unknown>>;
  audios: Array<Record<string, unknown>>;
  pdfs: Array<Record<string, unknown>>;
  currentCourses: Array<Record<string, unknown>>;
  referenceDate: string;
}): Promise<{ job: ReportJobSummary; alreadyRunning: boolean }> {
  const res = await authorizedFetch('/api/regenerate-report/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    job?: ReportJobSummary;
    alreadyRunning?: boolean;
    error?: string;
  };
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'No se pudo iniciar la regeneración del reporte.');
  }
  return { job: data.job, alreadyRunning: Boolean(data.alreadyRunning) };
}

export async function fetchReportJobStatus(jobId?: string): Promise<{
  job: ReportJobSummary | null;
  reportState?: AcademicReportState;
  pendingRegeneration?: boolean;
}> {
  const qs = jobId ? `?jobId=${encodeURIComponent(jobId)}` : '';
  const res = await authorizedFetch(`/api/regenerate-report/status${qs}`);
  const data = (await res.json()) as {
    job?: ReportJobSummary | null;
    reportState?: AcademicReportState;
    pendingRegeneration?: boolean;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo consultar el progreso del reporte.');
  }
  return {
    job: data.job ?? null,
    reportState: data.reportState,
    pendingRegeneration: data.pendingRegeneration,
  };
}

export async function pingHealth(options?: {
  timeoutMs?: number;
}): Promise<ServerHealthStatus> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await fetch('/api/health', {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(`El servidor respondió con estado ${res.status}.`) as Error & {
        statusCode?: number;
      };
      err.statusCode = res.status;
      throw err;
    }
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const data = (await res.json()) as ServerHealthStatus;
    return {
      ...data,
      latencyMs: Math.max(1, Math.round(ended - started)),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const timeoutErr = new Error(
        `El servidor tardó demasiado en responder (>${Math.round(timeoutMs / 1000)}s).`
      ) as Error & { isTimeout?: boolean };
      timeoutErr.name = 'AbortError';
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAuthenticatedMediaBlobUrl(gridFsFileId: string): Promise<string> {
  const res = await authorizedFetch(`/api/media/${encodeURIComponent(gridFsFileId)}`);
  if (!res.ok) {
    throw new Error('No se pudo descargar el archivo multimedia autenticado.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function fetchWorkspace(): Promise<WorkspaceHydrationResponse> {
  const res = await authorizedFetch('/api/workspace');
  const data = (await res.json()) as WorkspaceHydrationResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo cargar el espacio de trabajo.');
  }
  return data;
}

export async function saveUserPreferences(
  prefs: Partial<UserPreferences>
): Promise<PublicUserConfigSummary> {
  const res = await authorizedFetch('/api/settings/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
  const data = (await res.json()) as { config?: PublicUserConfigSummary; error?: string };
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'No se pudieron guardar las preferencias.');
  }
  return data.config;
}

export async function saveUserAiConfig(
  payload: UpdateAiSettingsPayload
): Promise<PublicUserConfigSummary> {
  const res = await authorizedFetch('/api/settings/ai', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { config?: PublicUserConfigSummary; error?: string };
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'No se pudo guardar la configuración de IA.');
  }
  return data.config;
}

export async function deleteAllAccountData(): Promise<{ deletedFiles: number }> {
  const res = await authorizedFetch('/api/account/data', {
    method: 'DELETE',
  });
  const data = (await res.json()) as { ok?: boolean; deletedFiles?: number; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudieron eliminar los datos de la cuenta.');
  }
  return { deletedFiles: data.deletedFiles || 0 };
}

export async function bulkDeleteRemoteScope(
  scope: BulkDeleteScope,
  idempotencyKey?: string
): Promise<{ scope: BulkDeleteScope; deletedRecords: number; deletedFiles: number }> {
  const res = await authorizedFetch(`/api/data/bulk/${encodeURIComponent(scope)}`, {
    method: 'DELETE',
    headers: buildIdempHeaders(idempotencyKey),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    scope?: BulkDeleteScope;
    deletedRecords?: number;
    deletedFiles?: number;
    error?: string;
  };
  if (!res.ok) {
    throw makeHttpError(data.error || `No se pudo limpiar la categoría "${scope}".`, res.status);
  }
  return {
    scope: data.scope || scope,
    deletedRecords: data.deletedRecords || 0,
    deletedFiles: data.deletedFiles || 0,
  };
}

// ============================================================
// UNETI Moodle API Client
// ============================================================

export async function connectMoodleAccount(payload: {
  username: string;
  password: string;
  useMock?: boolean;
  autoSync?: boolean;
}): Promise<{ config: PublicUserConfigSummary; moodle: MoodleSnapshotPayload }> {
  const res = await authorizedFetch('/api/moodle/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    config?: PublicUserConfigSummary;
    moodle?: MoodleSnapshotPayload;
    error?: string;
  };
  if (!res.ok || !data.config || !data.moodle) {
    throw new Error(data.error || 'No se pudo conectar con UNETI Moodle.');
  }
  return { config: data.config, moodle: data.moodle };
}

export async function syncMoodleNow(options?: {
  useMock?: boolean;
  injectMockChanges?: boolean;
}): Promise<{
  result: {
    syncedAt: string;
    isInitialSync: boolean;
    coursesCount: number;
    gradesCount: number;
    eventsCount: number;
    changesCount: number;
    changes: MoodleChangeEvent[];
  };
  moodle: MoodleSnapshotPayload;
}> {
  const res = await authorizedFetch('/api/moodle/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options || {}),
  });
  const data = (await res.json()) as {
    result?: {
      syncedAt: string;
      isInitialSync: boolean;
      coursesCount: number;
      gradesCount: number;
      eventsCount: number;
      changesCount: number;
      changes: MoodleChangeEvent[];
    };
    moodle?: MoodleSnapshotPayload;
    error?: string;
  };
  if (!res.ok || !data.result || !data.moodle) {
    throw new Error(data.error || 'No se pudo sincronizar con UNETI Moodle.');
  }
  return { result: data.result, moodle: data.moodle };
}

export async function disconnectMoodleAccount(
  clearSnapshot = false
): Promise<{ config: PublicUserConfigSummary; moodle: MoodleSnapshotPayload }> {
  const res = await authorizedFetch(
    `/api/moodle/disconnect?clearSnapshot=${clearSnapshot ? 'true' : 'false'}`,
    { method: 'DELETE' }
  );
  const data = (await res.json()) as {
    config?: PublicUserConfigSummary;
    moodle?: MoodleSnapshotPayload;
    error?: string;
  };
  if (!res.ok || !data.config || !data.moodle) {
    throw new Error(data.error || 'No se pudo desvincular Moodle.');
  }
  return { config: data.config, moodle: data.moodle };
}

// ============================================================
// MongoDB Corpus CRUD & Backup Migration Client
// ============================================================

function buildIdempHeaders(
  idempotencyKey?: string,
  includeJson = false
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['X-Idempotency-Key'] = idempotencyKey;
  return headers;
}

function makeHttpError(message: string, statusCode: number): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

export async function saveRemoteChat(
  chat: StoredChatRecord,
  idempotencyKey?: string
): Promise<StoredChatRecord> {
  const res = await authorizedFetch('/api/data/chats', {
    method: 'POST',
    headers: buildIdempHeaders(idempotencyKey, true),
    body: JSON.stringify(chat),
  });
  const data = (await res.json().catch(() => ({}))) as {
    chat?: StoredChatRecord;
    error?: string;
  };
  if (!res.ok || !data.chat) {
    throw makeHttpError(data.error || 'No se pudo guardar el chat en MongoDB.', res.status);
  }
  return data.chat;
}

export async function deleteRemoteChat(
  id: string,
  idempotencyKey?: string
): Promise<void> {
  const res = await authorizedFetch(`/api/data/chats/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildIdempHeaders(idempotencyKey),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw makeHttpError(data.error || 'No se pudo eliminar el chat en MongoDB.', res.status);
  }
}

export async function saveRemoteAudio(
  audio: VoiceNoteItem,
  idempotencyKey?: string
): Promise<VoiceNoteItem> {
  const res = await authorizedFetch('/api/data/audios', {
    method: 'POST',
    headers: buildIdempHeaders(idempotencyKey, true),
    body: JSON.stringify(audio),
  });
  const data = (await res.json().catch(() => ({}))) as {
    audio?: VoiceNoteItem;
    error?: string;
  };
  if (!res.ok || !data.audio) {
    throw makeHttpError(data.error || 'No se pudo guardar el audio en MongoDB.', res.status);
  }
  return data.audio;
}

export async function deleteRemoteAudio(
  id: string,
  idempotencyKey?: string
): Promise<void> {
  const res = await authorizedFetch(`/api/data/audios/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildIdempHeaders(idempotencyKey),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw makeHttpError(data.error || 'No se pudo eliminar el audio en MongoDB.', res.status);
  }
}

export async function saveRemotePdf(
  pdf: StoredPdfRecord,
  idempotencyKey?: string
): Promise<StoredPdfRecord> {
  const res = await authorizedFetch('/api/data/pdfs', {
    method: 'POST',
    headers: buildIdempHeaders(idempotencyKey, true),
    body: JSON.stringify(pdf),
  });
  const data = (await res.json().catch(() => ({}))) as {
    pdf?: StoredPdfRecord;
    error?: string;
  };
  if (!res.ok || !data.pdf) {
    throw makeHttpError(data.error || 'No se pudo guardar el PDF en MongoDB.', res.status);
  }
  return data.pdf;
}

export async function deleteRemotePdf(
  id: string,
  idempotencyKey?: string
): Promise<void> {
  const res = await authorizedFetch(`/api/data/pdfs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildIdempHeaders(idempotencyKey),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw makeHttpError(data.error || 'No se pudo eliminar el PDF en MongoDB.', res.status);
  }
}

export async function saveRemoteCompletionMap(
  completionMap: Record<string, CompletionStatus>,
  completionUpdatedAt?: Record<string, string>,
  idempotencyKey?: string
): Promise<{
  completionMap?: Record<string, CompletionStatus>;
  completionUpdatedAt?: Record<string, string>;
}> {
  const res = await authorizedFetch('/api/data/completion', {
    method: 'PUT',
    headers: buildIdempHeaders(idempotencyKey, true),
    body: JSON.stringify({ completionMap, completionUpdatedAt }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    completionMap?: Record<string, CompletionStatus>;
    completionUpdatedAt?: Record<string, string>;
    error?: string;
  };
  if (!res.ok) {
    throw makeHttpError(data.error || 'No se pudo guardar el progreso en MongoDB.', res.status);
  }
  return {
    completionMap: data.completionMap,
    completionUpdatedAt: data.completionUpdatedAt,
  };
}

export async function saveRemoteThread(
  thread: AskChatThread,
  idempotencyKey?: string
): Promise<AskChatThread> {
  const res = await authorizedFetch('/api/data/threads', {
    method: 'PUT',
    headers: buildIdempHeaders(idempotencyKey, true),
    body: JSON.stringify(thread),
  });
  const data = (await res.json().catch(() => ({}))) as {
    thread?: AskChatThread;
    error?: string;
  };
  if (!res.ok || !data.thread) {
    throw makeHttpError(data.error || 'No se pudo guardar el hilo en MongoDB.', res.status);
  }
  return data.thread;
}

export async function deleteRemoteThread(
  id: string,
  idempotencyKey?: string
): Promise<void> {
  const res = await authorizedFetch(`/api/data/threads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildIdempHeaders(idempotencyKey),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw makeHttpError(data.error || 'No se pudo eliminar el hilo en MongoDB.', res.status);
  }
}

export async function importBackupRemote(
  file: File,
  mode: BackupImportMode
): Promise<{
  workspace: WorkspaceHydrationResponse;
  stats: {
    mode: BackupImportMode;
    chatsCount: number;
    audiosCount: number;
    pdfsCount: number;
    threadsCount: number;
    mediaUploadedCount: number;
  };
}> {
  const form = new FormData();
  form.append('file', file);
  form.append('mode', mode);

  const res = await authorizedFetch('/api/backup/import', {
    method: 'POST',
    body: form,
  });
  const data = (await res.json()) as {
    workspace?: WorkspaceHydrationResponse;
    stats?: {
      mode: BackupImportMode;
      chatsCount: number;
      audiosCount: number;
      pdfsCount: number;
      threadsCount: number;
      mediaUploadedCount: number;
    };
    error?: string;
  };
  if (!res.ok || !data.workspace || !data.stats) {
    throw new Error(data.error || 'No se pudo importar el respaldo en MongoDB.');
  }
  return { workspace: data.workspace, stats: data.stats };
}

export async function exportBackupRemote(): Promise<{ blob: Blob; filename: string }> {
  const res = await authorizedFetch('/api/backup/export');
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'No se pudo exportar el respaldo desde MongoDB.');
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match?.[1] || `uneti-v2-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  const blob = await res.blob();
  return { blob, filename };
}
