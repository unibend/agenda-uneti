import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
  picture: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  )
);

export function getFirebaseProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    ''
  );
}

export function isFirebaseServerConfigured(): boolean {
  return Boolean(getFirebaseProjectId());
}

export async function verifyFirebaseIdToken(token: string): Promise<AuthenticatedUser> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID no está configurado en el servidor.');
  }

  const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ['RS256'],
  });

  const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!uid) {
    throw new Error('El token de Firebase no contiene un identificador de usuario válido.');
  }

  return {
    uid,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
    picture: typeof payload.picture === 'string' ? payload.picture : '',
  };
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isFirebaseServerConfigured()) {
    res.status(503).json({
      error:
        'La autenticación Firebase no está configurada en el servidor (falta FIREBASE_PROJECT_ID).',
    });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Token de autenticación vacío.' });
    return;
  }

  try {
    req.authUser = await verifyFirebaseIdToken(token);
    next();
  } catch {
    res.status(401).json({
      error: 'Tu sesión expiró o el token no es válido. Inicia sesión nuevamente.',
    });
  }
}
