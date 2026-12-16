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
export type BackupImportMode = 'replace' | 'merge';

export interface ServerHealthStatus {
  ok: boolean;
  version: string;
  dbConnected: boolean;
  dbConfigured: boolean;
  dbError: string | null;
  firebaseConfigured: boolean;
  encryptionConfigured: boolean;
  hostGeminiFallbackEnabled?: boolean;
  timestamp: string;
  latencyMs?: number;
}

export interface UserPreferences {
  autoConnectServer: boolean;
  compactMode: boolean;
  displayName: string;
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
  return (
    name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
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

export async function pingHealth(): Promise<ServerHealthStatus> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error('El servidor no respondió al ping de salud.');
  }
  const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const data = (await res.json()) as ServerHealthStatus;
  return {
    ...data,
    latencyMs: Math.max(1, Math.round(ended - started)),
  };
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

export async function saveRemoteChat(chat: StoredChatRecord): Promise<StoredChatRecord> {
  const res = await authorizedFetch('/api/data/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(chat),
  });
  const data = (await res.json()) as { chat?: StoredChatRecord; error?: string };
  if (!res.ok || !data.chat) {
    throw new Error(data.error || 'No se pudo guardar el chat en MongoDB.');
  }
  return data.chat;
}

export async function saveRemoteAudio(audio: VoiceNoteItem): Promise<VoiceNoteItem> {
  const res = await authorizedFetch('/api/data/audios', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(audio),
  });
  const data = (await res.json()) as { audio?: VoiceNoteItem; error?: string };
  if (!res.ok || !data.audio) {
    throw new Error(data.error || 'No se pudo guardar el audio en MongoDB.');
  }
  return data.audio;
}

export async function deleteRemoteAudio(id: string): Promise<void> {
  const res = await authorizedFetch(`/api/data/audios/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'No se pudo eliminar el audio en MongoDB.');
  }
}

export async function saveRemotePdf(pdf: StoredPdfRecord): Promise<StoredPdfRecord> {
  const res = await authorizedFetch('/api/data/pdfs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pdf),
  });
  const data = (await res.json()) as { pdf?: StoredPdfRecord; error?: string };
  if (!res.ok || !data.pdf) {
    throw new Error(data.error || 'No se pudo guardar el PDF en MongoDB.');
  }
  return data.pdf;
}

export async function deleteRemotePdf(id: string): Promise<void> {
  const res = await authorizedFetch(`/api/data/pdfs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'No se pudo eliminar el PDF en MongoDB.');
  }
}

export async function saveRemoteCompletionMap(
  completionMap: Record<string, CompletionStatus>
): Promise<void> {
  const res = await authorizedFetch('/api/data/completion', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completionMap }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'No se pudo guardar el progreso en MongoDB.');
  }
}

export async function saveRemoteThread(thread: AskChatThread): Promise<AskChatThread> {
  const res = await authorizedFetch('/api/data/threads', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(thread),
  });
  const data = (await res.json()) as { thread?: AskChatThread; error?: string };
  if (!res.ok || !data.thread) {
    throw new Error(data.error || 'No se pudo guardar el hilo en MongoDB.');
  }
  return data.thread;
}

export async function deleteRemoteThread(id: string): Promise<void> {
  const res = await authorizedFetch(`/api/data/threads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'No se pudo eliminar el hilo en MongoDB.');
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
