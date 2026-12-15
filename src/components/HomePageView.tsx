import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileJson,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  Moon,
  RefreshCw,
  Server,
  Sun,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import type { AuthCredential } from 'firebase/auth';
import type { ThemeMode } from '../hooks/useTheme';
import type { ServerHealthStatus } from '../lib/apiClient';
import {
  formatFirebaseAuthError,
  getFirebaseErrorCode,
  linkGoogleWithEmailPassword,
  linkPasswordViaGoogleSignIn,
  PendingCredentialLinkError,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase';
import { PWAInstallBanner } from './PWAInstallUI';

interface HomePageViewProps {
  firebaseConfigured: boolean;
  healthStatus: ServerHealthStatus | null;
  checkingHealth: boolean;
  onPingServer: () => Promise<void>;
  theme: ThemeMode;
  onToggleTheme: () => void;
  pwaBannerDismissed?: boolean;
  onDismissPwaBanner?: () => void;
}

type LinkOfferState =
  | {
      kind: 'link-password-via-google';
      email: string;
      password: string;
      displayName: string;
    }
  | {
      kind: 'link-google-with-password';
      email: string;
      credential: AuthCredential;
    };

export const HomePageView: React.FC<HomePageViewProps> = ({
  firebaseConfigured,
  healthStatus,
  checkingHealth,
  onPingServer,
  theme,
  onToggleTheme,
  pwaBannerDismissed = false,
  onDismissPwaBanner,
}) => {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [linkOffer, setLinkOffer] = useState<LinkOfferState | null>(null);
  const [linkEmailInput, setLinkEmailInput] = useState('');
  const [linkPasswordInput, setLinkPasswordInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const openAuthModal = (targetMode: 'login' | 'register') => {
    setMode(targetMode);
    setErrorMsg(null);
    setLinkOffer(null);
    setLinkPasswordInput('');
    setAuthModalOpen(true);
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setLinkOffer(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      if (err instanceof PendingCredentialLinkError) {
        const resolvedEmail = err.email || email.trim();
        setLinkEmailInput(resolvedEmail);
        setLinkPasswordInput('');
        setLinkOffer({
          kind: 'link-google-with-password',
          email: resolvedEmail,
          credential: err.credential,
        });
      } else {
        setErrorMsg(formatFirebaseAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('Ingresa tu correo y contraseña.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setLinkOffer(null);
    try {
      if (mode === 'register') {
        await registerWithEmail(email, password, displayName);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      if (mode === 'register' && getFirebaseErrorCode(err) === 'auth/email-already-in-use') {
        setLinkOffer({
          kind: 'link-password-via-google',
          email: email.trim(),
          password,
          displayName: displayName.trim(),
        });
      } else {
        setErrorMsg(formatFirebaseAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmLinkPasswordViaGoogle = async () => {
    if (!linkOffer || linkOffer.kind !== 'link-password-via-google') return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await linkPasswordViaGoogleSignIn(
        linkOffer.email,
        linkOffer.password,
        linkOffer.displayName
      );
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmLinkGoogleWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkOffer || linkOffer.kind !== 'link-google-with-password') return;
    if (!linkEmailInput.trim() || !linkPasswordInput) {
      setErrorMsg('Ingresa tu correo y contraseña actual para vincular Google.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await linkGoogleWithEmailPassword(
        linkEmailInput.trim(),
        linkPasswordInput,
        linkOffer.credential
      );
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const serverOnline = Boolean(healthStatus?.ok);
  const storageReady = Boolean(healthStatus?.dbConnected);
  const serverStatusLabel = checkingHealth
    ? 'Comprobando estado del servidor...'
    : !serverOnline
      ? 'Servidor en reposo o iniciando'
      : storageReady
        ? 'Servidor listo'
        : 'Servidor activo (guardado en preparación)';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 md:px-8">
          <a
            href="#inicio"
            className="whitespace-nowrap shrink-0 font-display text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#F1F5F9]"
          >
            UNETI Tracker
          </a>

          <nav
            aria-label="Secciones de la página"
            className="hidden items-center gap-6 text-sm font-medium text-[#475569] dark:text-[#94A3B8] md:flex"
          >
            <a
              href="#que-necesitas"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline dark:hover:text-[#F1F5F9]"
            >
              Qué necesitas
            </a>
            <a
              href="#como-funciona"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline dark:hover:text-[#F1F5F9]"
            >
              Cómo se usa
            </a>
            <a
              href="#acceso"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline dark:hover:text-[#F1F5F9]"
            >
              Acceso y sin conexión
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]"
            >
              Iniciar sesión
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section
        id="inicio"
        className="border-b border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]"
      >
        {onDismissPwaBanner && (
          <div className="mx-auto max-w-6xl px-4 pt-4 md:px-8">
            <PWAInstallBanner
              dismissed={pwaBannerDismissed}
              onDismiss={onDismissPwaBanner}
            />
          </div>
        )}

        <div className="mx-auto grid max-w-6xl grid-cols-1 items-stretch gap-10 px-4 py-12 md:grid-cols-12 md:px-8 md:py-16">
          <div className="flex flex-col justify-center space-y-6 md:col-span-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
              Organizador académico personal para estudiantes UNETI
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[#0F172A] dark:text-[#F1F5F9]"
              style={{
                fontSize: 'clamp(2.15rem, 3.8vw, 3.35rem)',
                lineHeight: 1.08,
                textWrap: 'balance',
              }}
            >
              Centraliza entregas, chats, PDFs y tu aula UNETI en un solo lugar.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Reúne tus exportaciones de Telegram, guías en PDF, notas de voz y las tareas de tu aula virtual en un cronograma claro. Solo necesitas tu propia clave de Gemini y subir tus archivos para empezar.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8]"
              >
                <span>Crear cuenta gratis</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="whitespace-nowrap text-sm font-medium text-[#0F172A] underline-offset-4 hover:text-[#2563EB] hover:underline dark:text-[#E2E8F0] dark:hover:text-[#60A5FA]"
              >
                Ya tengo una cuenta
              </button>
            </div>

            {/* Utility Controls Outside Header: Theme Toggle + Server State Modal Trigger */}
            <div className="flex flex-wrap items-center gap-3 border-t border-[#E2E8F0] pt-4 text-xs dark:border-[#1F2937]">
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="h-3.5 w-3.5 text-[#FBBF24]" />
                    <span>Modo claro</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>Modo oscuro</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setServerModalOpen(true)}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155] dark:hover:text-[#F1F5F9]"
              >
                {checkingHealth ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                ) : (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      !serverOnline
                        ? 'bg-[#DC2626]'
                        : storageReady
                          ? 'bg-[#16A34A]'
                          : 'bg-[#D97706]'
                    }`}
                  />
                )}
                <span>Estado del servidor</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-6">
            <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#EFF6FF] dark:border-[#1F2937] dark:bg-[#0F172A] lg:h-full lg:aspect-auto lg:min-h-[340px]">
              {!heroImgFailed ? (
                <img
                  src="/src/assets/images/uneti_workspace_hero_1797190276693.jpg"
                  alt="Escritorio universitario con laptop mostrando cronograma académico, cuaderno de apuntes y guías de estudio"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover dark:brightness-90"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-8 text-center">
                  <GraduationCap className="h-10 w-10 text-[#2563EB] dark:text-[#60A5FA]" />
                  <div className="font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                    Espacio Académico UNETI
                  </div>
                  <p className="max-w-xs text-xs text-[#475569] dark:text-[#94A3B8]">
                    Cronograma consolidado, consultas por materia, notas de voz transcritas y lectura de PDFs.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* What You Need & Core Capabilities — Asymmetric Bento */}
      <section id="que-necesitas" className="mx-auto max-w-6xl px-4 py-14 md:px-8">
        <div className="max-w-2xl space-y-2">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F1F5F9] md:text-3xl">
            Qué necesitas para usar la aplicación
          </h2>
          <p className="text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Tu cuenta inicia vacía y solo procesa los materiales que tú decidas agregar para organizar tus materias.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-12">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <KeyRound className="h-4 w-4" />
              <span>01. Trae tu clave de Gemini</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Necesitas tu propia Gemini API key
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Puedes conseguir una clave gratuita en Google AI Studio y pegarla una sola vez en Configuración. La aplicación la usa para leer tus archivos, transcribir audios, detectar fechas límite y responder tus dudas.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:col-span-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <FileJson className="h-4 w-4" />
              <span>02. Tus chats de Telegram y archivos</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Sube archivos .json, PDFs y audios
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Exporta el historial de los grupos de tus materias desde Telegram en formato JSON y súbelo junto con guías en PDF o notas de voz de profesores para reunir toda la información.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:col-span-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <GraduationCap className="h-4 w-4" />
              <span>03. Aula virtual UNETI opcional</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Sincroniza tus materias cuando tú quieras
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Si lo deseas, conecta tu cuenta del campus UNETI para importar tus cursos y entregas pendientes manualmente cuando decidas actualizar tu reporte.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <MessageSquareText className="h-4 w-4" />
              <span>04. Preguntas por materia con citas</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Elige qué fuentes consultar antes de preguntar
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Marca con casillas qué materias, PDFs o datos del aula quieres incluir y pregunta sobre fechas, reglas de equipos o ponderaciones obteniendo respuestas con las fuentes exactas.
            </p>
          </div>
        </div>
      </section>

      {/* Workflow Section */}
      <section
        id="como-funciona"
        className="border-y border-[#E2E8F0] bg-white py-14 dark:border-[#1F2937] dark:bg-[#111827]"
      >
        <div className="mx-auto max-w-6xl px-4 md:px-8">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Cómo empezar en tres pasos
          </h2>

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="border-t border-[#CBD5E1] pt-4 dark:border-[#334155]">
              <div className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                01.
              </div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                Crea tu espacio privado
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                Entra con Google o con tu correo electrónico. Tu espacio personal es privado y está separado del de otros estudiantes.
              </p>
            </div>

            <div className="border-t border-[#CBD5E1] pt-4 dark:border-[#334155]">
              <div className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                02.
              </div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                Agrega tu clave de Gemini y archivos
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                Guarda tu Gemini API key en Configuración y sube tus exportaciones JSON de Telegram, PDFs, audios o datos de tu aula UNETI.
              </p>
            </div>

            <div className="border-t border-[#CBD5E1] pt-4 dark:border-[#334155]">
              <div className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                03.
              </div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                Genera tu cronograma y consúltalo
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                Crea tu reporte unificado de fechas límite y conflictos. Tu último reporte queda guardado en tu dispositivo para revisarlo incluso sin internet.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Access, Offline & Server State Modal Trigger */}
      <section id="acceso" className="mx-auto max-w-6xl px-4 py-14 md:px-8">
        <div className="grid grid-cols-1 gap-6 rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:grid-cols-12 md:p-8">
          <div className="space-y-3 md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <Server className="h-4 w-4" />
              <span>Acceso rápido y modo sin conexión</span>
            </div>
            <h2 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Tu último reporte siempre disponible en tu dispositivo
            </h2>
            <p className="text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Puedes instalar la aplicación en tu teléfono o computadora para consultar tu último cronograma sin conexión. Si el servicio estuvo inactivo y tardó en responder, abre el panel de estado del servidor para despertarlo antes de iniciar sesión.
            </p>
          </div>

          <div className="flex flex-col justify-between gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937] md:col-span-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Estado actual del servidor
              </div>
              <div className="flex items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8]">
                {serverOnline ? (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      storageReady ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                    }`}
                  />
                ) : (
                  <WifiOff className="h-3.5 w-3.5 text-[#DC2626] dark:text-[#F87171]" />
                )}
                <span>{serverStatusLabel}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setServerModalOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
              >
                <Server className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>Ver estado del servidor</span>
              </button>

              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <span>Entrar a mi espacio</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-6 text-xs text-[#64748B] dark:text-[#94A3B8] sm:flex-row sm:items-center md:px-8">
          <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">UNETI Tracker</div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#que-necesitas" className="hover:text-[#0F172A] dark:hover:text-[#F1F5F9]">
              Qué necesitas
            </a>
            <a href="#como-funciona" className="hover:text-[#0F172A] dark:hover:text-[#F1F5F9]">
              Cómo se usa
            </a>
            <button
              type="button"
              onClick={() => setServerModalOpen(true)}
              className="hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
            >
              Estado del servidor
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1 hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-[#FBBF24]" />
                  <span>Modo claro</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Modo oscuro</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              Iniciar sesión
            </button>
          </div>
        </div>
      </footer>

      {/* Server State Modal */}
      {serverModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="server-modal-title"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937]">
              <div>
                <h2
                  id="server-modal-title"
                  className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  Estado del servidor
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Comprueba si la aplicación está lista para iniciar sesión y sincronizar tus archivos
                </p>
              </div>
              <button
                type="button"
                onClick={() => setServerModalOpen(false)}
                aria-label="Cerrar estado del servidor"
                className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#334155] dark:bg-[#0F172A]">
                <div className="flex items-center gap-2.5 text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {checkingHealth ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                  ) : serverOnline ? (
                    <CheckCircle2
                      className={`h-4 w-4 ${
                        storageReady ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#D97706]'
                      }`}
                    />
                  ) : (
                    <WifiOff className="h-4 w-4 text-[#DC2626] dark:text-[#F87171]" />
                  )}
                  <span>{serverStatusLabel}</span>
                </div>
                {typeof healthStatus?.latencyMs === 'number' && serverOnline && (
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    {healthStatus.latencyMs} ms
                  </span>
                )}
              </div>

              <div className="space-y-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs leading-relaxed text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/50 dark:text-[#BFDBFE]">
                <div className="font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                  ¿Qué hace el botón «Conectar / Despertar servidor»?
                </div>
                <p>
                  Cuando la aplicación pasa un tiempo sin usarse, el servidor entra en reposo automático. Al pulsar este botón, envías una señal para encenderlo y confirmar que esté disponible antes de iniciar sesión o subir tus chats, PDFs y audios.
                </p>
                <p>
                  Si el servidor ya está activo, el botón solo vuelve a verificar la conexión al instante. Si estaba en reposo, despertarlo puede tardar entre 20 y 60 segundos.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void onPingServer()}
                  disabled={checkingHealth}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {checkingHealth ? 'Conectando...' : 'Conectar / Despertar servidor'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setServerModalOpen(false)}
                  className="rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sign-In / Registration Modal */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937]">
              <div>
                <h2
                  id="auth-modal-title"
                  className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  {mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta nueva'}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Accede a tu espacio académico privado con Google o correo
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Cerrar ventana de acceso"
                className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!firebaseConfigured && (
              <div className="mt-4 rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/60 dark:text-[#FDE68A]">
                El inicio de sesión no está disponible en este momento. Intenta de nuevo más tarde.
              </div>
            )}

            {errorMsg && (
              <div className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/70 dark:text-[#FCA5A5]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {linkOffer?.kind === 'link-password-via-google' && (
              <div className="mt-4 space-y-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/60 dark:text-[#BFDBFE]">
                <div className="font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                  Ya existe una cuenta con {linkOffer.email}
                </div>
                <p className="leading-relaxed text-[#1E40AF] dark:text-[#BFDBFE]">
                  Si entraste antes con Google, inicia sesión con Google ahora para combinar esta contraseña con tu misma cuenta y poder acceder con ambos métodos.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConfirmLinkPasswordViaGoogle()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-2 font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Continuar con Google y combinar</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setMode('login');
                      setLinkOffer(null);
                      setErrorMsg(null);
                    }}
                    className="rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#E2E8F0] dark:hover:bg-[#334155]"
                  >
                    Entrar con contraseña
                  </button>
                </div>
              </div>
            )}

            {linkOffer?.kind === 'link-google-with-password' && (
              <form
                onSubmit={handleConfirmLinkGoogleWithPassword}
                className="mt-4 space-y-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/60 dark:text-[#BFDBFE]"
              >
                <div className="font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                  Confirma tu contraseña para vincular Google
                </div>
                <p className="leading-relaxed text-[#1E40AF] dark:text-[#BFDBFE]">
                  Ese correo ya tiene una cuenta con contraseña. Ingresa tu contraseña actual para combinar el acceso con Google en la misma cuenta.
                </p>
                <div>
                  <label className="block font-medium text-[#1E3A8A] dark:text-[#BFDBFE]">
                    Correo electrónico
                  </label>
                  <input
                    type="email"
                    required
                    value={linkEmailInput}
                    onChange={(e) => setLinkEmailInput(e.target.value)}
                    disabled={submitting}
                    className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#1E3A8A] dark:text-[#BFDBFE]">
                    Contraseña actual
                  </label>
                  <input
                    type="password"
                    required
                    value={linkPasswordInput}
                    onChange={(e) => setLinkPasswordInput(e.target.value)}
                    disabled={submitting}
                    placeholder="Tu contraseña registrada"
                    className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-2 font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Combinar Google con mi cuenta</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setLinkOffer(null);
                      setLinkPasswordInput('');
                      setErrorMsg(null);
                    }}
                    className="rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#E2E8F0] dark:hover:bg-[#334155]"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="mt-5 space-y-4">
              <button
                type="button"
                disabled={!firebaseConfigured || submitting}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Continuar con Google</span>
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#E2E8F0] dark:border-[#1F2937]" />
                <span className="mx-3 shrink-0 text-[11px] uppercase tracking-wider text-[#94A3B8] dark:text-[#64748B]">
                  o con tu correo
                </span>
                <div className="flex-grow border-t border-[#E2E8F0] dark:border-[#1F2937]" />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                      Nombre completo (opcional)
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ej. María Pérez"
                      disabled={!firebaseConfigured || submitting}
                      className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                    Correo electrónico
                  </label>
                  <div className="relative mt-1">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8] dark:text-[#64748B]" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="estudiante@correo.com"
                      disabled={!firebaseConfigured || submitting}
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                    Contraseña
                  </label>
                  <div className="relative mt-1">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8] dark:text-[#64748B]" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      disabled={!firebaseConfigured || submitting}
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!firebaseConfigured || submitting}
                  className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : mode === 'register' ? (
                    <UserPlus className="h-4 w-4" />
                  ) : null}
                  <span>
                    {submitting
                      ? 'Procesando...'
                      : mode === 'register'
                        ? 'Crear cuenta'
                        : 'Entrar a mi espacio'}
                  </span>
                </button>
              </form>

              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs dark:border-[#1F2937]">
                <button
                  type="button"
                  onClick={() => {
                    setMode((m) => (m === 'login' ? 'register' : 'login'));
                    setErrorMsg(null);
                    setLinkOffer(null);
                  }}
                  className="font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                >
                  {mode === 'login' ? '¿No tienes cuenta? Regístrate' : 'Ya tengo cuenta'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAuthModalOpen(false);
                    setServerModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                  ) : (
                    <span
                      className={`h-2 w-2 rounded-full ${
                        !serverOnline
                          ? 'bg-[#DC2626]'
                          : storageReady
                            ? 'bg-[#16A34A]'
                            : 'bg-[#D97706]'
                      }`}
                    />
                  )}
                  <span>{serverOnline ? 'Servidor listo' : 'Estado del servidor'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
