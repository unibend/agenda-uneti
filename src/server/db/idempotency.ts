import { isDbConnected, requireDb } from '../db/mongo.ts';

interface IdempotencyRecord<T = unknown> {
  userId: string;
  key: string;
  action: string;
  status: 'completed';
  response: T;
  createdAt: string;
  expiresAt: Date;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEM_ENTRIES = 500;
const memoryCache = new Map<string, { expiresAtMs: number; response: unknown }>();

function sanitizeKey(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed.slice(0, 128).replace(/[^a-zA-Z0-9._:-]/g, '');
}

function pruneMemoryCache(): void {
  const now = Date.now();
  for (const [k, v] of memoryCache.entries()) {
    if (v.expiresAtMs <= now) {
      memoryCache.delete(k);
    }
  }
  while (memoryCache.size > MAX_MEM_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (!oldest) break;
    memoryCache.delete(oldest);
  }
}

export async function runIdempotentMutation<T>(params: {
  uid: string;
  key: string | undefined;
  action: string;
  execute: () => Promise<T>;
}): Promise<{ result: T; replayed: boolean }> {
  const cleanKey = sanitizeKey(params.key);
  if (!cleanKey) {
    const result = await params.execute();
    return { result, replayed: false };
  }

  const memCompositeKey = `${params.uid}:${cleanKey}`;
  const useDb = isDbConnected();

  if (useDb) {
    const db = requireDb();
    const col = db.collection<IdempotencyRecord<T>>('idempotency_keys');
    const existing = await col.findOne({ userId: params.uid, key: cleanKey });
    if (existing && existing.status === 'completed') {
      return { result: existing.response, replayed: true };
    }

    const result = await params.execute();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + TTL_MS);

    try {
      await col.updateOne(
        { userId: params.uid, key: cleanKey },
        {
          $setOnInsert: {
            userId: params.uid,
            key: cleanKey,
            action: params.action,
            status: 'completed',
            response: result,
            createdAt: now.toISOString(),
            expiresAt,
          },
        },
        { upsert: true }
      );
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code === 11000) {
        const stored = await col.findOne({ userId: params.uid, key: cleanKey });
        if (stored && stored.status === 'completed') {
          return { result: stored.response, replayed: true };
        }
      }
      // Best-effort idempotency record write should not fail an already-committed mutation
    }

    return { result, replayed: false };
  }

  pruneMemoryCache();
  const memHit = memoryCache.get(memCompositeKey);
  if (memHit && memHit.expiresAtMs > Date.now()) {
    return { result: memHit.response as T, replayed: true };
  }

  const result = await params.execute();
  memoryCache.set(memCompositeKey, {
    expiresAtMs: Date.now() + 60 * 60 * 1000,
    response: result,
  });
  return { result, replayed: false };
}
