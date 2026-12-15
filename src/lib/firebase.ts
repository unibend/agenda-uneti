import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';

export interface FirebaseInitStatus {
  configured: boolean;
  projectId: string;
  error?: string;
}

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let initPromise: Promise<FirebaseInitStatus> | null = null;

function readBuildTimeConfig(): FirebaseOptions | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
    appId,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim() || undefined,
  };
}

async function resolveFirebaseOptions(): Promise<FirebaseOptions | null> {
  const buildConfig = readBuildTimeConfig();
  if (buildConfig) return buildConfig;

  try {
    const res = await fetch('/api/public-config');
    if (!res.ok) return null;
    const data = (await res.json()) as {
      configured?: boolean;
      firebase?: FirebaseOptions;
    };
    if (data.configured && data.firebase?.apiKey && data.firebase?.projectId) {
      return data.firebase;
    }
    return null;
  } catch {
    return null;
  }
}

export async function initFirebaseClient(): Promise<FirebaseInitStatus> {
  if (firebaseAuth) {
    return {
      configured: true,
      projectId: firebaseApp?.options.projectId || '',
    };
  }

  if (!initPromise) {
    initPromise = (async () => {
      const options = await resolveFirebaseOptions();
      if (!options) {
        return {
          configured: false,
          projectId: '',
        };
      }

      firebaseApp = getApps().length > 0 ? getApp() : initializeApp(options);
      firebaseAuth = getAuth(firebaseApp);
      return {
        configured: true,
        projectId: options.projectId || '',
      };
    })();
  }

  return initPromise;
}

export function getFirebaseAuth(): Auth | null {
  return firebaseAuth;
}

export function onAuthStateChange(callback: (user: User | null) => void): () => void {
  if (!firebaseAuth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(firebaseAuth, callback);
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!firebaseAuth?.currentUser) return null;
  return firebaseAuth.currentUser.getIdToken(forceRefresh);
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos.';
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta registrada con ese correo.';
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'El formato del correo electrónico no es válido.';
    case 'auth/popup-closed-by-user':
      return 'Se cerró la ventana de inicio de sesión con Google antes de completar el acceso.';
    case 'auth/popup-blocked':
      return 'El navegador bloqueó la ventana emergente de Google. Permite ventanas emergentes o usa correo y contraseña.';
    case 'auth/unauthorized-domain':
      return 'Este dominio aún no está autorizado en Firebase Authentication (Settings → Authorized domains).';
    case 'auth/operation-not-allowed':
      return 'Este método de acceso no está habilitado en tu proyecto Firebase Console.';
    default:
      return error instanceof Error
        ? error.message
        : 'No se pudo completar la autenticación con Firebase.';
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (!firebaseAuth) {
    throw new Error('Firebase no está configurado todavía.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(firebaseAuth, provider);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  if (!firebaseAuth) {
    throw new Error('Firebase no está configurado todavía.');
  }
  const cred = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
  return cred.user;
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  if (!firebaseAuth) {
    throw new Error('Firebase no está configurado todavía.');
  }
  const cred = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
  const cleanName = displayName?.trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  return cred.user;
}

export async function signOutUser(): Promise<void> {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
}
