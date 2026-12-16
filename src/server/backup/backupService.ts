import JSZip from 'jszip';
import { ObjectId } from 'mongodb';
import type {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  DatabaseBackupPayload,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../../types/academic.ts';
import { createEmptyReportState } from '../../data/academicReportData.ts';
import { getGridFsBucket, requireDb } from '../db/mongo.ts';
import {
  assertCleanUid,
  deleteAllUserMediaAndCorpus,
  deleteGridFsFileForUser,
  hydrateUserWorkspace,
  saveUserCompletionMap,
  saveUserReportState,
  uploadBufferToGridFs,
  type WorkspaceHydrationPayload,
} from '../db/repository.ts';

export type BackupImportMode = 'replace' | 'merge';

function sanitizeArchiveFilename(filename: string, fallbackExt: string): string {
  const cleaned = (filename || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `archivo${fallbackExt}`;
}

function inferAudioMimeType(filename: string): string {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mpeg';
}

function parseDataUrlBuffer(dataUrl?: string): { buffer: Buffer; mimeType: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = /^data:([^;]+);base64/i.exec(header);
  const b64 = dataUrl.slice(commaIdx + 1);
  if (!b64) return null;
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) return null;
  return {
    buffer,
    mimeType: mimeMatch?.[1] || 'application/octet-stream',
  };
}

function mergeByKey<T>(existing: T[], incoming: T[], keyFn: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of existing) {
    map.set(keyFn(item), item);
  }
  for (const item of incoming) {
    map.set(keyFn(item), item);
  }
  return Array.from(map.values());
}

function mergeReportStates(
  existing: AcademicReportState,
  incoming: AcademicReportState
): AcademicReportState {
  const mergedCourses = mergeByKey(existing.courses || [], incoming.courses || [], (c) => c.id);
  const mergedDeadlines = mergeByKey(
    existing.deadlines || [],
    incoming.deadlines || [],
    (d) => d.id
  );
  const mergedDiscrepancies = mergeByKey(
    existing.discrepancies || [],
    incoming.discrepancies || [],
    (d) => d.id
  );
  const mergedMissing = mergeByKey(
    existing.missingArtifacts || [],
    incoming.missingArtifacts || [],
    (m) => `${m.courseName}::${m.artifactName}`
  );

  const hasIncomingSummary =
    Boolean(incoming.executiveSummary?.trim()) && incoming.generatedBy !== 'blank-slate';

  return {
    version: Math.max(existing.version || 1, incoming.version || 1) + 1,
    generatedAt: incoming.generatedAt || existing.generatedAt || new Date().toISOString(),
    generatedBy:
      incoming.generatedBy !== 'blank-slate' ? incoming.generatedBy : existing.generatedBy,
    executiveSummary: hasIncomingSummary
      ? incoming.executiveSummary
      : existing.executiveSummary || incoming.executiveSummary || '',
    auditStats: {
      totalChatsAnalyzed: mergedCourses.length,
      totalMessagesProcessed: mergedCourses.reduce(
        (sum, c) => sum + (c.messageCount || 0),
        0
      ),
      totalVoiceFilesAvailable: Math.max(
        existing.auditStats?.totalVoiceFilesAvailable || 0,
        incoming.auditStats?.totalVoiceFilesAvailable || 0
      ),
      totalPdfDocuments: Math.max(
        existing.auditStats?.totalPdfDocuments || 0,
        incoming.auditStats?.totalPdfDocuments || 0
      ),
      unexportedVoiceNotesCount:
        incoming.auditStats?.unexportedVoiceNotesCount ??
        existing.auditStats?.unexportedVoiceNotesCount ??
        0,
      unexportedPdfCount: mergedMissing.filter((m) => m.artifactType === 'PDF').length,
      dateWindow:
        incoming.auditStats?.dateWindow ||
        existing.auditStats?.dateWindow ||
        new Date().toISOString().slice(0, 10),
    },
    deadlines: mergedDeadlines,
    courses: mergedCourses,
    discrepancies: mergedDiscrepancies,
    missingArtifacts: mergedMissing,
  };
}

export async function importBackupForUser(params: {
  uid: string;
  fileBuffer?: Buffer;
  filename?: string;
  directPayload?: DatabaseBackupPayload;
  mode: BackupImportMode;
}): Promise<{
  workspace: WorkspaceHydrationPayload;
  stats: {
    mode: BackupImportMode;
    chatsCount: number;
    audiosCount: number;
    pdfsCount: number;
    threadsCount: number;
    mediaUploadedCount: number;
  };
}> {
  const uid = assertCleanUid(params.uid);
  const db = requireDb();

  let parsedPayload: DatabaseBackupPayload | null = params.directPayload || null;
  let zipArchive: JSZip | null = null;

  if (!parsedPayload && params.fileBuffer) {
    const lowerName = (params.filename || '').toLowerCase();
    const isZipMagic =
      params.fileBuffer.length >= 2 &&
      params.fileBuffer[0] === 0x50 &&
      params.fileBuffer[1] === 0x4b;

    if (lowerName.endsWith('.zip') || isZipMagic) {
      zipArchive = await JSZip.loadAsync(params.fileBuffer);
      const jsonEntry =
        zipArchive.file('backup.json') ||
        Object.values(zipArchive.files).find(
          (f) => !f.dir && f.name.toLowerCase().endsWith('.json')
        );
      if (!jsonEntry) {
        throw new Error('El archivo ZIP no contiene backup.json.');
      }
      const jsonText = await jsonEntry.async('text');
      parsedPayload = JSON.parse(jsonText) as DatabaseBackupPayload;
    } else {
      const jsonText = params.fileBuffer.toString('utf8');
      parsedPayload = JSON.parse(jsonText) as DatabaseBackupPayload;
    }
  }

  if (
    !parsedPayload ||
    !Array.isArray(parsedPayload.chats) ||
    !parsedPayload.reportState ||
    typeof parsedPayload.reportState !== 'object'
  ) {
    throw new Error('El respaldo no tiene una estructura válida de UNETI Tracker.');
  }

  const mode: BackupImportMode = params.mode === 'merge' ? 'merge' : 'replace';
  const existingSnapshot = mode === 'merge' ? await hydrateUserWorkspace(uid) : null;

  if (mode === 'replace') {
    await deleteAllUserMediaAndCorpus(uid);
  }

  let mediaUploadedCount = 0;

  // 1. Chats
  const incomingChats = (parsedPayload.chats || []) as StoredChatRecord[];
  if (incomingChats.length > 0) {
    for (const chat of incomingChats) {
      await db.collection<StoredChatRecord & { userId: string }>('chats').updateOne(
        { userId: uid, id: chat.id },
        { $set: { ...chat, userId: uid } },
        { upsert: true }
      );
    }
  }

  // 2. Audios (+ GridFS upload)
  const incomingAudios = (parsedPayload.audios || []) as VoiceNoteItem[];
  const existingAudioMap = new Map(
    (existingSnapshot?.audios || []).map((a) => [a.id, a])
  );

  for (const rawAudio of incomingAudios) {
    const prev = existingAudioMap.get(rawAudio.id);
    if (prev?.gridFsFileId) {
      await deleteGridFsFileForUser(uid, prev.gridFsFileId);
    }

    let mediaBuffer: Buffer | null = null;
    let mediaMime = inferAudioMimeType(rawAudio.filename || rawAudio.archiveAudioPath || '');

    if (zipArchive) {
      const candidateEntry =
        (rawAudio.archiveAudioPath && zipArchive.file(rawAudio.archiveAudioPath)) ||
        Object.values(zipArchive.files).find(
          (f) =>
            !f.dir &&
            f.name.startsWith('media/audios/') &&
            (f.name.includes(rawAudio.id) ||
              (rawAudio.filename && f.name.endsWith(rawAudio.filename)))
        );
      if (candidateEntry) {
        mediaBuffer = await candidateEntry.async('nodebuffer');
      }
    }

    if (!mediaBuffer && rawAudio.audioDataUrl) {
      const parsedData = parseDataUrlBuffer(rawAudio.audioDataUrl);
      if (parsedData) {
        mediaBuffer = parsedData.buffer;
        mediaMime = parsedData.mimeType;
      }
    }

    const cleanAudio: VoiceNoteItem = { ...rawAudio };
    delete cleanAudio.audioDataUrl;
    delete cleanAudio.gridFsFileId;

    if (mediaBuffer && mediaBuffer.length > 0) {
      const gridFsFileId = await uploadBufferToGridFs({
        uid,
        filename: rawAudio.filename || `${rawAudio.id}.mp3`,
        contentType: mediaMime,
        buffer: mediaBuffer,
        kind: 'audio',
        itemId: rawAudio.id,
      });
      cleanAudio.gridFsFileId = gridFsFileId;
      cleanAudio.audioUrl = `/api/media/${gridFsFileId}`;
      mediaUploadedCount += 1;
    }

    await db.collection<VoiceNoteItem & { userId: string }>('audios').updateOne(
      { userId: uid, id: cleanAudio.id },
      { $set: { ...cleanAudio, userId: uid } },
      { upsert: true }
    );
  }

  // 3. PDFs (+ GridFS upload)
  const incomingPdfs = (parsedPayload.pdfs || []) as StoredPdfRecord[];
  const existingPdfMap = new Map((existingSnapshot?.pdfs || []).map((p) => [p.id, p]));

  for (const rawPdf of incomingPdfs) {
    const prev = existingPdfMap.get(rawPdf.id);
    if (prev?.gridFsFileId) {
      await deleteGridFsFileForUser(uid, prev.gridFsFileId);
    }

    let mediaBuffer: Buffer | null = null;
    let mediaMime = 'application/pdf';

    if (zipArchive) {
      const candidateEntry =
        (rawPdf.archivePdfPath && zipArchive.file(rawPdf.archivePdfPath)) ||
        Object.values(zipArchive.files).find(
          (f) =>
            !f.dir &&
            f.name.startsWith('media/pdfs/') &&
            (f.name.includes(rawPdf.id) ||
              (rawPdf.filename && f.name.endsWith(rawPdf.filename)))
        );
      if (candidateEntry) {
        mediaBuffer = await candidateEntry.async('nodebuffer');
      }
    }

    if (!mediaBuffer && rawPdf.pdfDataUrl) {
      const parsedData = parseDataUrlBuffer(rawPdf.pdfDataUrl);
      if (parsedData) {
        mediaBuffer = parsedData.buffer;
        mediaMime = parsedData.mimeType || mediaMime;
      }
    }

    const lowerPdfName = (rawPdf.filename || '').toLowerCase();
    if (mediaMime === 'application/pdf') {
      if (lowerPdfName.endsWith('.png')) mediaMime = 'image/png';
      else if (lowerPdfName.endsWith('.jpg') || lowerPdfName.endsWith('.jpeg')) mediaMime = 'image/jpeg';
      else if (lowerPdfName.endsWith('.webp')) mediaMime = 'image/webp';
      else if (lowerPdfName.endsWith('.gif')) mediaMime = 'image/gif';
    }

    const cleanPdf: StoredPdfRecord = { ...rawPdf };
    delete cleanPdf.pdfDataUrl;
    delete cleanPdf.gridFsFileId;

    if (mediaBuffer && mediaBuffer.length > 0) {
      const gridFsFileId = await uploadBufferToGridFs({
        uid,
        filename: rawPdf.filename || `${rawPdf.id}.pdf`,
        contentType: mediaMime,
        buffer: mediaBuffer,
        kind: 'pdf',
        itemId: rawPdf.id,
      });
      cleanPdf.gridFsFileId = gridFsFileId;
      cleanPdf.pdfUrl = `/api/media/${gridFsFileId}`;
      mediaUploadedCount += 1;
    }

    await db.collection<StoredPdfRecord & { userId: string }>('pdfs').updateOne(
      { userId: uid, id: cleanPdf.id },
      { $set: { ...cleanPdf, userId: uid } },
      { upsert: true }
    );
  }

  // 4. Ask Threads
  const incomingThreads = (parsedPayload.chatThreads || []) as AskChatThread[];
  for (const thread of incomingThreads) {
    await db.collection<AskChatThread & { userId: string }>('threads').updateOne(
      { userId: uid, id: thread.id },
      { $set: { ...thread, userId: uid } },
      { upsert: true }
    );
  }

  // 5. Completion map & Report state
  const mergedCompletion: Record<string, CompletionStatus> =
    mode === 'merge' && existingSnapshot
      ? { ...existingSnapshot.completionMap, ...(parsedPayload.completionMap || {}) }
      : parsedPayload.completionMap || {};
  await saveUserCompletionMap(uid, mergedCompletion);

  const nextReportState: AcademicReportState =
    mode === 'merge' && existingSnapshot
      ? mergeReportStates(
          existingSnapshot.reportState || createEmptyReportState(),
          parsedPayload.reportState
        )
      : parsedPayload.reportState;

  const pendingRegeneration =
    mode === 'merge' && existingSnapshot
      ? existingSnapshot.pendingRegeneration || Boolean(parsedPayload.pendingRegeneration)
      : Boolean(parsedPayload.pendingRegeneration);

  await saveUserReportState(uid, nextReportState, pendingRegeneration);

  const workspace = await hydrateUserWorkspace(uid);
  return {
    workspace,
    stats: {
      mode,
      chatsCount: incomingChats.length,
      audiosCount: incomingAudios.length,
      pdfsCount: incomingPdfs.length,
      threadsCount: incomingThreads.length,
      mediaUploadedCount,
    },
  };
}

async function readGridFsBuffer(fileId: string): Promise<Buffer | null> {
  if (!ObjectId.isValid(fileId)) return null;
  const bucket = getGridFsBucket();
  const oid = new ObjectId(fileId);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const stream = bucket.openDownloadStream(oid);
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', () => resolve(null));
  });
}

export async function exportBackupZipForUser(rawUid: string): Promise<{
  buffer: Buffer;
  filename: string;
  mediaFilesCount: number;
}> {
  const uid = assertCleanUid(rawUid);
  const workspace = await hydrateUserWorkspace(uid);

  const zip = new JSZip();
  const audiosFolder = zip.folder('media/audios');
  const pdfsFolder = zip.folder('media/pdfs');

  let mediaFilesCount = 0;

  const exportedAudios: VoiceNoteItem[] = await Promise.all(
    workspace.audios.map(async (audio) => {
      const clean = { ...audio };
      delete clean.audioDataUrl;
      if (clean.gridFsFileId && audiosFolder) {
        const bytes = await readGridFsBuffer(clean.gridFsFileId);
        if (bytes && bytes.length > 0) {
          const safeName = sanitizeArchiveFilename(clean.filename || `${clean.id}.mp3`, '.mp3');
          const entryName = `${clean.id}_${safeName}`;
          audiosFolder.file(entryName, bytes, { compression: 'STORE' });
          clean.archiveAudioPath = `media/audios/${entryName}`;
          mediaFilesCount += 1;
        }
      }
      return clean;
    })
  );

  const exportedPdfs: StoredPdfRecord[] = await Promise.all(
    workspace.pdfs.map(async (pdf) => {
      const clean = { ...pdf };
      delete clean.pdfDataUrl;
      if (clean.gridFsFileId && pdfsFolder) {
        const bytes = await readGridFsBuffer(clean.gridFsFileId);
        if (bytes && bytes.length > 0) {
          const safeName = sanitizeArchiveFilename(clean.filename || `${clean.id}.pdf`, '.pdf');
          const entryName = `${clean.id}_${safeName}`;
          pdfsFolder.file(entryName, bytes, { compression: 'STORE' });
          clean.archivePdfPath = `media/pdfs/${entryName}`;
          mediaFilesCount += 1;
        }
      }
      return clean;
    })
  );

  const payload: DatabaseBackupPayload = {
    schemaVersion: 3,
    appVersion: '2.0.0',
    includesFullCorpus: true,
    includesMediaArchive: true,
    exportedAt: new Date().toISOString(),
    chats: workspace.chats,
    audios: exportedAudios,
    pdfs: exportedPdfs,
    reportState: workspace.reportState,
    completionMap: workspace.completionMap,
    chatThreads: workspace.threads,
    pendingRegeneration: workspace.pendingRegeneration,
  };

  zip.file('backup.json', JSON.stringify(payload, null, 2), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const filename = `uneti-v2-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  return { buffer, filename, mediaFilesCount };
}
