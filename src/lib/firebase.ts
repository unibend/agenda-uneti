import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type AuthCredential,
  type User,
} from 'firebase/auth';

export interface FirebaseInitStatus {
  configured: boolean;
  projectId: string;
  error?: string;
}

export class PendingCredentialLinkError extends Error {
  email: string;
  credential: AuthCredential;

  constructor(email: string, credential: AuthCredential) {
    super(
      email
        ? `La cuenta ${email} ya está registrada con correo y contraseña. Ingresa tu contraseña para vincular Google a la misma cuenta.`
        : 'Este correo ya está registrado con contraseña. Ingresa tu contraseña para vincular Google a la misma cuenta.'
    );
    this.name = 'PendingCredentialLinkError';
    this.email = email;
    this.credential = credential;
  }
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

export function getFirebaseErrorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
}

export function formatFirebaseAuthError(error: unknown): string {
  if (error instanceof PendingCredentialLinkError) {
    return error.message;
  }

  const code = getFirebaseErrorCode(error);

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos.';
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta registrada con ese correo.';
    case 'auth/account-exists-with-different-credential':
      return 'Este correo ya está asociado a otro método de inicio de sesión. Inicia con tu método original para vincular ambos.';
    case 'auth/provider-already-linked':
      return 'Este método de acceso ya está vinculado a tu cuenta.';
    case 'auth/credential-already-in-use':
      return 'Esa cuenta de Google ya está vinculada a otro usuario distinto.';
    case 'auth/requires-recent-login':
      return 'Por seguridad, vuelve a iniciar sesión antes de vincular otro método de acceso.';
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
    case 'auth/too-many-requests':
      return 'Demasiados intentos seguidos. Espera un momento antes de intentarlo de nuevo.';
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
  try {
    const cred = await signInWithPopup(firebaseAuth, provider);
    return cred.user;
  } catch (error) {
    if (getFirebaseErrorCode(error) === 'auth/account-exists-with-different-credential') {
      const pendingCred = GoogleAuthProvider.credentialFromError(
        error as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]
      );
      const customEmail =
        typeof error === 'object' &&
        error !== null &&
        'customData' in error &&
        typeof (error as { customData?: { email?: unknown } }).customData?.email === 'string'
          ? String((error as { customData?: { email?: string } }).customData?.email)
          : '';
      if (pendingCred) {
        throw new PendingCredentialLinkError(customEmail, pendingCred);
      }
    }
    throw error;
  }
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
  await sendEmailVerification(cred.user).catch(() => undefined);
  return cred.user;
}

export async function linkPasswordViaGoogleSignIn(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  if (!firebaseAuth) {
    throw new Error('Firebase no está configurado todavía.');
  }
  const cleanEmail = email.trim().toLowerCase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    login_hint: email.trim(),
  });

  const result = await signInWithPopup(firebaseAuth, provider);
  const signedEmail = (result.user.email || '').trim().toLowerCase();

  if (signedEmail !== cleanEmail) {
    await signOut(firebaseAuth).catch(() => undefined);
    throw new Error(
      `Seleccionaste ${result.user.email || 'otra cuenta'} en Google, que no coincide con ${email.trim()}. Selecciona exactamente el mismo correo para combinar las cuentas.`
    );
  }

  const alreadyHasPassword = result.user.providerData.some((p) => p.providerId === 'password');
  if (alreadyHasPassword) {
    throw new Error(
      'Tu cuenta ya tiene una contraseña registrada junto con Google. Inicia sesión con Google o con tu contraseña actual.'
    );
  }

  const passwordCred = EmailAuthProvider.credential(email.trim(), password);
  await linkWithCredential(result.user, passwordCred);

  const cleanName = displayName?.trim();
  if (cleanName && !result.user.displayName) {
    await updateProfile(result.user, { displayName: cleanName }).catch(() => undefined);
  }

  await result.user.reload();
  return result.user;
}

export async function linkGoogleWithEmailPassword(
  email: string,
  password: string,
  googleCredential: AuthCredential
): Promise<User> {
  if (!firebaseAuth) {
    throw new Error('Firebase no está configurado todavía.');
  }
  const emailResult = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
  await linkWithCredential(emailResult.user, googleCredential);
  await emailResult.user.reload();
  return emailResult.user;
}

export async function linkCurrentUserWithPassword(password: string): Promise<{
  providers: string[];
  emailVerified: boolean;
}> {
  const user = firebaseAuth?.currentUser;
  if (!user || !user.email) {
    throw new Error('Debes iniciar sesión con una cuenta que tenga correo electrónico.');
  }
  if (password.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres.');
  }

  const cred = EmailAuthProvider.credential(user.email, password);
  try {
    await linkWithCredential(user, cred);
  } catch (error) {
    const hasGoogle = user.providerData.some((p) => p.providerId === 'google.com');
    if (getFirebaseErrorCode(error) === 'auth/requires-recent-login' && hasGoogle) {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        prompt: 'select_account',
        login_hint: user.email,
      });
      await reauthenticateWithPopup(user, provider);
      await linkWithCredential(user, cred);
    } else {
      throw error;
    }
  }

  await user.reload();
  return {
    providers: user.providerData.map((p) => p.providerId),
    emailVerified: user.emailVerified,
  };
}

export async function linkCurrentUserWithGoogle(): Promise<{
  providers: string[];
  emailVerified: boolean;
}> {
  const user = firebaseAuth?.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para vincular Google.');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    ...(user.email ? { login_hint: user.email } : {}),
  });

  await linkWithPopup(user, provider);
  await user.reload();
  return {
    providers: user.providerData.map((p) => p.providerId),
    emailVerified: user.emailVerified,
  };
}

export async function sendVerificationToCurrentUser(): Promise<void> {
  const user = firebaseAuth?.currentUser;
  if (!user) {
    throw new Error('No hay sesión activa.');
  }
  await sendEmailVerification(user);
}

export async function reloadCurrentUserState(): Promise<{
  providers: string[];
  emailVerified: boolean;
} | null> {
  const user = firebaseAuth?.currentUser;
  if (!user) return null;
  await user.reload();
  return {
    providers: user.providerData.map((p) => p.providerId),
    emailVerified: user.emailVerified,
  };
}

export async function signOutUser(): Promise<void> {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
}
