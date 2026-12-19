import type {
  AskChatThread,
  CompletionStatus,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';
import {
  getOutboxCount,
  listOutboxMutations,
  markOutboxMutationAttempt,
  putRecord,
  removeOutboxMutation,
  setMetaValue,
  type OutboxMutation,
} from '../db/indexedDb';
import {
  deleteRemoteAudio,
  deleteRemoteChat,
  deleteRemotePdf,
  deleteRemoteThread,
  isTransientNetworkError,
  saveRemoteAudio,
  saveRemoteChat,
  saveRemoteCompletionMap,
  saveRemotePdf,
  saveRemoteThread,
} from './apiClient';

const SYNC_CHANNEL_NAME = 'uneti_app_sync';
const inFlightFlushes = new Map<string, Promise<FlushOutboxResult>>();

export interface FlushOutboxResult {
  flushed: number;
  remaining: number;
  errors: string[];
  stoppedOffline: boolean;
}

function broadcastOutboxChange(userId: string, remaining: number): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
    ch.postMessage({ type: 'outbox-updated', userId, remaining });
    ch.close();
  } catch {
    // ignore BroadcastChannel failures
  }
}

export function subscribeOutboxUpdates(
  userId: string,
  onCount: (remaining: number) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
    const handler = (event: MessageEvent) => {
      const data = event.data as { type?: string; userId?: string; remaining?: number } | null;
      if (data?.type === 'outbox-updated' && data.userId === userId && typeof data.remaining === 'number') {
        onCount(data.remaining);
      }
    };
    ch.addEventListener('message', handler);
    return () => {
      ch?.removeEventListener('message', handler);
      ch?.close();
    };
  } catch {
    return () => {};
  }
}

async function replayMutation(mutation: OutboxMutation, userId: string): Promise<void> {
  const key = mutation.mutationId;

  if (mutation.entity === 'chat') {
    if (mutation.op === 'delete') {
      await deleteRemoteChat(mutation.targetId, key);
      return;
    }
    const saved = await saveRemoteChat(mutation.payload as StoredChatRecord, key);
    await putRecord('chats', saved, userId).catch(() => undefined);
    return;
  }

  if (mutation.entity === 'audio') {
    if (mutation.op === 'delete') {
      await deleteRemoteAudio(mutation.targetId, key);
      return;
    }
    const localAudio = mutation.payload as VoiceNoteItem;
    const saved = await saveRemoteAudio(localAudio, key);
    await putRecord(
      'audios',
      {
        ...saved,
        audioDataUrl: localAudio.audioDataUrl || saved.audioDataUrl,
      },
      userId
    ).catch(() => undefined);
    return;
  }

  if (mutation.entity === 'pdf') {
    if (mutation.op === 'delete') {
      await deleteRemotePdf(mutation.targetId, key);
      return;
    }
    const localPdf = mutation.payload as StoredPdfRecord;
    const saved = await saveRemotePdf(localPdf, key);
    await putRecord(
      'pdfs',
      {
        ...saved,
        pdfDataUrl: localPdf.pdfDataUrl || saved.pdfDataUrl,
      },
      userId
    ).catch(() => undefined);
    return;
  }

  if (mutation.entity === 'thread') {
    if (mutation.op === 'delete') {
      await deleteRemoteThread(mutation.targetId, key);
      return;
    }
    const saved = await saveRemoteThread(mutation.payload as AskChatThread, key);
    await putRecord('threads', saved, userId).catch(() => undefined);
    return;
  }

  if (mutation.entity === 'completion') {
    const payload = (mutation.payload || {}) as {
      completionMap?: Record<string, CompletionStatus>;
      completionUpdatedAt?: Record<string, string>;
    };
    const merged = await saveRemoteCompletionMap(
      payload.completionMap || {},
      payload.completionUpdatedAt,
      key
    );
    if (merged.completionMap) {
      await setMetaValue('completionMap', merged.completionMap, userId).catch(() => undefined);
    }
    if (merged.completionUpdatedAt) {
      await setMetaValue('completionUpdatedAt', merged.completionUpdatedAt, userId).catch(
        () => undefined
      );
    }
  }
}

export async function flushOutboxMutations(userId: string): Promise<FlushOutboxResult> {
  if (!userId) {
    return { flushed: 0, remaining: 0, errors: [], stoppedOffline: false };
  }

  const existing = inFlightFlushes.get(userId);
  if (existing) return existing;

  const task = (async (): Promise<FlushOutboxResult> => {
    let flushed = 0;
    const errors: string[] = [];
    let stoppedOffline = false;

    const queue = await listOutboxMutations(userId);
    if (queue.length === 0) {
      return { flushed: 0, remaining: 0, errors: [], stoppedOffline: false };
    }

    for (const mutation of queue) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        stoppedOffline = true;
        break;
      }

      try {
        await replayMutation(mutation, userId);
        await removeOutboxMutation(mutation.mutationId, userId);
        flushed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error al sincronizar cambio.';
        const status = (err as { statusCode?: number })?.statusCode;

        if (isTransientNetworkError(err) || status === 401 || status === 429) {
          await markOutboxMutationAttempt(mutation.mutationId, message, userId).catch(
            () => undefined
          );
          stoppedOffline = true;
          errors.push(message);
          break;
        }

        // Non-retryable 4xx payload error: drop after logging so queue stays healthy
        if (typeof status === 'number' && status >= 400 && status < 500) {
          await removeOutboxMutation(mutation.mutationId, userId).catch(() => undefined);
          errors.push(message);
          continue;
        }

        await markOutboxMutationAttempt(mutation.mutationId, message, userId).catch(
          () => undefined
        );
        errors.push(message);
        stoppedOffline = true;
        break;
      }
    }

    const remaining = await getOutboxCount(userId).catch(() => 0);
    if (flushed > 0) {
      await setMetaValue('lastSyncedAt', new Date().toISOString(), userId).catch(() => undefined);
    }
    broadcastOutboxChange(userId, remaining);
    return { flushed, remaining, errors, stoppedOffline };
  })().finally(() => {
    inFlightFlushes.delete(userId);
  });

  inFlightFlushes.set(userId, task);
  return task;
}
