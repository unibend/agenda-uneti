import { Db, GridFSBucket, MongoClient } from 'mongodb';

export class DatabaseUnavailableError extends Error {
  statusCode = 503;
  constructor(message = 'La base de datos MongoDB no está conectada. Configura MONGODB_URI en el servidor.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

let client: MongoClient | null = null;
let dbInstance: Db | null = null;
let gridFsBucket: GridFSBucket | null = null;
let dbConnected = false;
let lastDbError: string | null = null;
let indexesEnsured = false;

function getMongoUri(): string {
  return process.env.MONGODB_URI?.trim() || '';
}

function getDbName(): string {
  return process.env.MONGODB_DB_NAME?.trim() || 'uneti_tracker_v2';
}

async function ensureIndexes(db: Db): Promise<void> {
  if (indexesEnsured) return;

  await Promise.all([
    db.collection('user_configs').createIndex({ userId: 1 }, { unique: true }),
    db.collection('chats').createIndex({ userId: 1, id: 1 }, { unique: true }),
    db.collection('audios').createIndex({ userId: 1, id: 1 }, { unique: true }),
    db.collection('pdfs').createIndex({ userId: 1, id: 1 }, { unique: true }),
    db.collection('threads').createIndex({ userId: 1, id: 1 }, { unique: true }),
    db.collection('threads').createIndex({ userId: 1, updatedAt: -1 }),
    db.collection('reports').createIndex({ userId: 1 }, { unique: true }),
    db.collection('report_jobs').createIndex({ userId: 1, updatedAt: -1 }),
    db.collection('report_jobs').createIndex({ jobId: 1 }, { unique: true }),
    db.collection('completion_maps').createIndex({ userId: 1 }, { unique: true }),
    db.collection('moodle_snapshots').createIndex({ userId: 1 }, { unique: true }),
    db.collection('moodle_changes').createIndex({ userId: 1, detectedAt: -1 }),
    db.collection('media.files').createIndex({ 'metadata.userId': 1 }),
    db.collection('idempotency_keys').createIndex({ userId: 1, key: 1 }, { unique: true }),
    db.collection('idempotency_keys').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);

  indexesEnsured = true;
}

export async function initMongo(): Promise<boolean> {
  const uri = getMongoUri();
  if (!uri) {
    dbConnected = false;
    lastDbError = 'MONGODB_URI no configurado.';
    return false;
  }

  try {
    if (!client) {
      client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
      });
    }
    await client.connect();
    const db = client.db(getDbName());
    await db.command({ ping: 1 });
    await ensureIndexes(db);

    dbInstance = db;
    gridFsBucket = new GridFSBucket(db, { bucketName: 'media' });
    dbConnected = true;
    lastDbError = null;
    return true;
  } catch (error) {
    dbConnected = false;
    lastDbError = error instanceof Error ? error.message : 'No se pudo conectar a MongoDB.';
    console.warn('[mongo] Conexión no disponible:', lastDbError);
    return false;
  }
}

export function isMongoConfigured(): boolean {
  return Boolean(getMongoUri());
}

export function isDbConnected(): boolean {
  return dbConnected;
}

export function getLastDbError(): string | null {
  return lastDbError;
}

export async function pingDb(): Promise<{ connected: boolean; configured: boolean; error: string | null }> {
  const configured = isMongoConfigured();
  if (!configured) {
    dbConnected = false;
    lastDbError = 'MONGODB_URI no configurado.';
    return { connected: false, configured: false, error: lastDbError };
  }

  if (!dbInstance) {
    const ok = await initMongo();
    return { connected: ok, configured: true, error: lastDbError };
  }

  try {
    await dbInstance.command({ ping: 1 });
    dbConnected = true;
    lastDbError = null;
    return { connected: true, configured: true, error: null };
  } catch (error) {
    dbConnected = false;
    lastDbError = error instanceof Error ? error.message : 'Error de ping en MongoDB.';
    return { connected: false, configured: true, error: lastDbError };
  }
}

export function requireDb(): Db {
  if (!dbInstance || !dbConnected) {
    throw new DatabaseUnavailableError(
      isMongoConfigured()
        ? 'No hay conexión activa con MongoDB en este momento. Intenta reconectar.'
        : 'MongoDB no está configurado todavía (falta MONGODB_URI en el servidor).'
    );
  }
  return dbInstance;
}

export function getGridFsBucket(): GridFSBucket {
  const db = requireDb();
  if (!gridFsBucket) {
    gridFsBucket = new GridFSBucket(db, { bucketName: 'media' });
  }
  return gridFsBucket;
}
