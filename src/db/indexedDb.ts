import JSZip from 'jszip';
import { createEmptyReportState } from '../data/academicReportData';
import {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  DatabaseBackupPayload,
  MoodleSnapshotPayload,
  ReportJobSummary,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';
import type { PublicUserConfigSummary } from '../lib/apiClient';
import { APP_BUILD_ID, CACHE_SCHEMA_VERSION } from '../lib/appVersion';

const DB_PREFIX = 'uneti_academic_db_v2';
const DB_VERSION = 2;

const STORES = {
  chats: 'chats',
  audios: 'audios',
  pdfs: 'pdfs',
  threads: 'threads',
  meta: 'meta',
  outbox: 'outbox',
} as const;

export type OutboxEntity = 'chat' | 'audio' | 'pdf' | 'thread' | 'completion';
export type OutboxOp = 'upsert' | 'delete' | 'merge';

export interface OutboxMutation {
  mutationId: string;
  entity: OutboxEntity;
  op: OutboxOp;
  targetId: string;
  payload?: unknown;
  clientTimestamp: string;
  attempts: number;
  lastError?: string;
  localOnlyBeforeCreate?: boolean;
}

export interface HydratedDatabase {
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  reportState: AcademicReportState;
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt?: Record<string, string>;
  chatThreads: AskChatThread[];
  pendingRegeneration: boolean;
  moodleSnapshot?: MoodleSnapshotPayload | null;
  userConfig?: PublicUserConfigSummary | null;
  activeReportJob?: ReportJobSummary | null;
  queuedReportRegeneration?: boolean;
  cacheSchemaVersion?: number;
  lastBuildId?: string;
  lastSyncedAt?: string | null;
  pendingOutboxCount?: number;
}

function resolveDbName(userId?: string): string {
  const clean = (userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean ? `${DB_PREFIX}_${clean}` : DB_PREFIX;
}

function openDb(userId?: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(resolveDbName(userId), DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.chats)) {
        db.createObjectStore(STORES.chats, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.audios)) {
        db.createObjectStore(STORES.audios, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.pdfs)) {
        db.createObjectStore(STORES.pdfs, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.threads)) {
        db.createObjectStore(STORES.threads, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.outbox)) {
        db.createObjectStore(STORES.outbox, { keyPath: 'mutationId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No se pudo abrir IndexedDB.'));
  });
}

function getAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

function getMetaValue<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.meta, 'readonly');
    const store = tx.objectStore(STORES.meta);
    const req = store.get(key);
    req.onsuccess = () => {
      const res = req.result as { key: string; value: T } | undefined;
      resolve(res?.value);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function setMetaValue<T>(key: string, value: T, userId?: string): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.meta, 'readwrite');
    tx.objectStore(STORES.meta).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function putRecord<T>(
  storeName: keyof typeof STORES,
  record: T,
  userId?: string
): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES[storeName], 'readwrite');
    tx.objectStore(STORES[storeName]).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteRecord(
  storeName: keyof typeof STORES,
  id: string,
  userId?: string
): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES[storeName], 'readwrite');
    tx.objectStore(STORES[storeName]).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStoreRecords(
  storeName: Exclude<keyof typeof STORES, 'meta'>,
  userId?: string
): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES[storeName], 'readwrite');
    tx.objectStore(STORES[storeName]).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearOutboxForEntities(
  entities: OutboxEntity[],
  userId?: string
): Promise<void> {
  if (entities.length === 0) return;
  const entitySet = new Set(entities);
  const db = await openDb(userId);
  const all = await getAllFromStore<OutboxMutation>(db, STORES.outbox);
  const toDelete = all.filter((m) => entitySet.has(m.entity));
  if (toDelete.length === 0) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    const store = tx.objectStore(STORES.outbox);
    for (const item of toDelete) {
      store.delete(item.mutationId);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearAndWriteAll<T>(
  db: IDBDatabase,
  storeName: string,
  items: T[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function createMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listOutboxMutations(userId?: string): Promise<OutboxMutation[]> {
  const db = await openDb(userId);
  const all = await getAllFromStore<OutboxMutation>(db, STORES.outbox);
  return all.sort((a, b) => a.clientTimestamp.localeCompare(b.clientTimestamp));
}

export async function getOutboxCount(userId?: string): Promise<number> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.outbox, 'readonly');
    const req = tx.objectStore(STORES.outbox).count();
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => reject(req.error);
  });
}

export async function removeOutboxMutation(
  mutationId: string,
  userId?: string
): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    tx.objectStore(STORES.outbox).delete(mutationId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function markOutboxMutationAttempt(
  mutationId: string,
  errorMessage: string,
  userId?: string
): Promise<void> {
  const db = await openDb(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    const store = tx.objectStore(STORES.outbox);
    const getReq = store.get(mutationId);
    getReq.onsuccess = () => {
      const existing = getReq.result as OutboxMutation | undefined;
      if (!existing) return;
      store.put({
        ...existing,
        attempts: (existing.attempts || 0) + 1,
        lastError: errorMessage.slice(0, 240),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function enqueueOutboxMutation(
  input: {
    mutationId?: string;
    entity: OutboxEntity;
    op: OutboxOp;
    targetId: string;
    payload?: unknown;
    clientTimestamp?: string;
    localOnlyBeforeCreate?: boolean;
  },
  userId?: string
): Promise<OutboxMutation | null> {
  const db = await openDb(userId);
  const nowIso = input.clientTimestamp || new Date().toISOString();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    const store = tx.objectStore(STORES.outbox);
    const getAllReq = store.getAll();
    let resultMutation: OutboxMutation | null = null;

    getAllReq.onsuccess = () => {
      const existingAll = (getAllReq.result as OutboxMutation[]) || [];
      const matching = existingAll.filter(
        (m) => m.entity === input.entity && m.targetId === input.targetId
      );

      // Coalesce completion map patches by per-item timestamp
      if (input.entity === 'completion' && input.op === 'merge') {
        const incoming = (input.payload || {}) as {
          completionMap?: Record<string, CompletionStatus>;
          completionUpdatedAt?: Record<string, string>;
        };
        const mergedMap: Record<string, CompletionStatus> = {};
        const mergedTimes: Record<string, string> = {};

        for (const prev of matching) {
          const prevPayload = (prev.payload || {}) as {
            completionMap?: Record<string, CompletionStatus>;
            completionUpdatedAt?: Record<string, string>;
          };
          for (const [k, v] of Object.entries(prevPayload.completionMap || {})) {
            mergedMap[k] = v;
            mergedTimes[k] = prevPayload.completionUpdatedAt?.[k] || prev.clientTimestamp;
          }
          store.delete(prev.mutationId);
        }

        for (const [k, v] of Object.entries(incoming.completionMap || {})) {
          const inTs = incoming.completionUpdatedAt?.[k] || nowIso;
          const curTs = mergedTimes[k] || '';
          if (!curTs || inTs >= curTs) {
            mergedMap[k] = v;
            mergedTimes[k] = inTs;
          }
        }

        resultMutation = {
          mutationId: input.mutationId || createMutationId(),
          entity: 'completion',
          op: 'merge',
          targetId: input.targetId,
          payload: {
            completionMap: mergedMap,
            completionUpdatedAt: mergedTimes,
          },
          clientTimestamp: nowIso,
          attempts: 0,
        };
        store.put(resultMutation);
        return;
      }

      // If deleting a record that was only ever created offline, cancel both mutations
      if (input.op === 'delete') {
        const createdOfflineOnly = matching.some(
          (m) => m.op === 'upsert' && Boolean(m.localOnlyBeforeCreate)
        );
        for (const prev of matching) {
          store.delete(prev.mutationId);
        }
        if (createdOfflineOnly) {
          resultMutation = null;
          return;
        }
        resultMutation = {
          mutationId: input.mutationId || createMutationId(),
          entity: input.entity,
          op: 'delete',
          targetId: input.targetId,
          clientTimestamp: nowIso,
          attempts: 0,
        };
        store.put(resultMutation);
        return;
      }

      // Upsert coalescing: preserve localOnlyBeforeCreate flag if replacing an un-synced create
      const preserveLocalOnly =
        Boolean(input.localOnlyBeforeCreate) ||
        matching.some((m) => m.op === 'upsert' && Boolean(m.localOnlyBeforeCreate));

      for (const prev of matching) {
        store.delete(prev.mutationId);
      }

      resultMutation = {
        mutationId: input.mutationId || createMutationId(),
        entity: input.entity,
        op: 'upsert',
        targetId: input.targetId,
        payload: input.payload,
        clientTimestamp: nowIso,
        attempts: 0,
        localOnlyBeforeCreate: preserveLocalOnly || undefined,
      };
      store.put(resultMutation);
    };

    tx.oncomplete = () => resolve(resultMutation);
    tx.onerror = () => reject(tx.error);
  });
}

export async function initializeAndHydrateDatabase(userId?: string): Promise<HydratedDatabase> {
  const db = await openDb(userId);
  const initialized = await getMetaValue<boolean>(db, 'initialized_v2_blank');

  if (!initialized) {
    const emptyReport = createEmptyReportState();
    await clearAndWriteAll(db, STORES.chats, []);
    await clearAndWriteAll(db, STORES.audios, []);
    await clearAndWriteAll(db, STORES.pdfs, []);
    await clearAndWriteAll(db, STORES.threads, []);
    await clearAndWriteAll(db, STORES.outbox, []);
    await setMetaValue('reportState', emptyReport, userId);
    await setMetaValue('completionMap', {}, userId);
    await setMetaValue('completionUpdatedAt', {}, userId);
    await setMetaValue('pendingRegeneration', false, userId);
    await setMetaValue('moodleSnapshot', null, userId);
    await setMetaValue('userConfig', null, userId);
    await setMetaValue('activeReportJob', null, userId);
    await setMetaValue('queuedReportRegeneration', false, userId);
    await setMetaValue('cacheSchemaVersion', CACHE_SCHEMA_VERSION, userId);
    await setMetaValue('lastBuildId', APP_BUILD_ID, userId);
    await setMetaValue('lastSyncedAt', null, userId);
    await setMetaValue('initialized_v2_blank', true, userId);

    return {
      chats: [],
      audios: [],
      pdfs: [],
      reportState: emptyReport,
      completionMap: {},
      completionUpdatedAt: {},
      chatThreads: [],
      pendingRegeneration: false,
      moodleSnapshot: null,
      userConfig: null,
      activeReportJob: null,
      queuedReportRegeneration: false,
      cacheSchemaVersion: CACHE_SCHEMA_VERSION,
      lastBuildId: APP_BUILD_ID,
      lastSyncedAt: null,
      pendingOutboxCount: 0,
    };
  }

  const [
    chats,
    audios,
    pdfs,
    threads,
    outbox,
    reportState,
    completionMap,
    completionUpdatedAt,
    pendingRegeneration,
    moodleSnapshot,
    userConfig,
    activeReportJob,
    queuedReportRegeneration,
    storedSchemaVersion,
    storedBuildId,
    lastSyncedAt,
  ] = await Promise.all([
    getAllFromStore<StoredChatRecord>(db, STORES.chats),
    getAllFromStore<VoiceNoteItem>(db, STORES.audios),
    getAllFromStore<StoredPdfRecord>(db, STORES.pdfs),
    getAllFromStore<AskChatThread>(db, STORES.threads),
    getAllFromStore<OutboxMutation>(db, STORES.outbox),
    getMetaValue<AcademicReportState>(db, 'reportState'),
    getMetaValue<Record<string, CompletionStatus>>(db, 'completionMap'),
    getMetaValue<Record<string, string>>(db, 'completionUpdatedAt'),
    getMetaValue<boolean>(db, 'pendingRegeneration'),
    getMetaValue<MoodleSnapshotPayload | null>(db, 'moodleSnapshot'),
    getMetaValue<PublicUserConfigSummary | null>(db, 'userConfig'),
    getMetaValue<ReportJobSummary | null>(db, 'activeReportJob'),
    getMetaValue<boolean>(db, 'queuedReportRegeneration'),
    getMetaValue<number>(db, 'cacheSchemaVersion'),
    getMetaValue<string>(db, 'lastBuildId'),
    getMetaValue<string | null>(db, 'lastSyncedAt'),
  ]);

  // Non-destructive schema/build metadata migration
  if (storedSchemaVersion !== CACHE_SCHEMA_VERSION) {
    await setMetaValue('cacheSchemaVersion', CACHE_SCHEMA_VERSION, userId);
  }
  if (storedBuildId !== APP_BUILD_ID) {
    await setMetaValue('lastBuildId', APP_BUILD_ID, userId);
  }

  threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    chats,
    audios,
    pdfs,
    reportState: reportState || createEmptyReportState(),
    completionMap: completionMap || {},
    completionUpdatedAt: completionUpdatedAt || {},
    chatThreads: threads,
    pendingRegeneration: Boolean(pendingRegeneration),
    moodleSnapshot: moodleSnapshot || null,
    userConfig: userConfig || null,
    activeReportJob: activeReportJob || null,
    queuedReportRegeneration: Boolean(queuedReportRegeneration),
    cacheSchemaVersion: CACHE_SCHEMA_VERSION,
    lastBuildId: APP_BUILD_ID,
    lastSyncedAt: lastSyncedAt || null,
    pendingOutboxCount: outbox.length,
  };
}

function reconcileStoreWithOutbox<T extends { id: string }>(
  remoteItems: T[],
  localItems: T[],
  outbox: OutboxMutation[],
  entity: OutboxEntity
): T[] {
  const relevant = outbox.filter((m) => m.entity === entity);
  if (relevant.length === 0) return remoteItems;

  const map = new Map<string, T>();
  for (const item of remoteItems) {
    map.set(item.id, item);
  }
  const localById = new Map<string, T>();
  for (const item of localItems) {
    localById.set(item.id, item);
  }

  for (const mut of relevant) {
    if (mut.op === 'delete') {
      map.delete(mut.targetId);
    } else if (mut.op === 'upsert') {
      const localItem = localById.get(mut.targetId) || (mut.payload as T | undefined);
      if (localItem && typeof localItem === 'object' && 'id' in localItem) {
        map.set(mut.targetId, localItem);
      }
    }
  }

  return Array.from(map.values());
}

export async function syncLocalCacheFromRemote(
  data: HydratedDatabase,
  userId?: string
): Promise<{
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  chatThreads: AskChatThread[];
  completionMap: Record<string, CompletionStatus>;
  completionUpdatedAt: Record<string, string>;
  lastSyncedAt: string;
}> {
  const db = await openDb(userId);
  const [localChats, localAudios, localPdfs, localThreads, localCompletion, localCompletionTs, outbox] =
    await Promise.all([
      getAllFromStore<StoredChatRecord>(db, STORES.chats),
      getAllFromStore<VoiceNoteItem>(db, STORES.audios),
      getAllFromStore<StoredPdfRecord>(db, STORES.pdfs),
      getAllFromStore<AskChatThread>(db, STORES.threads),
      getMetaValue<Record<string, CompletionStatus>>(db, 'completionMap'),
      getMetaValue<Record<string, string>>(db, 'completionUpdatedAt'),
      getAllFromStore<OutboxMutation>(db, STORES.outbox),
    ]);

  const sortedOutbox = outbox.sort((a, b) => a.clientTimestamp.localeCompare(b.clientTimestamp));
  const mergedChats = reconcileStoreWithOutbox(data.chats, localChats, sortedOutbox, 'chat');
  const mergedAudios = reconcileStoreWithOutbox(data.audios, localAudios, sortedOutbox, 'audio');
  const mergedPdfs = reconcileStoreWithOutbox(data.pdfs, localPdfs, sortedOutbox, 'pdf');
  const mergedThreads = reconcileStoreWithOutbox(
    data.chatThreads,
    localThreads,
    sortedOutbox,
    'thread'
  ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  // Timestamp-aware completion map merge
  const mergedCompletion: Record<string, CompletionStatus> = { ...(data.completionMap || {}) };
  const mergedCompletionTimes: Record<string, string> = {
    ...(data.completionUpdatedAt || {}),
  };
  const hasPendingCompletion = sortedOutbox.some((m) => m.entity === 'completion');
  if (hasPendingCompletion && localCompletion) {
    for (const [k, v] of Object.entries(localCompletion)) {
      const localTs = localCompletionTs?.[k] || '';
      const remoteTs = mergedCompletionTimes[k] || '';
      if (!remoteTs || localTs >= remoteTs) {
        mergedCompletion[k] = v;
        if (localTs) mergedCompletionTimes[k] = localTs;
      }
    }
  }

  const syncedAt = new Date().toISOString();
  await clearAndWriteAll(db, STORES.chats, mergedChats);
  await clearAndWriteAll(db, STORES.audios, mergedAudios);
  await clearAndWriteAll(db, STORES.pdfs, mergedPdfs);
  await clearAndWriteAll(db, STORES.threads, mergedThreads);
  await setMetaValue('reportState', data.reportState, userId);
  await setMetaValue('completionMap', mergedCompletion, userId);
  await setMetaValue('completionUpdatedAt', mergedCompletionTimes, userId);
  await setMetaValue('pendingRegeneration', data.pendingRegeneration, userId);
  await setMetaValue('cacheSchemaVersion', CACHE_SCHEMA_VERSION, userId);
  await setMetaValue('lastBuildId', APP_BUILD_ID, userId);
  await setMetaValue('lastSyncedAt', syncedAt, userId);
  if (data.moodleSnapshot !== undefined) {
    await setMetaValue('moodleSnapshot', data.moodleSnapshot, userId);
  }
  if (data.userConfig !== undefined) {
    await setMetaValue('userConfig', data.userConfig, userId);
  }
  if (data.activeReportJob !== undefined) {
    await setMetaValue('activeReportJob', data.activeReportJob, userId);
  }
  await setMetaValue('initialized_v2_blank', true, userId);

  return {
    chats: mergedChats,
    audios: mergedAudios,
    pdfs: mergedPdfs,
    chatThreads: mergedThreads,
    completionMap: mergedCompletion,
    completionUpdatedAt: mergedCompletionTimes,
    lastSyncedAt: syncedAt,
  };
}

export async function exportDatabaseBackup(userId?: string): Promise<DatabaseBackupPayload> {
  const data = await initializeAndHydrateDatabase(userId);
  return {
    schemaVersion: 2,
    appVersion: '2.0.0',
    includesFullCorpus: true,
    exportedAt: new Date().toISOString(),
    chats: data.chats,
    audios: data.audios,
    pdfs: data.pdfs,
    reportState: data.reportState,
    completionMap: data.completionMap,
    chatThreads: data.chatThreads,
    pendingRegeneration: data.pendingRegeneration,
  };
}

function sanitizeArchiveFilename(filename: string, fallbackExt: string): string {
  const cleaned = filename
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return `archivo${fallbackExt}`;
  return cleaned;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const base64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function uint8ArrayToDataUrl(bytes: Uint8Array, mimeType: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([buffer], { type: mimeType });
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Error al codificar archivo binario.'));
    reader.readAsDataURL(blob);
  });
}

function inferAudioMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mpeg';
}

export async function exportFullBackupZip(userId?: string): Promise<{
  blob: Blob;
  filename: string;
  payload: DatabaseBackupPayload;
  mediaFilesCount: number;
}> {
  const basePayload = await exportDatabaseBackup(userId);
  const zip = new JSZip();
  const audiosFolder = zip.folder('media/audios');
  const pdfsFolder = zip.folder('media/pdfs');

  let mediaFilesCount = 0;

  const archivedAudios: VoiceNoteItem[] = basePayload.audios.map((audio) => {
    const bytes = audio.audioDataUrl ? dataUrlToUint8Array(audio.audioDataUrl) : null;
    if (!bytes || !audiosFolder) {
      return audio;
    }
    const safeName = sanitizeArchiveFilename(audio.filename || `${audio.id}.mp3`, '.mp3');
    const entryName = `${audio.id}_${safeName}`;
    const archivePath = `media/audios/${entryName}`;
    audiosFolder.file(entryName, bytes, { compression: 'STORE' });
    mediaFilesCount += 1;
    return {
      ...audio,
      archiveAudioPath: archivePath,
    };
  });

  const archivedPdfs: StoredPdfRecord[] = basePayload.pdfs.map((pdf) => {
    const bytes = pdf.pdfDataUrl ? dataUrlToUint8Array(pdf.pdfDataUrl) : null;
    if (!bytes || !pdfsFolder) {
      return pdf;
    }
    const safeName = sanitizeArchiveFilename(pdf.filename || `${pdf.id}.pdf`, '.pdf');
    const entryName = `${pdf.id}_${safeName}`;
    const archivePath = `media/pdfs/${entryName}`;
    pdfsFolder.file(entryName, bytes, { compression: 'STORE' });
    mediaFilesCount += 1;
    return {
      ...pdf,
      archivePdfPath: archivePath,
    };
  });

  const finalPayload: DatabaseBackupPayload = {
    ...basePayload,
    includesMediaArchive: true,
    audios: archivedAudios,
    pdfs: archivedPdfs,
  };

  zip.file('backup.json', JSON.stringify(finalPayload, null, 2), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const blob = await zip.generateAsync({ type: 'blob' });
  const filename = `uneti-v2-backup-${new Date().toISOString().slice(0, 10)}.zip`;

  return {
    blob,
    filename,
    payload: finalPayload,
    mediaFilesCount,
  };
}

export interface BackupPreviewInfo {
  filename: string;
  appVersion: string;
  exportedAt: string;
  chatsCount: number;
  audiosCount: number;
  pdfsCount: number;
  threadsCount: number;
}

export async function inspectBackupArchive(file: File): Promise<BackupPreviewInfo> {
  const isZip =
    file.name.toLowerCase().endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed';

  let parsed: DatabaseBackupPayload;
  if (!isZip) {
    parsed = JSON.parse(await file.text()) as DatabaseBackupPayload;
  } else {
    const zip = await JSZip.loadAsync(file);
    const jsonEntry =
      zip.file('backup.json') ||
      Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith('.json'));
    if (!jsonEntry) {
      throw new Error('El archivo ZIP no contiene backup.json.');
    }
    parsed = JSON.parse(await jsonEntry.async('text')) as DatabaseBackupPayload;
  }

  if (!parsed || !Array.isArray(parsed.chats) || !parsed.reportState) {
    throw new Error('El archivo de respaldo no tiene una estructura válida.');
  }

  return {
    filename: file.name,
    appVersion: parsed.appVersion || `v${parsed.schemaVersion || 1}`,
    exportedAt: parsed.exportedAt || '',
    chatsCount: parsed.chats.length,
    audiosCount: (parsed.audios || []).length,
    pdfsCount: (parsed.pdfs || []).length,
    threadsCount: (parsed.chatThreads || []).length,
  };
}

function mergeArrayByKey<T>(existing: T[], incoming: T[], keyFn: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of existing) map.set(keyFn(item), item);
  for (const item of incoming) map.set(keyFn(item), item);
  return Array.from(map.values());
}

export async function restoreDatabaseBackup(
  payload: DatabaseBackupPayload,
  userId?: string,
  mode: 'replace' | 'merge' = 'replace'
): Promise<HydratedDatabase> {
  if (!payload || !Array.isArray(payload.chats) || !payload.reportState) {
    throw new Error('El archivo de respaldo no tiene una estructura válida.');
  }
  const db = await openDb(userId);
  const current = mode === 'merge' ? await initializeAndHydrateDatabase(userId) : null;

  const chats =
    current ? mergeArrayByKey(current.chats, payload.chats, (c) => c.id) : payload.chats;
  const audios = current
    ? mergeArrayByKey(current.audios, payload.audios || [], (a) => a.id)
    : payload.audios || [];
  const pdfs = current
    ? mergeArrayByKey(current.pdfs, payload.pdfs || [], (p) => p.id)
    : payload.pdfs || [];
  const threads = current
    ? mergeArrayByKey(current.chatThreads, payload.chatThreads || [], (t) => t.id)
    : payload.chatThreads || [];
  const completionMap = current
    ? { ...current.completionMap, ...(payload.completionMap || {}) }
    : payload.completionMap || {};

  let reportState = payload.reportState;
  if (current) {
    reportState = {
      ...payload.reportState,
      version: Math.max(current.reportState.version || 1, payload.reportState.version || 1) + 1,
      executiveSummary:
        payload.reportState.executiveSummary || current.reportState.executiveSummary,
      courses: mergeArrayByKey(
        current.reportState.courses || [],
        payload.reportState.courses || [],
        (c) => c.id
      ),
      deadlines: mergeArrayByKey(
        current.reportState.deadlines || [],
        payload.reportState.deadlines || [],
        (d) => d.id
      ),
      discrepancies: mergeArrayByKey(
        current.reportState.discrepancies || [],
        payload.reportState.discrepancies || [],
        (d) => d.id
      ),
      missingArtifacts: mergeArrayByKey(
        current.reportState.missingArtifacts || [],
        payload.reportState.missingArtifacts || [],
        (m) => `${m.courseName}::${m.artifactName}`
      ),
    };
  }

  await clearAndWriteAll(db, STORES.chats, chats);
  await clearAndWriteAll(db, STORES.audios, audios);
  await clearAndWriteAll(db, STORES.pdfs, pdfs);
  await clearAndWriteAll(db, STORES.threads, threads);
  await setMetaValue('reportState', reportState, userId);
  await setMetaValue('completionMap', completionMap, userId);
  await setMetaValue(
    'pendingRegeneration',
    current ? current.pendingRegeneration || Boolean(payload.pendingRegeneration) : Boolean(payload.pendingRegeneration),
    userId
  );
  await setMetaValue('initialized_v2_blank', true, userId);

  return initializeAndHydrateDatabase(userId);
}

export async function restoreBackupArchive(
  file: File,
  userId?: string,
  mode: 'replace' | 'merge' = 'replace'
): Promise<HydratedDatabase> {
  const isZip =
    file.name.toLowerCase().endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed';

  if (!isZip) {
    const text = await file.text();
    const parsed = JSON.parse(text) as DatabaseBackupPayload;
    return restoreDatabaseBackup(parsed, userId, mode);
  }

  const zip = await JSZip.loadAsync(file);
  const jsonEntry =
    zip.file('backup.json') ||
    Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith('.json'));

  if (!jsonEntry) {
    throw new Error('El archivo ZIP no contiene backup.json.');
  }

  const jsonText = await jsonEntry.async('text');
  const parsed = JSON.parse(jsonText) as DatabaseBackupPayload;

  if (!parsed || !Array.isArray(parsed.chats) || !parsed.reportState) {
    throw new Error('El backup.json dentro del ZIP no tiene una estructura válida.');
  }

  const hydratedAudios: VoiceNoteItem[] = await Promise.all(
    (parsed.audios || []).map(async (audio) => {
      if (audio.audioDataUrl || !audio.archiveAudioPath) return audio;
      const entry = zip.file(audio.archiveAudioPath);
      if (!entry) return audio;
      const bytes = await entry.async('uint8array');
      const dataUrl = await uint8ArrayToDataUrl(
        bytes,
        inferAudioMimeType(audio.filename || audio.archiveAudioPath)
      );
      return {
        ...audio,
        audioDataUrl: dataUrl,
      };
    })
  );

  const hydratedPdfs: StoredPdfRecord[] = await Promise.all(
    (parsed.pdfs || []).map(async (pdf) => {
      if (pdf.pdfDataUrl || !pdf.archivePdfPath) return pdf;
      const entry = zip.file(pdf.archivePdfPath);
      if (!entry) return pdf;
      const bytes = await entry.async('uint8array');
      const dataUrl = await uint8ArrayToDataUrl(bytes, 'application/pdf');
      return {
        ...pdf,
        pdfDataUrl: dataUrl,
      };
    })
  );

  return restoreDatabaseBackup(
    {
      ...parsed,
      audios: hydratedAudios,
      pdfs: hydratedPdfs,
    },
    userId,
    mode
  );
}

export async function resetDatabaseToBaseline(userId?: string): Promise<HydratedDatabase> {
  const db = await openDb(userId);
  const emptyReport = createEmptyReportState();
  await clearAndWriteAll(db, STORES.chats, []);
  await clearAndWriteAll(db, STORES.audios, []);
  await clearAndWriteAll(db, STORES.pdfs, []);
  await clearAndWriteAll(db, STORES.threads, []);
  await setMetaValue('reportState', emptyReport, userId);
  await setMetaValue('completionMap', {}, userId);
  await setMetaValue('pendingRegeneration', false, userId);
  await setMetaValue('moodleSnapshot', null, userId);
  await setMetaValue('initialized_v2_blank', true, userId);

  return initializeAndHydrateDatabase(userId);
}
