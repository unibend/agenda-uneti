import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Download,
  FileJson,
  Files,
  GraduationCap,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mic,
  Moon,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import {
  connectMoodleAccount,
  deleteAllAccountData,
  disconnectMoodleAccount,
  saveUserAiConfig,
  saveUserPreferences,
  syncMoodleNow,
  type AiProviderKind,
  type BulkDeleteScope,
  type DecisionModelId,
  type PublicUserConfigSummary,
  type ServerHealthStatus,
  type SttProviderKind,
} from '../lib/apiClient';
import {
  formatFirebaseAuthError,
  linkCurrentUserWithGoogle,
  linkCurrentUserWithPassword,
  reloadCurrentUserState,
  sendVerificationToCurrentUser,
} from '../lib/firebase';
import type { ThemeMode } from '../hooks/useTheme';
import type { AppUpdateState } from '../lib/appUpdater';
import {
  APP_BUILD_ID,
  APP_VERSION,
  CACHE_SCHEMA_VERSION,
  formatShortBuildId,
} from '../lib/appVersion';
import type { MoodleSnapshotPayload } from '../types/academic';
import { PWAInstallButton } from './PWAInstallUI';

type SettingsTab = 'conexiones' | 'cuenta' | 'preferencias';

interface SettingsViewProps {
  userEmail: string;
  userUid: string;
  authProviders?: string[];
  emailVerified?: boolean;
  dbConnected: boolean;
  hostGeminiFallbackEnabled?: boolean;
  healthStatus: ServerHealthStatus | null;
  checkingHealth: boolean;
  connectionMode?: 'connected' | 'cached' | 'waking' | 'offline';
  pendingOutboxCount?: number;
  lastSyncedAt?: string | null;
  syncingOutbox?: boolean;
  appUpdate?: AppUpdateState;
  config: PublicUserConfigSummary | null;
  moodle: MoodleSnapshotPayload | null;
  counts: {
    chats: number;
    audios: number;
    pdfs: number;
    threads: number;
    courses: number;
  };
  exportingBackup: boolean;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  onPingServer: () => Promise<void>;
  onSyncOutboxNow?: () => Promise<void>;
  onCheckForUpdate?: () => Promise<void>;
  onApplyUpdate?: () => void;
  onConfigUpdated: (next: PublicUserConfigSummary) => void;
  onMoodleUpdated: (next: MoodleSnapshotPayload) => void;
  onAuthMethodsChanged?: (state: { providers: string[]; emailVerified: boolean }) => void;
  onExportBackup: () => Promise<void>;
  onSelectBackupFile: (file: File) => Promise<void>;
  onResetLocalWorkspace: () => Promise<void>;
  onAccountDataWiped: () => Promise<void>;
  onBulkDeleteScope?: (scope: BulkDeleteScope) => Promise<void>;
  onSignOut: () => Promise<void>;
  onNavigateTab: (tab: 'analyzer' | 'audio' | 'pdfs') => void;
}

const LOCKED_UNETI_URL = 'https://www.uneti.edu.ve/campus';

const GEMINI_MODEL_OPTIONS = [
  { value: 'gemini-helium', label: 'gemini-helium (Predeterminado)' },
  { value: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Estable)' },
  { value: 'gemini-4-neon', label: 'gemini-4-neon (Alta capacidad)' },
  { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Ligero)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  userEmail,
  userUid,
  authProviders = [],
  emailVerified = false,
  dbConnected,
  hostGeminiFallbackEnabled = false,
  healthStatus,
  checkingHealth,
  connectionMode,
  pendingOutboxCount = 0,
  lastSyncedAt,
  syncingOutbox = false,
  appUpdate,
  config,
  moodle,
  counts,
  exportingBackup,
  theme = 'dark',
  onToggleTheme,
  onPingServer,
  onSyncOutboxNow,
  onCheckForUpdate,
  onApplyUpdate,
  onConfigUpdated,
  onMoodleUpdated,
  onAuthMethodsChanged,
  onExportBackup,
  onSelectBackupFile,
  onResetLocalWorkspace,
  onAccountDataWiped,
  onBulkDeleteScope,
  onSignOut,
  onNavigateTab,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('conexiones');

  // Preferences state
  const [displayName, setDisplayName] = useState('');
  const [compactMode, setCompactMode] = useState(false);
  const [autoConnectServer, setAutoConnectServer] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // AI & STT state
  const [aiProvider, setAiProvider] = useState<AiProviderKind>('gemini');
  const [geminiModel, setGeminiModel] = useState('gemini-helium');
  const [geminiKey, setGeminiKey] = useState('');
  const [openAiBaseUrl, setOpenAiBaseUrl] = useState('');
  const [openAiModel, setOpenAiModel] = useState('');
  const [openAiKey, setOpenAiKey] = useState('');
  const [aiSameModelRetries, setAiSameModelRetries] = useState<number>(2);
  const [aiFallbackEnabled, setAiFallbackEnabled] = useState<boolean>(false);
  const [aiFallbackModel, setAiFallbackModel] = useState<string>('gemini-3.5-flash-lite');
  const [aiFallbackRetries, setAiFallbackRetries] = useState<number>(1);
  const [decisionEnabled, setDecisionEnabled] = useState<boolean>(true);
  const [decisionModel, setDecisionModel] = useState<DecisionModelId>('gemini-decision-2');
  const [decisionThreshold, setDecisionThreshold] = useState<number>(0.35);
  const [sttProvider, setSttProvider] = useState<SttProviderKind>('gemini');
  const [sttModel, setSttModel] = useState('');
  const [groqKey, setGroqKey] = useState('');
  const [savingAi, setSavingAi] = useState(false);

  // UNETI Moodle state (no change alerts or logs displayed)
  const [moodleUsername, setMoodleUsername] = useState('');
  const [moodlePassword, setMoodlePassword] = useState('');
  const [moodleUseMock, setMoodleUseMock] = useState(false);
  const [moodleConnecting, setMoodleConnecting] = useState(false);
  const [moodleSyncing, setMoodleSyncing] = useState(false);
  const [moodleDisconnecting, setMoodleDisconnecting] = useState(false);

  // Legacy v1.0 collapsible disclosure & workspace reset/wipe state
  const [legacyExpanded, setLegacyExpanded] = useState(false);
  const [confirmResetLocal, setConfirmResetLocal] = useState(false);
  const [confirmWipeCloud, setConfirmWipeCloud] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [confirmBulkScope, setConfirmBulkScope] = useState<BulkDeleteScope | null>(null);
  const [bulkDeletingScope, setBulkDeletingScope] = useState<BulkDeleteScope | null>(null);

  // Account linking state
  const [linkedProviders, setLinkedProviders] = useState<string[]>(authProviders);
  const [isEmailVerified, setIsEmailVerified] = useState<boolean>(emailVerified);
  const [showAddPasswordForm, setShowAddPasswordForm] = useState(false);
  const [linkNewPassword, setLinkNewPassword] = useState('');
  const [linkConfirmPassword, setLinkConfirmPassword] = useState('');
  const [linkingMethod, setLinkingMethod] = useState<
    'google' | 'password' | 'verify' | 'refresh' | null
  >(null);

  // Feedback banners
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const legacyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLinkedProviders(authProviders);
    setIsEmailVerified(emailVerified);
  }, [authProviders, emailVerified]);

  const onAuthMethodsChangedRef = useRef(onAuthMethodsChanged);
  useEffect(() => {
    onAuthMethodsChangedRef.current = onAuthMethodsChanged;
  }, [onAuthMethodsChanged]);

  useEffect(() => {
    if (activeTab !== 'cuenta') return;
    let active = true;
    void reloadCurrentUserState()
      .then((state) => {
        if (!active || !state) return;
        setLinkedProviders(state.providers);
        setIsEmailVerified(state.emailVerified);
        onAuthMethodsChangedRef.current?.(state);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [activeTab]);

  useEffect(() => {
    if (!config) return;
    setDisplayName(config.preferences.displayName || '');
    setCompactMode(Boolean(config.preferences.compactMode));
    setAutoConnectServer(config.preferences.autoConnectServer !== false);

    setAiProvider(config.aiProvider || 'gemini');
    setGeminiModel(config.geminiModel || 'gemini-helium');
    setOpenAiBaseUrl(config.openAiBaseUrl || '');
    setOpenAiModel(config.openAiModel || '');
    setAiSameModelRetries(
      typeof config.aiSameModelRetries === 'number' ? config.aiSameModelRetries : 2
    );
    setAiFallbackEnabled(Boolean(config.aiFallbackEnabled));
    setAiFallbackModel(config.aiFallbackModel || 'gemini-3.5-flash-lite');
    setAiFallbackRetries(
      typeof config.aiFallbackRetries === 'number' ? config.aiFallbackRetries : 1
    );
    setDecisionEnabled(config.decisionEnabled !== false);
    setDecisionModel(
      config.decisionModel === undefined ? 'gemini-decision-2' : config.decisionModel
    );
    setDecisionThreshold(
      typeof config.decisionThreshold === 'number' ? config.decisionThreshold : 0.35
    );
    setSttProvider(config.sttProvider || 'gemini');
    setSttModel(
      config.sttModel || (config.sttProvider === 'groq' ? 'whisper-large-v3-turbo' : '')
    );

    setMoodleUsername(config.moodleUsername || '');
    setMoodleUseMock(Boolean(config.moodleUseMock));
  }, [config]);

  const clearFeedback = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    clearFeedback();
    try {
      const latest = await saveUserPreferences({
        displayName: displayName.trim(),
        compactMode,
        autoConnectServer,
      });
      onConfigUpdated(latest);
      setSuccessMsg('Preferencias guardadas en MongoDB.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron guardar las preferencias.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAi(true);
    clearFeedback();
    try {
      const latest = await saveUserAiConfig({
        aiProvider,
        geminiModel,
        openAiBaseUrl: openAiBaseUrl.trim(),
        openAiModel: openAiModel.trim(),
        aiSameModelRetries,
        aiFallbackEnabled,
        aiFallbackModel: aiFallbackModel.trim(),
        aiFallbackRetries,
        decisionEnabled,
        decisionModel,
        decisionThreshold,
        sttProvider,
        sttModel:
          sttModel.trim() ||
          (sttProvider === 'groq' ? 'whisper-large-v3-turbo' : ''),
        ...(geminiKey.trim() ? { geminiApiKey: geminiKey.trim() } : {}),
        ...(openAiKey.trim() ? { openAiApiKey: openAiKey.trim() } : {}),
        ...(groqKey.trim() ? { groqApiKey: groqKey.trim() } : {}),
      });
      setGeminiKey('');
      setOpenAiKey('');
      setGroqKey('');
      onConfigUpdated(latest);
      setSuccessMsg('Proveedores y claves cifrados con AES-256-GCM en MongoDB.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo guardar la configuración de IA.'
      );
    } finally {
      setSavingAi(false);
    }
  };

  const handleClearKey = async (keyKind: 'gemini' | 'openAi' | 'groq') => {
    setSavingAi(true);
    clearFeedback();
    try {
      const latest = await saveUserAiConfig({
        clearGeminiKey: keyKind === 'gemini',
        clearOpenAiKey: keyKind === 'openAi',
        clearGroqKey: keyKind === 'groq',
      });
      onConfigUpdated(latest);
      setSuccessMsg('Clave eliminada de tu configuración cifrada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar la clave.');
    } finally {
      setSavingAi(false);
    }
  };

  const handleConnectMoodle = async (e: React.FormEvent) => {
    e.preventDefault();
    setMoodleConnecting(true);
    clearFeedback();
    try {
      const res = await connectMoodleAccount({
        username: moodleUsername.trim(),
        password: moodlePassword,
        useMock: moodleUseMock,
        autoSync: true,
      });
      setMoodlePassword('');
      onConfigUpdated(res.config);
      onMoodleUpdated(res.moodle);
      setSuccessMsg(
        'UNETI Moodle conectado. Los datos obtenidos ya están disponibles para regenerar tu reporte.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo autenticar en UNETI Moodle.'
      );
    } finally {
      setMoodleConnecting(false);
    }
  };

  const handleManualSyncMoodle = async () => {
    setMoodleSyncing(true);
    clearFeedback();
    try {
      const res = await syncMoodleNow({
        useMock: moodleUseMock,
        injectMockChanges: false,
      });
      onMoodleUpdated(res.moodle);
      setSuccessMsg(
        'Sincronización con UNETI Moodle completada. Regenera el reporte cuando desees reflejar los datos.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error al sincronizar con UNETI Moodle.'
      );
    } finally {
      setMoodleSyncing(false);
    }
  };

  const handleDisconnectMoodle = async () => {
    setMoodleDisconnecting(true);
    clearFeedback();
    try {
      const res = await disconnectMoodleAccount(true);
      onConfigUpdated(res.config);
      onMoodleUpdated(res.moodle);
      setSuccessMsg('Cuenta de UNETI Moodle desvinculada.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo desvincular Moodle.'
      );
    } finally {
      setMoodleDisconnecting(false);
    }
  };

  const handleWipeCloud = async () => {
    setWiping(true);
    clearFeedback();
    try {
      await deleteAllAccountData();
      await onAccountDataWiped();
      setConfirmWipeCloud(false);
      setSuccessMsg('Todos tus datos en MongoDB y caché local fueron eliminados.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron eliminar tus datos.');
    } finally {
      setWiping(false);
    }
  };

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void onSelectBackupFile(file);
    }
  };

  const handleLinkGoogleAccount = async () => {
    setLinkingMethod('google');
    clearFeedback();
    try {
      const next = await linkCurrentUserWithGoogle();
      setLinkedProviders(next.providers);
      setIsEmailVerified(next.emailVerified);
      onAuthMethodsChanged?.(next);
      setSuccessMsg(
        'Cuenta de Google vinculada. Ahora puedes entrar con Google o con tu correo y contraseña.'
      );
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setLinkingMethod(null);
    }
  };

  const handleLinkPasswordAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (linkNewPassword.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (linkNewPassword !== linkConfirmPassword) {
      setErrorMsg('Las contraseñas no coinciden.');
      return;
    }
    setLinkingMethod('password');
    try {
      const next = await linkCurrentUserWithPassword(linkNewPassword);
      setLinkedProviders(next.providers);
      setIsEmailVerified(next.emailVerified);
      onAuthMethodsChanged?.(next);
      setLinkNewPassword('');
      setLinkConfirmPassword('');
      setShowAddPasswordForm(false);
      setSuccessMsg(
        'Contraseña vinculada a tu cuenta. Ya puedes iniciar sesión tanto con Google como con correo y contraseña.'
      );
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setLinkingMethod(null);
    }
  };

  const handleResendVerification = async () => {
    setLinkingMethod('verify');
    clearFeedback();
    try {
      await sendVerificationToCurrentUser();
      setSuccessMsg(
        'Te enviamos un enlace de verificación a tu correo. Ábrelo y luego pulsa "Actualizar estado".'
      );
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setLinkingMethod(null);
    }
  };

  const handleRefreshVerificationState = async () => {
    setLinkingMethod('refresh');
    clearFeedback();
    try {
      const next = await reloadCurrentUserState();
      if (next) {
        setLinkedProviders(next.providers);
        setIsEmailVerified(next.emailVerified);
        onAuthMethodsChanged?.(next);
        setSuccessMsg(
          next.emailVerified
            ? 'Tu correo ya figura como verificado.'
            : 'El correo todavía aparece sin verificar. Revisa tu bandeja o spam.'
        );
      }
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setLinkingMethod(null);
    }
  };

  const hasGoogleLinked = linkedProviders.includes('google.com');
  const hasPasswordLinked = linkedProviders.includes('password');

  const needsUserAiKey =
    (aiProvider === 'gemini' && !config?.hasGeminiKey && !hostGeminiFallbackEnabled) ||
    (aiProvider === 'openai-compatible' && !config?.hasOpenAiKey);

  const serverOnline = Boolean(healthStatus?.ok);

  return (
    <div className="space-y-6">
      {/* 3-Tab Settings Navigation */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2E8F0] px-5 pt-4 dark:border-slate-800">
          <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-slate-100">
            Configuración de la Plataforma
          </h2>
          <p className="mt-0.5 text-xs text-[#475569] dark:text-slate-400">
            Administra claves cifradas de IA, conexión manual con UNETI Moodle, importación de datos y preferencias offline.
          </p>

          <div className="mt-4 flex flex-wrap gap-4">
            {[
              { id: 'conexiones' as SettingsTab, label: 'Conexiones y Datos', Icon: Cpu },
              { id: 'cuenta' as SettingsTab, label: 'Cuenta y Sesión', Icon: Shield },
              {
                id: 'preferencias' as SettingsTab,
                label: 'Preferencias y Detalles Técnicos',
                Icon: Sliders,
              },
            ].map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    clearFeedback();
                  }}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-3 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#2563EB] text-[#1D4ED8] dark:border-blue-400 dark:text-blue-400'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-5 p-5 text-xs">
          {!dbConnected && (
            <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E] dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-300">
              MongoDB no está conectado todavía (<code className="font-mono">MONGODB_URI</code> pendiente). La configuración remota, claves cifradas y sincronización de Moodle requieren conexión activa.
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-[#991B1B] dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-[#166534] dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* TAB 1: CONEXIONES Y DATOS */}
          {activeTab === 'conexiones' && (
            <div className="space-y-6">
              {/* SECTION 1: AI, STT & UNETI */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* AI & STT Form */}
                <form
                  onSubmit={handleSaveAiConfig}
                  className="space-y-4 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60 xl:col-span-7"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      <Sparkles className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                      <span>Proveedores de IA y Transcripción (STT)</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Google AI Studio viene preseleccionado. Tus claves se cifran con AES-256-GCM en el servidor.
                    </p>
                  </div>

                  {needsUserAiKey && (
                    <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E] dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-300">
                      El servidor no comparte clave global de IA. Pega tu propia clave gratuita de Google AI Studio o configura un proveedor OpenAI-compatible.
                    </div>
                  )}

                  {hostGeminiFallbackEnabled && !config?.hasGeminiKey && aiProvider === 'gemini' && (
                    <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-[#1E40AF] dark:border-blue-500/30 dark:bg-blue-950/30 dark:text-blue-300">
                      Respaldo del anfitrión habilitado: si no guardas una clave propia, se usará temporalmente la clave del servidor.
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAiProvider('gemini');
                        if (!GEMINI_MODEL_OPTIONS.some((m) => m.value === aiFallbackModel)) {
                          setAiFallbackModel(
                            geminiModel === 'gemini-3.5-flash-lite'
                              ? 'gemini-4-hydrogen'
                              : 'gemini-3.5-flash-lite'
                          );
                        }
                      }}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        aiProvider === 'gemini'
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="font-semibold">Google AI Studio (Gemini)</div>
                      <div className="mt-0.5 text-[11px] opacity-85">
                        Predeterminado · PDFs y audios nativos
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAiProvider('openai-compatible')}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        aiProvider === 'openai-compatible'
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="font-semibold">OpenAI-compatible</div>
                      <div className="mt-0.5 text-[11px] opacity-85">
                        OpenRouter, Groq, DeepSeek o endpoint propio
                      </div>
                    </button>
                  </div>

                  {aiProvider === 'gemini' ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-medium text-[#334155] dark:text-slate-300">
                          Modelo Gemini
                        </label>
                        <select
                          value={geminiModel}
                          onChange={(e) => setGeminiModel(e.target.value)}
                          disabled={!dbConnected || savingAi}
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {GEMINI_MODEL_OPTIONS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1 font-medium text-[#334155] dark:text-slate-300">
                            <KeyRound className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                            <span>API Key Google AI Studio</span>
                          </label>
                          {config?.hasGeminiKey && (
                            <button
                              type="button"
                              disabled={savingAi}
                              onClick={() => void handleClearKey('gemini')}
                              className="text-[11px] font-medium text-[#DC2626] hover:underline dark:text-red-400"
                            >
                              Quitar ({config.maskedKeys.gemini})
                            </button>
                          )}
                        </div>
                        <input
                          type="password"
                          value={geminiKey}
                          onChange={(e) => setGeminiKey(e.target.value)}
                          disabled={!dbConnected || savingAi}
                          placeholder={
                            config?.hasGeminiKey
                              ? 'Escribe nueva clave para reemplazar'
                              : 'AIzaSy...'
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[11px] text-[#475569] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400">
                        Al subir PDFs con modelos OpenAI-compatible, el texto del PDF se extrae automáticamente en el navegador antes de enviarse al servidor.
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            URL Base (https://)
                          </label>
                          <input
                            type="url"
                            value={openAiBaseUrl}
                            onChange={(e) => setOpenAiBaseUrl(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            placeholder="https://api.openai.com/v1"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Nombre del Modelo
                          </label>
                          <input
                            type="text"
                            value={openAiModel}
                            onChange={(e) => setOpenAiModel(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            placeholder="gpt-4o-mini, llama-3.3-70b-versatile"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="font-medium text-[#334155] dark:text-slate-300">
                            API Key del Endpoint
                          </label>
                          {config?.hasOpenAiKey && (
                            <button
                              type="button"
                              disabled={savingAi}
                              onClick={() => void handleClearKey('openAi')}
                              className="text-[11px] font-medium text-[#DC2626] hover:underline dark:text-red-400"
                            >
                              Quitar ({config.maskedKeys.openAi})
                            </button>
                          )}
                        </div>
                        <input
                          type="password"
                          value={openAiKey}
                          onChange={(e) => setOpenAiKey(e.target.value)}
                          disabled={!dbConnected || savingAi}
                          placeholder={
                            config?.hasOpenAiKey
                              ? 'Escribe nueva clave para reemplazar'
                              : 'sk-...'
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                        />
                      </div>
                    </div>
                  )}

                  {/* Retries & Optional Fallback Section */}
                  <div className="space-y-3 border-t border-[#E2E8F0] pt-3 dark:border-slate-800">
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      <RefreshCw className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                      <span>Reintentos y modelo de respaldo (opcional)</span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-medium text-[#334155] dark:text-slate-300">
                          Reintentos con el mismo modelo
                        </label>
                        <select
                          value={aiSameModelRetries}
                          onChange={(e) => setAiSameModelRetries(Number(e.target.value))}
                          disabled={!dbConnected || savingAi}
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          <option value={0}>0 reintentos (solo 1 intento)</option>
                          <option value={1}>1 reintento (2 intentos en total)</option>
                          <option value={2}>2 reintentos (3 intentos · Predeterminado)</option>
                          <option value={3}>3 reintentos (4 intentos en total)</option>
                          <option value={4}>4 reintentos (5 intentos en total)</option>
                          <option value={5}>5 reintentos (6 intentos en total)</option>
                        </select>
                        <p className="mt-1 text-[11px] text-[#64748B] dark:text-slate-400">
                          Ante errores 503/429 o cortes, reintenta usando únicamente tu modelo principal seleccionado.
                        </p>
                      </div>

                      <div className="flex flex-col justify-center">
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-slate-700 dark:bg-slate-950">
                          <input
                            type="checkbox"
                            checked={aiFallbackEnabled}
                            onChange={(e) => setAiFallbackEnabled(e.target.checked)}
                            disabled={!dbConnected || savingAi}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                          />
                          <div>
                            <div className="font-medium text-[#0F172A] dark:text-slate-100">
                              Usar modelo de respaldo si fallan los reintentos
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                              Desactivado por defecto. Actívalo solo si deseas cambiar a otro modelo cuando el principal siga saturado.
                            </div>
                          </div>
                        </label>
                      </div>
                    </div>

                    {aiFallbackEnabled && (
                      <div className="grid grid-cols-1 gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-950">
                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Modelo de respaldo
                          </label>
                          {aiProvider === 'gemini' ? (
                            <select
                              value={aiFallbackModel}
                              onChange={(e) => setAiFallbackModel(e.target.value)}
                              disabled={!dbConnected || savingAi}
                              className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {GEMINI_MODEL_OPTIONS.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {m.value === geminiModel
                                    ? `${m.value} (igual al principal)`
                                    : m.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={aiFallbackModel}
                              onChange={(e) => setAiFallbackModel(e.target.value)}
                              disabled={!dbConnected || savingAi}
                              placeholder="Modelo secundario del mismo endpoint"
                              className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                            />
                          )}
                          {aiProvider === 'gemini' && aiFallbackModel === geminiModel && (
                            <p className="mt-1 text-[11px] text-[#D97706] dark:text-amber-400">
                              El respaldo coincide con el modelo principal; elige otro distinto para que cambie de modelo al fallar.
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Reintentos con el modelo de respaldo
                          </label>
                          <select
                            value={aiFallbackRetries}
                            onChange={(e) => setAiFallbackRetries(Number(e.target.value))}
                            disabled={!dbConnected || savingAi}
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value={0}>0 reintentos (1 intento con respaldo)</option>
                            <option value={1}>1 reintento (2 intentos · Predeterminado)</option>
                            <option value={2}>2 reintentos (3 intentos con respaldo)</option>
                            <option value={3}>3 reintentos (4 intentos con respaldo)</option>
                            <option value={4}>4 reintentos (5 intentos con respaldo)</option>
                            <option value={5}>5 reintentos (6 intentos con respaldo)</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Gemini Decision 2 Relevance Pre-Filter */}
                  <div className="space-y-3 border-t border-[#E2E8F0] pt-3 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                        <Sparkles className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                        <span>Filtro Híbrido de Relevancia (Gemini Decision 2)</span>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#334155] dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={decisionEnabled}
                          onChange={(e) => setDecisionEnabled(e.target.checked)}
                          disabled={!dbConnected || savingAi}
                          className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                        />
                        <span>{decisionEnabled ? 'Activado' : 'Desactivado'}</span>
                      </label>
                    </div>

                    <p className="text-[11px] leading-relaxed text-[#64748B] dark:text-slate-400">
                      Evalúa chats, PDFs/imágenes y consultas del corpus con cero tokens de salida antes de llamar al modelo principal. Admins, fechas, fijados y cadenas de respuesta siempre se conservan. Si se desactiva, no hay clave Gemini o ocurre un bloqueo, usa automáticamente el filtro clásico.
                    </p>

                    {aiProvider !== 'gemini' && (
                      <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/40 dark:text-[#FDE68A]">
                        El proveedor activo es OpenAI-compatible; Decision requiere Gemini, por lo que se usará el motor clásico de respaldo.
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-medium text-[#334155] dark:text-slate-300">
                          Modelo Decision
                        </label>
                        <select
                          value={decisionModel}
                          onChange={(e) => setDecisionModel(e.target.value as DecisionModelId)}
                          disabled={!dbConnected || savingAi || !decisionEnabled}
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          <option value="gemini-decision-2">gemini-decision-2 (Predeterminado)</option>
                          <option value="gemini-decision-1">gemini-decision-1 (Alternativo)</option>
                          <option value="">Ninguno (Usar filtro clásico)</option>
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="font-medium text-[#334155] dark:text-slate-300">
                            Umbral de relevancia
                          </label>
                          <span className="font-mono text-xs font-semibold text-[#2563EB] tabular-nums dark:text-blue-400">
                            {decisionThreshold.toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={0.9}
                          step={0.05}
                          value={decisionThreshold}
                          onChange={(e) => setDecisionThreshold(Number(e.target.value))}
                          disabled={!dbConnected || savingAi || !decisionEnabled || !decisionModel}
                          className="mt-2.5 w-full accent-[#2563EB] disabled:opacity-50"
                        />
                        <div className="mt-1 flex items-center justify-between text-[10px] text-[#64748B] dark:text-slate-400">
                          <span>0.10 · Máx. cobertura</span>
                          <span>0.35 · Conservador</span>
                          <span>0.90 · Muy estricto</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* STT Section */}
                  <div className="space-y-3 border-t border-[#E2E8F0] pt-3 dark:border-slate-800">
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      <Mic className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                      <span>Transcripción de Audio (STT)</span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-medium text-[#334155] dark:text-slate-300">
                          Proveedor STT
                        </label>
                        <select
                          value={sttProvider}
                          onChange={(e) => {
                            const next = e.target.value as SttProviderKind;
                            setSttProvider(next);
                            if (next === 'groq' && !sttModel) {
                              setSttModel('whisper-large-v3-turbo');
                            }
                          }}
                          disabled={!dbConnected || savingAi}
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          <option value="gemini">Google Gemini Multimodal</option>
                          <option value="groq">Groq Whisper (whisper-large-v3-turbo)</option>
                          <option value="openai-compatible">OpenAI-compatible Audio</option>
                        </select>
                      </div>

                      {sttProvider === 'groq' && (
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <label className="font-medium text-[#334155] dark:text-slate-300">
                              Groq API Key
                            </label>
                            {config?.hasGroqKey && (
                              <button
                                type="button"
                                disabled={savingAi}
                                onClick={() => void handleClearKey('groq')}
                                className="text-[11px] font-medium text-[#DC2626] hover:underline dark:text-red-400"
                              >
                                Quitar ({config.maskedKeys.groq})
                              </button>
                            )}
                          </div>
                          <input
                            type="password"
                            value={groqKey}
                            onChange={(e) => setGroqKey(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            placeholder={
                              config?.hasGroqKey
                                ? 'Reemplazar clave Groq guardada'
                                : 'gsk_...'
                            }
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                          />
                        </div>
                      )}

                      {sttProvider === 'openai-compatible' && (
                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Modelo de Audio
                          </label>
                          <input
                            type="text"
                            value={sttModel || 'whisper-1'}
                            onChange={(e) => setSttModel(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={!dbConnected || savingAi}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      {savingAi && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Guardar claves y proveedor</span>
                    </button>
                  </div>
                </form>

                {/* UNETI Moodle Connection (Report-Only, No Change Alerts/Logs) */}
                <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60 xl:col-span-5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                        <GraduationCap className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                        <span>Campus UNETI (Moodle)</span>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-slate-400">
                        Sync manual
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Los datos capturados de UNETI se utilizan únicamente al construir tu reporte y responder consultas en el corpus.
                    </p>
                  </div>

                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#334155] dark:text-slate-300">
                      <Link2 className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                      <span>Endpoint fijo:</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#1E40AF] dark:text-blue-300">
                      {LOCKED_UNETI_URL}
                    </div>
                  </div>

                  {moodle?.connected && (
                    <div className="space-y-2.5 rounded-md border border-[#BBF7D0] bg-[#F0FDF4]/60 p-3 dark:border-emerald-500/30 dark:bg-emerald-950/30">
                      <div className="font-semibold text-[#166534] dark:text-emerald-300">
                        Conectado como {moodle.username || config?.moodleUsername || 'Estudiante'}
                        {moodle.useMock ? ' (Modo Simulador)' : ''}
                      </div>
                      <div className="font-mono text-[11px] text-[#15803D] tabular-nums dark:text-emerald-400">
                        Última sincronización:{' '}
                        {moodle.lastSyncedAt
                          ? moodle.lastSyncedAt.slice(0, 16).replace('T', ' ')
                          : 'Pendiente'}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={!dbConnected || moodleSyncing}
                          onClick={() => void handleManualSyncMoodle()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                        >
                          {moodleSyncing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Sincronizar UNETI ahora</span>
                        </button>

                        <button
                          type="button"
                          disabled={!dbConnected || moodleDisconnecting}
                          onClick={() => void handleDisconnectMoodle()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#FECACA] bg-white px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50 dark:border-red-500/30 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          <span>Desvincular</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleConnectMoodle} className="space-y-3">
                    <label className="flex items-center gap-2 text-[#334155] dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={moodleUseMock}
                        onChange={(e) => setMoodleUseMock(e.target.checked)}
                        disabled={!dbConnected || moodleConnecting}
                        className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] dark:border-slate-600 dark:bg-slate-950"
                      />
                      <span>Modo Simulador (Mock) sin credenciales reales</span>
                    </label>

                    <div>
                      <label className="block font-medium text-[#334155] dark:text-slate-300">
                        Usuario / Cédula UNETI
                      </label>
                      <input
                        type="text"
                        value={moodleUsername}
                        onChange={(e) => setMoodleUsername(e.target.value)}
                        disabled={!dbConnected || moodleConnecting}
                        placeholder={moodleUseMock ? 'estudiante.uneti' : 'Usuario del campus'}
                        className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-[#334155] dark:text-slate-300">
                        Contraseña del Campus
                      </label>
                      <input
                        type="password"
                        value={moodlePassword}
                        onChange={(e) => setMoodlePassword(e.target.value)}
                        disabled={!dbConnected || moodleConnecting || moodleUseMock}
                        placeholder={
                          moodleUseMock
                            ? 'No requerida en modo simulador'
                            : 'Solo se usa una vez para obtener el token'
                        }
                        className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={!dbConnected || moodleConnecting}
                      className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      {moodleConnecting && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />}
                      <span>
                        {moodle?.connected ? 'Reconectar y sincronizar' : 'Conectar y sincronizar UNETI'}
                      </span>
                    </button>
                  </form>
                </div>
              </div>

              {/* SECTION 2: MANUAL UPLOADS, BACKUPS & COLLAPSIBLE LEGACY V1.0 */}
              <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                <div>
                  <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                    Carga Manual de Datos, Respaldos y Migración
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                    Agrega chats JSON de Telegram, audios o PDFs manualmente, o gestiona respaldos completos de tu base.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('analyzer')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:bg-slate-800"
                  >
                    <FileJson className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                    <span>Importar Chat JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateTab('pdfs')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:bg-slate-800"
                  >
                    <Files className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                    <span>Subir Documento PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateTab('audio')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:bg-slate-800"
                  >
                    <Mic className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                    <span>Subir Audio / Nota de Voz</span>
                  </button>
                </div>

                {/* Granular Bulk Delete Panel */}
              {onBulkDeleteScope && (
                <div className="space-y-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                  <div>
                    <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                      Limpieza rápida y borrado masivo
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Borra categorías completas de la nube y de tu caché local en un paso. Tu cuenta, claves de IA, apodos y Moodle se conservan.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(
                      [
                        {
                          scope: 'chats' as BulkDeleteScope,
                          label: 'Eliminar todos los chats',
                          desc: `${counts.chats} chats de Telegram cargados`,
                          disabled: counts.chats === 0,
                          danger: false,
                        },
                        {
                          scope: 'pdfs' as BulkDeleteScope,
                          label: 'Eliminar todos los PDFs',
                          desc: `${counts.pdfs} documentos e imágenes`,
                          disabled: counts.pdfs === 0,
                          danger: false,
                        },
                        {
                          scope: 'audios' as BulkDeleteScope,
                          label: 'Eliminar todos los audios',
                          desc: `${counts.audios} notas de voz y transcripciones`,
                          disabled: counts.audios === 0,
                          danger: false,
                        },
                        {
                          scope: 'threads' as BulkDeleteScope,
                          label: 'Eliminar hilos de consulta',
                          desc: `${counts.threads} conversaciones guardadas`,
                          disabled: counts.threads === 0,
                          danger: false,
                        },
                        {
                          scope: 'report' as BulkDeleteScope,
                          label: 'Reiniciar reporte generado',
                          desc: `${counts.courses} materias y checklist (conserva fuentes)`,
                          disabled: counts.courses === 0,
                          danger: false,
                        },
                        {
                          scope: 'corpus' as BulkDeleteScope,
                          label: 'Eliminar todo el corpus',
                          desc: 'Vacía chats, PDFs, audios, hilos y reporte',
                          disabled:
                            counts.chats === 0 &&
                            counts.pdfs === 0 &&
                            counts.audios === 0 &&
                            counts.threads === 0 &&
                            counts.courses === 0,
                          danger: true,
                        },
                      ]
                    ).map((item) => {
                      const isConfirming = confirmBulkScope === item.scope;
                      const isBusy = bulkDeletingScope === item.scope;
                      return (
                        <div
                          key={item.scope}
                          className={`flex flex-col justify-between gap-2.5 rounded-md border p-3 ${
                            item.danger
                              ? 'border-[#FECACA] bg-[#FEF2F2]/60 dark:border-red-500/30 dark:bg-red-950/20'
                              : 'border-[#E2E8F0] bg-white dark:border-slate-700 dark:bg-slate-950'
                          }`}
                        >
                          <div>
                            <div
                              className={`text-xs font-semibold ${
                                item.danger
                                  ? 'text-[#B91C1C] dark:text-red-300'
                                  : 'text-[#0F172A] dark:text-slate-100'
                              }`}
                            >
                              {item.label}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums dark:text-slate-400">
                              {item.desc}
                            </div>
                          </div>

                          {!isConfirming ? (
                            <button
                              type="button"
                              disabled={item.disabled || bulkDeletingScope !== null}
                              onClick={() => setConfirmBulkScope(item.scope)}
                              className={`inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                                item.danger
                                  ? 'border-[#FCA5A5] bg-white text-[#DC2626] hover:bg-[#FEF2F2] dark:border-red-500/40 dark:bg-slate-950 dark:text-red-400 dark:hover:bg-red-950/40'
                                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#FCA5A5] hover:text-[#DC2626] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-red-500/40 dark:hover:text-red-400'
                              }`}
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Eliminar</span>
                            </button>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={bulkDeletingScope !== null}
                                onClick={async () => {
                                  clearFeedback();
                                  setBulkDeletingScope(item.scope);
                                  try {
                                    await onBulkDeleteScope(item.scope);
                                    setSuccessMsg(`Limpieza completada: ${item.label.toLowerCase()}.`);
                                    setConfirmBulkScope(null);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error
                                        ? err.message
                                        : 'No se pudo completar la limpieza.'
                                    );
                                  } finally {
                                    setBulkDeletingScope(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#DC2626] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#B91C1C] disabled:opacity-60"
                              >
                                {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                                <span>Confirmar</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmBulkScope(null)}
                                className="rounded-md border border-[#CBD5E1] px-2.5 py-1 text-[11px] text-[#475569] dark:border-slate-700 dark:text-slate-300"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={exportingBackup}
                      onClick={() => void onExportBackup()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      {exportingBackup ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>{exportingBackup ? 'Exportando ZIP...' : 'Exportar Respaldo V2 (.zip)'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => backupInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                      <span>Importar Respaldo V2 (.zip / .json)</span>
                    </button>
                    <input
                      ref={backupInputRef}
                      type="file"
                      accept=".zip,.json,application/zip,application/json"
                      onChange={handleFileChosen}
                      className="hidden"
                    />
                  </div>

                  {!confirmResetLocal ? (
                    <button
                      type="button"
                      onClick={() => setConfirmResetLocal(true)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#64748B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-red-500/40 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Vaciar caché local</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmResetLocal(false);
                          void onResetLocalWorkspace();
                        }}
                        className="rounded-md bg-[#DC2626] px-3 py-1.5 font-medium text-white hover:bg-[#B91C1C]"
                      >
                        Confirmar reinicio local
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetLocal(false)}
                        className="rounded-md border border-[#E2E8F0] px-2.5 py-1.5 text-[#475569] dark:border-slate-700 dark:text-slate-300"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>

                {/* Hidden / Collapsible Legacy v1.0 Import */}
                <div className="border-t border-[#E2E8F0] pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setLegacyExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    {legacyExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>¿Vienes de la versión v1.0? Importar respaldo legacy</span>
                  </button>

                  {legacyExpanded && (
                    <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-slate-700 dark:bg-slate-950">
                      <p className="leading-relaxed text-[#475569] dark:text-slate-300">
                        Selecciona tu archivo <code className="font-mono">.json</code> o{' '}
                        <code className="font-mono">.zip</code> exportado desde la versión v1.0. Podrás elegir si deseas <strong>Combinar</strong> con tus registros actuales o <strong>Reemplazar</strong> todo el espacio de MongoDB (subiendo automáticamente los PDFs y audios a GridFS).
                      </p>
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => legacyInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <Upload className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                          <span>Seleccionar respaldo v1.0 (.zip / .json)</span>
                        </button>
                        <input
                          ref={legacyInputRef}
                          type="file"
                          accept=".zip,.json,application/zip,application/json"
                          onChange={handleFileChosen}
                          className="hidden"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CUENTA Y SESIÓN */}
          {activeTab === 'cuenta' && (
            <div className="max-w-2xl space-y-5">
              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-700 dark:bg-slate-950">
                <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                  {userEmail || 'Usuario autenticado'}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-slate-400">
                  UID: {userUid}
                </div>
                {moodle?.connected && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2 text-[11px] text-[#334155] dark:border-slate-800 dark:text-slate-300">
                    <span>
                      UNETI Moodle vinculado: <strong>{moodle.username}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={!dbConnected || moodleDisconnecting}
                      onClick={() => void handleDisconnectMoodle()}
                      className="font-medium text-[#DC2626] hover:underline dark:text-red-400"
                    >
                      Desvincular UNETI
                    </button>
                  </div>
                )}
              </div>

              {/* Linked Auth Providers */}
              <div className="space-y-3 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                <div>
                  <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                    Métodos de inicio de sesión vinculados
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                    Combina Google y Correo/Contraseña sobre el mismo UID para entrar a tu espacio con cualquiera de los dos.
                  </p>
                </div>

                <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-[#F8FAFC] dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-950">
                  {/* Google Provider Row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div>
                      <div className="font-medium text-[#0F172A] dark:text-slate-100">Google</div>
                      <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                        {hasGoogleLinked
                          ? 'Vinculado a esta cuenta'
                          : 'No vinculado todavía'}
                      </div>
                    </div>
                    {hasGoogleLinked ? (
                      <span className="font-mono text-[11px] font-semibold text-[#166534] dark:text-emerald-400">
                        Activo
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={linkingMethod !== null}
                        onClick={() => void handleLinkGoogleAccount()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        {linkingMethod === 'google' && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />
                        )}
                        <span>Vincular cuenta de Google</span>
                      </button>
                    )}
                  </div>

                  {/* Email/Password Provider Row */}
                  <div className="space-y-3 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-[#0F172A] dark:text-slate-100">
                          Correo y contraseña
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {hasPasswordLinked
                            ? isEmailVerified
                              ? 'Vinculado · Correo verificado'
                              : 'Vinculado · Verificación de correo pendiente'
                            : 'No tienes contraseña registrada para este correo'}
                        </div>
                      </div>
                      {hasPasswordLinked ? (
                        <span className="font-mono text-[11px] font-semibold text-[#166534] dark:text-emerald-400">
                          Activo
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={linkingMethod !== null || !userEmail}
                          onClick={() => {
                            setShowAddPasswordForm((prev) => !prev);
                            clearFeedback();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                          <span>
                            {showAddPasswordForm ? 'Ocultar formulario' : 'Agregar contraseña'}
                          </span>
                        </button>
                      )}
                    </div>

                    {hasPasswordLinked && !isEmailVerified && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-[11px] text-[#92400E] dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-300">
                        <span>
                          Verifica tu correo para evitar que Firebase desactive tu contraseña si inicias sesión con Google por primera vez.
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={linkingMethod !== null}
                            onClick={() => void handleResendVerification()}
                            className="rounded border border-[#F59E0B] bg-white px-2.5 py-1 font-medium text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50 dark:border-amber-500/50 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/50"
                          >
                            {linkingMethod === 'verify'
                              ? 'Enviando...'
                              : 'Reenviar verificación'}
                          </button>
                          <button
                            type="button"
                            disabled={linkingMethod !== null}
                            onClick={() => void handleRefreshVerificationState()}
                            className="font-medium text-[#92400E] underline hover:text-[#78350F] dark:text-amber-300 dark:hover:text-amber-200"
                          >
                            {linkingMethod === 'refresh' ? 'Revisando...' : 'Actualizar estado'}
                          </button>
                        </div>
                      </div>
                    )}

                    {!hasPasswordLinked && showAddPasswordForm && (
                      <form
                        onSubmit={handleLinkPasswordAccount}
                        className="grid grid-cols-1 gap-3 rounded border border-[#E2E8F0] bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:grid-cols-2"
                      >
                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Nueva contraseña
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={linkNewPassword}
                            onChange={(e) => setLinkNewPassword(e.target.value)}
                            disabled={linkingMethod !== null}
                            placeholder="Mínimo 6 caracteres"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-[#334155] dark:text-slate-300">
                            Confirmar contraseña
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={linkConfirmPassword}
                            onChange={(e) => setLinkConfirmPassword(e.target.value)}
                            disabled={linkingMethod !== null}
                            placeholder="Repite la contraseña"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2 sm:col-span-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowAddPasswordForm(false);
                              setLinkNewPassword('');
                              setLinkConfirmPassword('');
                            }}
                            className="rounded-md border border-[#E2E8F0] px-3 py-1.5 text-[#475569] hover:bg-[#F8FAFC] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={linkingMethod !== null}
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                          >
                            {linkingMethod === 'password' && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            <span>Guardar contraseña</span>
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              </div>

              <form onSubmit={handleSavePreferences} className="space-y-3">
                <div>
                  <label className="block font-medium text-[#334155] dark:text-slate-300">
                    Nombre visible en la plataforma
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={!dbConnected || savingPrefs}
                    placeholder="Tu nombre o alias académico"
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-900"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!dbConnected || savingPrefs}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {savingPrefs && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Guardar perfil</span>
                  </button>
                </div>
              </form>

              {/* Granular Bulk Delete Panel */}
              {onBulkDeleteScope && (
                <div className="space-y-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                  <div>
                    <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                      Limpieza rápida y borrado masivo
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Borra categorías completas de la nube y de tu caché local en un paso. Tu cuenta, claves de IA, apodos y Moodle se conservan.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(
                      [
                        {
                          scope: 'chats' as BulkDeleteScope,
                          label: 'Eliminar todos los chats',
                          desc: `${counts.chats} chats de Telegram cargados`,
                          disabled: counts.chats === 0,
                          danger: false,
                        },
                        {
                          scope: 'pdfs' as BulkDeleteScope,
                          label: 'Eliminar todos los PDFs',
                          desc: `${counts.pdfs} documentos e imágenes`,
                          disabled: counts.pdfs === 0,
                          danger: false,
                        },
                        {
                          scope: 'audios' as BulkDeleteScope,
                          label: 'Eliminar todos los audios',
                          desc: `${counts.audios} notas de voz y transcripciones`,
                          disabled: counts.audios === 0,
                          danger: false,
                        },
                        {
                          scope: 'threads' as BulkDeleteScope,
                          label: 'Eliminar hilos de consulta',
                          desc: `${counts.threads} conversaciones guardadas`,
                          disabled: counts.threads === 0,
                          danger: false,
                        },
                        {
                          scope: 'report' as BulkDeleteScope,
                          label: 'Reiniciar reporte generado',
                          desc: `${counts.courses} materias y checklist (conserva fuentes)`,
                          disabled: counts.courses === 0,
                          danger: false,
                        },
                        {
                          scope: 'corpus' as BulkDeleteScope,
                          label: 'Eliminar todo el corpus',
                          desc: 'Vacía chats, PDFs, audios, hilos y reporte',
                          disabled:
                            counts.chats === 0 &&
                            counts.pdfs === 0 &&
                            counts.audios === 0 &&
                            counts.threads === 0 &&
                            counts.courses === 0,
                          danger: true,
                        },
                      ]
                    ).map((item) => {
                      const isConfirming = confirmBulkScope === item.scope;
                      const isBusy = bulkDeletingScope === item.scope;
                      return (
                        <div
                          key={item.scope}
                          className={`flex flex-col justify-between gap-2.5 rounded-md border p-3 ${
                            item.danger
                              ? 'border-[#FECACA] bg-[#FEF2F2]/60 dark:border-red-500/30 dark:bg-red-950/20'
                              : 'border-[#E2E8F0] bg-white dark:border-slate-700 dark:bg-slate-950'
                          }`}
                        >
                          <div>
                            <div
                              className={`text-xs font-semibold ${
                                item.danger
                                  ? 'text-[#B91C1C] dark:text-red-300'
                                  : 'text-[#0F172A] dark:text-slate-100'
                              }`}
                            >
                              {item.label}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#64748B] tabular-nums dark:text-slate-400">
                              {item.desc}
                            </div>
                          </div>

                          {!isConfirming ? (
                            <button
                              type="button"
                              disabled={item.disabled || bulkDeletingScope !== null}
                              onClick={() => setConfirmBulkScope(item.scope)}
                              className={`inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                                item.danger
                                  ? 'border-[#FCA5A5] bg-white text-[#DC2626] hover:bg-[#FEF2F2] dark:border-red-500/40 dark:bg-slate-950 dark:text-red-400 dark:hover:bg-red-950/40'
                                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#FCA5A5] hover:text-[#DC2626] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-red-500/40 dark:hover:text-red-400'
                              }`}
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Eliminar</span>
                            </button>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={bulkDeletingScope !== null}
                                onClick={async () => {
                                  clearFeedback();
                                  setBulkDeletingScope(item.scope);
                                  try {
                                    await onBulkDeleteScope(item.scope);
                                    setSuccessMsg(`Limpieza completada: ${item.label.toLowerCase()}.`);
                                    setConfirmBulkScope(null);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error
                                        ? err.message
                                        : 'No se pudo completar la limpieza.'
                                    );
                                  } finally {
                                    setBulkDeletingScope(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#DC2626] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#B91C1C] disabled:opacity-60"
                              >
                                {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                                <span>Confirmar</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmBulkScope(null)}
                                className="rounded-md border border-[#CBD5E1] px-2.5 py-1 text-[11px] text-[#475569] dark:border-slate-700 dark:text-slate-300"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
                {!confirmWipeCloud ? (
                  <button
                    type="button"
                    disabled={!dbConnected}
                    onClick={() => setConfirmWipeCloud(true)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#FECACA] bg-white px-3.5 py-2 font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50 dark:border-red-500/30 dark:bg-slate-950 dark:text-red-400 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Eliminar todos mis datos en la nube</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={wiping}
                      onClick={() => void handleWipeCloud()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#DC2626] px-3.5 py-2 font-medium text-white hover:bg-[#B91C1C]"
                    >
                      {wiping && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Confirmar eliminación permanente</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmWipeCloud(false)}
                      className="rounded-md border border-[#E2E8F0] px-3 py-2 text-[#475569] dark:border-slate-700 dark:text-slate-300"
                    >
                      Cancelar
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2 font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: PREFERENCIAS Y DETALLES TÉCNICOS */}
          {activeTab === 'preferencias' && (
            <div className="max-w-3xl space-y-6">
              {onToggleTheme && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                  <div>
                    <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                      Apariencia de la interfaz
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Modo oscuro activado por defecto. Puedes cambiar a modo claro en cualquier momento.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    {theme === 'dark' ? (
                      <Sun className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-[#2563EB]" />
                    )}
                    <span>{theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}</span>
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSavePreferences}
                className="space-y-3 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                  Preferencias Generales
                </div>

                <label className="flex items-center gap-2 text-[#334155] dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={compactMode}
                    onChange={(e) => setCompactMode(e.target.checked)}
                    disabled={!dbConnected || savingPrefs}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] dark:border-slate-600 dark:bg-slate-950"
                  />
                  <span>Preferir vista compacta en tablas académicas</span>
                </label>

                <label className="flex items-center gap-2 text-[#334155] dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoConnectServer}
                    onChange={(e) => setAutoConnectServer(e.target.checked)}
                    disabled={!dbConnected || savingPrefs}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] dark:border-slate-600 dark:bg-slate-950"
                  />
                  <span>Verificar estado del servidor automáticamente al iniciar</span>
                </label>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={!dbConnected || savingPrefs}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {savingPrefs && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Guardar preferencias</span>
                  </button>
                </div>
              </form>

              <div className="space-y-3 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                  Aplicación Web Progresiva (PWA)
                </div>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  Instala UNETI Tracker V2.0.0 en tu escritorio o teléfono para abrir el último reporte guardado aun sin conexión a internet.
                </p>
                <PWAInstallButton />
              </div>

              <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      <Database className="h-4 w-4 text-[#2563EB] dark:text-blue-400" />
                      <span>Caché, Sincronización y Versión (v{APP_VERSION})</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                      Estado de conectividad, cola offline idempotente y versión de compilación.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onSyncOutboxNow && (
                      <button
                        type="button"
                        disabled={syncingOutbox || pendingOutboxCount === 0}
                        onClick={() => void onSyncOutboxNow()}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        {syncingOutbox ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />
                        ) : (
                          <Upload className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                        )}
                        <span>
                          Sincronizar ahora
                          {pendingOutboxCount > 0 ? ` (${pendingOutboxCount})` : ''}
                        </span>
                      </button>
                    )}

                    {appUpdate?.updateAvailable && onApplyUpdate ? (
                      <button
                        type="button"
                        disabled={appUpdate.applyingUpdate}
                        onClick={onApplyUpdate}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                      >
                        {appUpdate.applyingUpdate ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        <span>Actualizar ahora</span>
                      </button>
                    ) : (
                      onCheckForUpdate && (
                        <button
                          type="button"
                          disabled={Boolean(appUpdate?.checkingUpdate)}
                          onClick={() => void onCheckForUpdate()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                        >
                          {appUpdate?.checkingUpdate ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                          )}
                          <span>Verificar actualización</span>
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      disabled={checkingHealth}
                      onClick={() => void onPingServer()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      {checkingHealth ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-400" />
                      )}
                      <span>Reconectar servidor</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-[11px] tabular-nums sm:grid-cols-3">
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Estado</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {connectionMode === 'connected'
                        ? healthStatus?.latencyMs
                          ? `Conectado · ${healthStatus.latencyMs} ms`
                          : 'Conectado'
                        : connectionMode === 'waking'
                          ? 'Despertando...'
                          : connectionMode === 'offline'
                            ? 'Sin conexión'
                            : serverOnline
                              ? 'En caché (Sin DB)'
                              : 'En caché'}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Cambios pendientes</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {pendingOutboxCount} en cola
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Última sincronización</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {lastSyncedAt
                        ? new Date(lastSyncedAt).toLocaleString('es-VE', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Sin registrar'}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Build local / esquema</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {formatShortBuildId(APP_BUILD_ID)} · IDB v{CACHE_SCHEMA_VERSION}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Build servidor</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {healthStatus?.buildId
                        ? formatShortBuildId(healthStatus.buildId)
                        : 'Sin datos'}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Chats / Materias</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {counts.chats} / {counts.courses}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Audios</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {counts.audios}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Documentos PDF</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {counts.pdfs}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <div className="text-[#64748B] dark:text-slate-400">Hilos de Consulta</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-slate-100">
                      {counts.threads}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
