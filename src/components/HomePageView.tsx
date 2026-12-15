import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Database,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import type { ServerHealthStatus } from '../lib/apiClient';
import {
  formatFirebaseAuthError,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase';

interface HomePageViewProps {
  firebaseConfigured: boolean;
  healthStatus: ServerHealthStatus | null;
  checkingHealth: boolean;
  onPingServer: () => Promise<void>;
}

export const HomePageView: React.FC<HomePageViewProps> = ({
  firebaseConfigured,
  healthStatus,
  checkingHealth,
  onPingServer,
}) => {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const openAuthModal = (targetMode: 'login' | 'register') => {
    setMode(targetMode);
    setErrorMsg(null);
    setAuthModalOpen(true);
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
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
    try {
      if (mode === 'register') {
        await registerWithEmail(email, password, displayName);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const serverOnline = Boolean(healthStatus?.ok);
  const dbOnline = Boolean(healthStatus?.dbConnected);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-[#E2E8F0] bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 md:px-8">
          <a
            href="#inicio"
            className="whitespace-nowrap shrink-0 font-display text-lg font-bold tracking-tight text-[#0F172A]"
          >
            UNETI Tracker
          </a>

          <nav
            aria-label="Secciones de la página"
            className="hidden items-center gap-6 text-sm font-medium text-[#475569] md:flex"
          >
            <a
              href="#capacidades"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline"
            >
              Capacidades
            </a>
            <a
              href="#flujo"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline"
            >
              Cómo funciona
            </a>
            <a
              href="#privacidad"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0F172A] hover:underline"
            >
              Privacidad y PWA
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
      <section id="inicio" className="border-b border-[#E2E8F0] bg-white">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-stretch gap-10 px-4 py-12 md:grid-cols-12 md:px-8 md:py-16">
          <div className="flex flex-col justify-center space-y-6 md:col-span-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
              Organizador académico personal para estudiantes UNETI · V2.0.0
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[#0F172A]"
              style={{
                fontSize: 'clamp(2.15rem, 3.8vw, 3.35rem)',
                lineHeight: 1.08,
                textWrap: 'balance',
              }}
            >
              Centraliza entregas, chats, PDFs y tu aula UNETI en un solo lugar.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-[#475569]">
              Empieza con un espacio en blanco privado respaldado en MongoDB. Conecta tu propia clave de Google AI Studio (u otro modelo compatible), sincroniza Moodle UNETI manualmente cuando tú decidas y conserva tu último reporte disponible incluso sin conexión.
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
                className="whitespace-nowrap text-sm font-medium text-[#0F172A] underline-offset-4 hover:text-[#2563EB] hover:underline"
              >
                Ya tengo una cuenta
              </button>
            </div>
          </div>

          <div className="md:col-span-6">
            <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#EFF6FF] lg:h-full lg:aspect-auto lg:min-h-[340px]">
              {!heroImgFailed ? (
                <img
                  src="/src/assets/images/uneti_workspace_hero_1797190276693.jpg"
                  alt="Escritorio universitario moderno con laptop mostrando cronograma académico, cuaderno de apuntes y guías de estudio impresas"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-8 text-center">
                  <GraduationCap className="h-10 w-10 text-[#2563EB]" />
                  <div className="font-display text-base font-bold text-[#0F172A]">
                    Espacio Académico UNETI V2.0.0
                  </div>
                  <p className="max-w-xs text-xs text-[#475569]">
                    Cronograma consolidado, corpus verificado, notas de voz transcritas y respaldo en MongoDB.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Core Capabilities — Asymmetric Bento */}
      <section id="capacidades" className="mx-auto max-w-6xl px-4 py-14 md:px-8">
        <div className="max-w-2xl space-y-2">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] md:text-3xl">
            Diseñado para el ritmo real de tus materias
          </h2>
          <p className="text-sm leading-relaxed text-[#475569]">
            Sin ruido visual ni conexiones automáticas ocultas. Cada fuente académica converge cuando tú generas tu reporte.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-12">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <GraduationCap className="h-4 w-4" />
              <span>01. Integración manual con Moodle UNETI</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">
              Campus oficial conectado bajo tu criterio
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Autentícate contra el campus oficial de UNETI para capturar tus cursos inscritos, entregas y calificaciones directamente hacia el generador de reportes y el buscador de corpus. La sincronización solo corre cuando la solicitas.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 md:col-span-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <KeyRound className="h-4 w-4" />
              <span>02. Tu propia clave de IA y voz</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">
              Google AI Studio u OpenAI-compatible
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Pega tu clave gratuita de AI Studio o configura un modelo compatible con OpenAI (extrayendo el texto de los PDFs en tu navegador) y Groq Whisper para transcribir audios.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 md:col-span-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <MessageSquareText className="h-4 w-4" />
              <span>03. Consultas con fuentes marcadas</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">
              Preguntas directas con citas exactas
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Elige mediante casillas qué materias, PDFs generales o información de Moodle consultar antes de preguntar sobre fechas, reglas de equipos o ponderaciones.
            </p>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <Database className="h-4 w-4" />
              <span>04. MongoDB GridFS + Migración desde v1.0</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">
              Tus archivos e historial portátiles
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Guarda chats JSON, documentos PDF y notas de voz en tu cuenta privada de MongoDB o importa un respaldo legacy de la versión v1.0 desde Configuración eligiendo si deseas combinar o reemplazar.
            </p>
          </div>
        </div>
      </section>

      {/* Workflow Section */}
      <section id="flujo" className="border-y border-[#E2E8F0] bg-white py-14">
        <div className="mx-auto max-w-6xl px-4 md:px-8">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            Cómo empezar en tres pasos
          </h2>

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="border-t border-[#CBD5E1] pt-4">
              <div className="font-mono text-xs font-semibold text-[#2563EB]">01.</div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A]">
                Abre tu espacio personal
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
                Inicia sesión con Google o correo electrónico. Tu base arranca limpia y separada del resto de usuarios.
              </p>
            </div>

            <div className="border-t border-[#CBD5E1] pt-4">
              <div className="font-mono text-xs font-semibold text-[#2563EB]">02.</div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A]">
                Conecta tu clave y tus fuentes
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
                Guarda tu API key cifrada en Configuración, sincroniza UNETI Moodle manualmente o carga chats JSON, PDFs y audios.
              </p>
            </div>

            <div className="border-t border-[#CBD5E1] pt-4">
              <div className="font-mono text-xs font-semibold text-[#2563EB]">03.</div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[#0F172A]">
                Genera y consulta sin conexión
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
                Construye el cronograma y reporte consolidado. El último estado queda guardado localmente para abrirlo como PWA sin internet.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Privacy, Server Wake & Self-Hosting */}
      <section id="privacidad" className="mx-auto max-w-6xl px-4 py-14 md:px-8">
        <div className="grid grid-cols-1 gap-6 rounded-lg border border-[#E2E8F0] bg-white p-6 md:grid-cols-12 md:p-8">
          <div className="space-y-3 md:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <ShieldCheck className="h-4 w-4" />
              <span>Privacidad, cifrado y control de servidor</span>
            </div>
            <h2 className="font-display text-xl font-bold text-[#0F172A]">
              Claves cifradas en servidor y caché local preparada para dormir en Render
            </h2>
            <p className="text-sm leading-relaxed text-[#475569]">
              Las claves de API y tokens de Moodle se cifran con AES-256-GCM antes de tocar MongoDB. Cuando el servicio alojado esté en reposo, puedes consultar tus datos locales de inmediato o despertar el servidor con un clic antes de iniciar sesión. También puedes autoalojarlo en Node.js siguiendo la guía del repositorio.
            </p>
          </div>

          <div className="flex flex-col justify-between gap-4 border-t border-[#E2E8F0] pt-4 md:col-span-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#0F172A]">
                Estado actual del servidor
              </div>
              <div className="flex items-center gap-2 text-xs text-[#475569]">
                {serverOnline ? (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      dbOnline ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                    }`}
                  />
                ) : (
                  <WifiOff className="h-3.5 w-3.5 text-[#DC2626]" />
                )}
                <span>
                  {!serverOnline
                    ? 'Servidor desconectado o iniciando'
                    : dbOnline
                      ? 'Servidor y MongoDB listos'
                      : 'Servidor activo (MongoDB pendiente)'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void onPingServer()}
                disabled={checkingHealth}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-60"
              >
                {checkingHealth ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#2563EB]" />
                )}
                <span>Conectar / Despertar servidor</span>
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
      <footer className="border-t border-[#E2E8F0] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-6 text-xs text-[#64748B] sm:flex-row sm:items-center md:px-8">
          <div className="font-medium text-[#0F172A]">UNETI Tracker · V2.0.0</div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#capacidades" className="hover:text-[#0F172A]">
              Capacidades
            </a>
            <a href="#flujo" className="hover:text-[#0F172A]">
              Cómo funciona
            </a>
            <a href="#privacidad" className="hover:text-[#0F172A]">
              Privacidad y PWA
            </a>
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="font-medium text-[#2563EB] hover:underline"
            >
              Iniciar sesión
            </button>
          </div>
        </div>
      </footer>

      {/* Firebase Sign-In / Registration Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  {mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta nueva'}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Autenticación segura con Firebase
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Cerrar ventana de acceso"
                className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!firebaseConfigured && (
              <div className="mt-4 rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                Falta configurar las variables de Firebase (<code className="font-mono">VITE_FIREBASE_*</code> o <code className="font-mono">FIREBASE_*</code>) en el entorno.
              </div>
            )}

            {errorMsg && (
              <div className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="mt-5 space-y-4">
              <button
                type="button"
                disabled={!firebaseConfigured || submitting}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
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
                <div className="flex-grow border-t border-[#E2E8F0]" />
                <span className="mx-3 shrink-0 text-[11px] uppercase tracking-wider text-[#94A3B8]">
                  o con tu correo
                </span>
                <div className="flex-grow border-t border-[#E2E8F0]" />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-[#334155]">
                      Nombre completo (opcional)
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ej. María Pérez"
                      disabled={!firebaseConfigured || submitting}
                      className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#334155]">
                    Correo electrónico
                  </label>
                  <div className="relative mt-1">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="estudiante@correo.com"
                      disabled={!firebaseConfigured || submitting}
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155]">Contraseña</label>
                  <div className="relative mt-1">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      disabled={!firebaseConfigured || submitting}
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none"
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

              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMode((m) => (m === 'login' ? 'register' : 'login'));
                    setErrorMsg(null);
                  }}
                  className="font-medium text-[#2563EB] hover:underline"
                >
                  {mode === 'login' ? '¿No tienes cuenta? Regístrate' : 'Ya tengo cuenta'}
                </button>

                <button
                  type="button"
                  onClick={() => void onPingServer()}
                  disabled={checkingHealth}
                  className="inline-flex items-center gap-1.5 text-[#64748B] hover:text-[#0F172A]"
                >
                  {checkingHealth ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[#2563EB]" />
                  ) : (
                    <span
                      className={`h-2 w-2 rounded-full ${
                        !serverOnline
                          ? 'bg-[#DC2626]'
                          : dbOnline
                            ? 'bg-[#16A34A]'
                            : 'bg-[#D97706]'
                      }`}
                    />
                  )}
                  <span>{serverOnline ? 'Servidor listo' : 'Despertar servidor'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
