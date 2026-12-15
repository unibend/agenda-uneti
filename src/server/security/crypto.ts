import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const KEY_LENGTH = 32;

let ephemeralDevKey: Buffer | null = null;
let warnedMissingSecret = false;

export function isEncryptionConfigured(): boolean {
  return Boolean(process.env.ENCRYPTION_SECRET && process.env.ENCRYPTION_SECRET.trim().length > 0);
}

function resolveKeyMaterial(): Buffer {
  const raw = process.env.ENCRYPTION_SECRET?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    try {
      const b64 = Buffer.from(raw, 'base64');
      if (b64.length === KEY_LENGTH) {
        return b64;
      }
    } catch {
      // Fall through to SHA-256 derivation
    }
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Falta configurar ENCRYPTION_SECRET en el servidor para cifrar claves de forma segura.'
    );
  }

  if (!ephemeralDevKey) {
    ephemeralDevKey = crypto.randomBytes(KEY_LENGTH);
  }
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      '[crypto] ENCRYPTION_SECRET no está definido; usando clave temporal de desarrollo en memoria.'
    );
  }
  return ephemeralDevKey;
}

export function encryptSecret(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';

  const key = resolveKeyMaterial();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string | null | undefined): string {
  if (!payload || !payload.trim()) return '';
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Formato de secreto cifrado inválido.');
  }

  const key = resolveKeyMaterial();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(plaintext: string | null | undefined): string {
  const clean = (plaintext || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) {
    return `••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function maskEncryptedSecret(encryptedPayload: string | null | undefined): string {
  if (!encryptedPayload) return '';
  try {
    return maskSecret(decryptSecret(encryptedPayload));
  } catch {
    return '••••clave';
  }
}

export function signMediaToken(uid: string, fileId: string, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ uid, fileId, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', resolveKeyMaterial())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMediaToken(token: string, expectedFileId: string): { uid: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', resolveKeyMaterial())
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      fileId?: string;
      exp?: number;
    };
    if (!parsed.uid || parsed.fileId !== expectedFileId) return null;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { uid: parsed.uid };
  } catch {
    return null;
  }
}
