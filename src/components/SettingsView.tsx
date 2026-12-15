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
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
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
  type PublicUserConfigSummary,
  type ServerHealthStatus,
  type SttProviderKind,
} from '../lib/apiClient';
import type { MoodleSnapshotPayload } from '../types/academic';
import { PWAInstallButton } from './PWAInstallUI';

type SettingsTab = 'conexiones' | 'cuenta' | 'preferencias';

interface SettingsViewProps {
  userEmail: string;
  userUid: string;
  dbConnected: boolean;
  hostGeminiFallbackEnabled?: boolean;
  healthStatus: ServerHealthStatus | null;
  checkingHealth: boolean;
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
  onPingServer: () => Promise<void>;
  onConfigUpdated: (next: PublicUserConfigSummary) => void;
  onMoodleUpdated: (next: MoodleSnapshotPayload) => void;
  onExportBackup: () => Promise<void>;
  onSelectBackupFile: (file: File) => Promise<void>;
  onResetLocalWorkspace: () => Promise<void>;
  onAccountDataWiped: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onNavigateTab: (tab: 'analyzer' | 'audio' | 'pdfs') => void;
}

const LOCKED_UNETI_URL = 'https://www.uneti.edu.ve/campus';

const GEMINI_MODEL_OPTIONS = [
  { value: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Predeterminado)' },
  { value: 'gemini-4-neon', label: 'gemini-4-neon (Alta capacidad)' },
  { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Ligero)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  userEmail,
  userUid,
  dbConnected,
  hostGeminiFallbackEnabled = false,
  healthStatus,
  checkingHealth,
  config,
  moodle,
  counts,
  exportingBackup,
  onPingServer,
  onConfigUpdated,
  onMoodleUpdated,
  onExportBackup,
  onSelectBackupFile,
  onResetLocalWorkspace,
  onAccountDataWiped,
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
  const [geminiModel, setGeminiModel] = useState('gemini-4-hydrogen');
  const [geminiKey, setGeminiKey] = useState('');
  const [openAiBaseUrl, setOpenAiBaseUrl] = useState('');
  const [openAiModel, setOpenAiModel] = useState('');
  const [openAiKey, setOpenAiKey] = useState('');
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

  // Feedback banners
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const legacyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!config) return;
    setDisplayName(config.preferences.displayName || '');
    setCompactMode(Boolean(config.preferences.compactMode));
    setAutoConnectServer(config.preferences.autoConnectServer !== false);

    setAiProvider(config.aiProvider || 'gemini');
    setGeminiModel(config.geminiModel || 'gemini-4-hydrogen');
    setOpenAiBaseUrl(config.openAiBaseUrl || '');
    setOpenAiModel(config.openAiModel || '');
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

  const needsUserAiKey =
    (aiProvider === 'gemini' && !config?.hasGeminiKey && !hostGeminiFallbackEnabled) ||
    (aiProvider === 'openai-compatible' && !config?.hasOpenAiKey);

  const serverOnline = Boolean(healthStatus?.ok);

  return (
    <div className="space-y-6">
      {/* 3-Tab Settings Navigation */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="border-b border-[#E2E8F0] px-5 pt-4">
          <h2 className="font-display text-lg font-bold text-[#0F172A]">
            Configuración de la Plataforma
          </h2>
          <p className="mt-0.5 text-xs text-[#475569]">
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
                      ? 'border-[#2563EB] text-[#1D4ED8]'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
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
            <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E]">
              MongoDB no está conectado todavía (<code className="font-mono">MONGODB_URI</code> pendiente). La configuración remota, claves cifradas y sincronización de Moodle requieren conexión activa.
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-[#991B1B]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-[#166534]">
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
                  className="space-y-4 rounded-md border border-[#E2E8F0] p-4 xl:col-span-7"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                      <Sparkles className="h-4 w-4 text-[#2563EB]" />
                      <span>Proveedores de IA y Transcripción (STT)</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      Google AI Studio viene preseleccionado. Tus claves se cifran con AES-256-GCM en el servidor.
                    </p>
                  </div>

                  {needsUserAiKey && (
                    <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E]">
                      El servidor no comparte clave global de IA. Pega tu propia clave gratuita de Google AI Studio o configura un proveedor OpenAI-compatible.
                    </div>
                  )}

                  {hostGeminiFallbackEnabled && !config?.hasGeminiKey && aiProvider === 'gemini' && (
                    <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-[#1E40AF]">
                      Respaldo del anfitrión habilitado: si no guardas una clave propia, se usará temporalmente la clave del servidor.
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setAiProvider('gemini')}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        aiProvider === 'gemini'
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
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
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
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
                        <label className="block font-medium text-[#334155]">Modelo Gemini</label>
                        <select
                          value={geminiModel}
                          onChange={(e) => setGeminiModel(e.target.value)}
                          disabled={!dbConnected || savingAi}
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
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
                          <label className="flex items-center gap-1 font-medium text-[#334155]">
                            <KeyRound className="h-3.5 w-3.5 text-[#2563EB]" />
                            <span>API Key Google AI Studio</span>
                          </label>
                          {config?.hasGeminiKey && (
                            <button
                              type="button"
                              disabled={savingAi}
                              onClick={() => void handleClearKey('gemini')}
                              className="text-[11px] font-medium text-[#DC2626] hover:underline"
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
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[11px] text-[#475569]">
                        Al subir PDFs con modelos OpenAI-compatible, el texto del PDF se extrae automáticamente en el navegador antes de enviarse al servidor.
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block font-medium text-[#334155]">
                            URL Base (https://)
                          </label>
                          <input
                            type="url"
                            value={openAiBaseUrl}
                            onChange={(e) => setOpenAiBaseUrl(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            placeholder="https://api.openai.com/v1"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                          />
                        </div>

                        <div>
                          <label className="block font-medium text-[#334155]">
                            Nombre del Modelo
                          </label>
                          <input
                            type="text"
                            value={openAiModel}
                            onChange={(e) => setOpenAiModel(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            placeholder="gpt-4o-mini, llama-3.3-70b-versatile"
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="font-medium text-[#334155]">API Key del Endpoint</label>
                          {config?.hasOpenAiKey && (
                            <button
                              type="button"
                              disabled={savingAi}
                              onClick={() => void handleClearKey('openAi')}
                              className="text-[11px] font-medium text-[#DC2626] hover:underline"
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
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                        />
                      </div>
                    </div>
                  )}

                  {/* STT Section */}
                  <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                      <Mic className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>Transcripción de Audio (STT)</span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-medium text-[#334155]">Proveedor STT</label>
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
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                        >
                          <option value="gemini">Google Gemini Multimodal</option>
                          <option value="groq">Groq Whisper (whisper-large-v3-turbo)</option>
                          <option value="openai-compatible">OpenAI-compatible Audio</option>
                        </select>
                      </div>

                      {sttProvider === 'groq' && (
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <label className="font-medium text-[#334155]">Groq API Key</label>
                            {config?.hasGroqKey && (
                              <button
                                type="button"
                                disabled={savingAi}
                                onClick={() => void handleClearKey('groq')}
                                className="text-[11px] font-medium text-[#DC2626] hover:underline"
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
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                      )}

                      {sttProvider === 'openai-compatible' && (
                        <div>
                          <label className="block font-medium text-[#334155]">
                            Modelo de Audio
                          </label>
                          <input
                            type="text"
                            value={sttModel || 'whisper-1'}
                            onChange={(e) => setSttModel(e.target.value)}
                            disabled={!dbConnected || savingAi}
                            className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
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
                <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4 xl:col-span-5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                        <GraduationCap className="h-4 w-4 text-[#2563EB]" />
                        <span>Campus UNETI (Moodle)</span>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B]">Sync manual</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      Los datos capturados de UNETI se utilizan únicamente al construir tu reporte y responder consultas en el corpus.
                    </p>
                  </div>

                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#334155]">
                      <Link2 className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>Endpoint fijo:</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#1E40AF]">
                      {LOCKED_UNETI_URL}
                    </div>
                  </div>

                  {moodle?.connected && (
                    <div className="space-y-2.5 rounded-md border border-[#BBF7D0] bg-[#F0FDF4]/60 p-3">
                      <div className="font-semibold text-[#166534]">
                        Conectado como {moodle.username || config?.moodleUsername || 'Estudiante'}
                        {moodle.useMock ? ' (Modo Simulador)' : ''}
                      </div>
                      <div className="font-mono text-[11px] text-[#15803D] tabular-nums">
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
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#FECACA] bg-white px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          <span>Desvincular</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleConnectMoodle} className="space-y-3">
                    <label className="flex items-center gap-2 text-[#334155]">
                      <input
                        type="checkbox"
                        checked={moodleUseMock}
                        onChange={(e) => setMoodleUseMock(e.target.checked)}
                        disabled={!dbConnected || moodleConnecting}
                        className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB]"
                      />
                      <span>Modo Simulador (Mock) sin credenciales reales</span>
                    </label>

                    <div>
                      <label className="block font-medium text-[#334155]">
                        Usuario / Cédula UNETI
                      </label>
                      <input
                        type="text"
                        value={moodleUsername}
                        onChange={(e) => setMoodleUsername(e.target.value)}
                        disabled={!dbConnected || moodleConnecting}
                        placeholder={moodleUseMock ? 'estudiante.uneti' : 'Usuario del campus'}
                        className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-[#334155]">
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
                        className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={!dbConnected || moodleConnecting}
                      className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                    >
                      {moodleConnecting && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />}
                      <span>
                        {moodle?.connected ? 'Reconectar y sincronizar' : 'Conectar y sincronizar UNETI'}
                      </span>
                    </button>
                  </form>
                </div>
              </div>

              {/* SECTION 2: MANUAL UPLOADS, BACKUPS & COLLAPSIBLE LEGACY V1.0 */}
              <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4">
                <div>
                  <div className="font-semibold text-[#0F172A]">
                    Carga Manual de Datos, Respaldos y Migración
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#64748B]">
                    Agrega chats JSON de Telegram, audios o PDFs manualmente, o gestiona respaldos completos de tu base.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('analyzer')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white"
                  >
                    <FileJson className="h-4 w-4 text-[#2563EB]" />
                    <span>Importar Chat JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateTab('pdfs')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white"
                  >
                    <Files className="h-4 w-4 text-[#2563EB]" />
                    <span>Subir Documento PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateTab('audio')}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:bg-white"
                  >
                    <Mic className="h-4 w-4 text-[#2563EB]" />
                    <span>Subir Audio / Nota de Voz</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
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
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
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
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#64748B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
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
                        className="rounded-md border border-[#E2E8F0] px-2.5 py-1.5 text-[#475569]"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>

                {/* Hidden / Collapsible Legacy v1.0 Import */}
                <div className="border-t border-[#E2E8F0] pt-3">
                  <button
                    type="button"
                    onClick={() => setLegacyExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
                  >
                    {legacyExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>¿Vienes de la versión v1.0? Importar respaldo legacy</span>
                  </button>

                  {legacyExpanded && (
                    <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                      <p className="leading-relaxed text-[#475569]">
                        Selecciona tu archivo <code className="font-mono">.json</code> o{' '}
                        <code className="font-mono">.zip</code> exportado desde la versión v1.0. Podrás elegir si deseas <strong>Combinar</strong> con tus registros actuales o <strong>Reemplazar</strong> todo el espacio de MongoDB (subiendo automáticamente los PDFs y audios a GridFS).
                      </p>
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => legacyInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                        >
                          <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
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
              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="font-semibold text-[#0F172A]">
                  {userEmail || 'Usuario autenticado'}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">UID: {userUid}</div>
                {moodle?.connected && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2 text-[11px] text-[#334155]">
                    <span>
                      UNETI Moodle vinculado: <strong>{moodle.username}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={!dbConnected || moodleDisconnecting}
                      onClick={() => void handleDisconnectMoodle()}
                      className="font-medium text-[#DC2626] hover:underline"
                    >
                      Desvincular UNETI
                    </button>
                  </div>
                )}
              </div>

              <form onSubmit={handleSavePreferences} className="space-y-3">
                <div>
                  <label className="block font-medium text-[#334155]">
                    Nombre visible en la plataforma
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={!dbConnected || savingPrefs}
                    placeholder="Tu nombre o alias académico"
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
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

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                {!confirmWipeCloud ? (
                  <button
                    type="button"
                    disabled={!dbConnected}
                    onClick={() => setConfirmWipeCloud(true)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#FECACA] bg-white px-3.5 py-2 font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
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
                      className="rounded-md border border-[#E2E8F0] px-3 py-2 text-[#475569]"
                    >
                      Cancelar
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-4 py-2 font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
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
              <form
                onSubmit={handleSavePreferences}
                className="space-y-3 rounded-md border border-[#E2E8F0] p-4"
              >
                <div className="font-semibold text-[#0F172A]">Preferencias Generales</div>

                <label className="flex items-center gap-2 text-[#334155]">
                  <input
                    type="checkbox"
                    checked={compactMode}
                    onChange={(e) => setCompactMode(e.target.checked)}
                    disabled={!dbConnected || savingPrefs}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB]"
                  />
                  <span>Preferir vista compacta en tablas académicas</span>
                </label>

                <label className="flex items-center gap-2 text-[#334155]">
                  <input
                    type="checkbox"
                    checked={autoConnectServer}
                    onChange={(e) => setAutoConnectServer(e.target.checked)}
                    disabled={!dbConnected || savingPrefs}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB]"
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

              <div className="space-y-3 rounded-md border border-[#E2E8F0] p-4">
                <div className="font-semibold text-[#0F172A]">
                  Aplicación Web Progresiva (PWA)
                </div>
                <p className="text-[11px] text-[#64748B]">
                  Instala UNETI Tracker V2.0.0 en tu escritorio o teléfono para abrir el último reporte guardado aun sin conexión a internet.
                </p>
                <PWAInstallButton />
              </div>

              <div className="space-y-4 rounded-md border border-[#E2E8F0] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                      <Database className="h-4 w-4 text-[#2563EB]" />
                      <span>Detalles Técnicos (V2.0.0)</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      Estado de conectividad y conteo de elementos almacenados en tu espacio.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={checkingHealth}
                    onClick={() => void onPingServer()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                  >
                    {checkingHealth ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-[#2563EB]" />
                    )}
                    <span>Reconectar / Verificar servidor</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-[11px] tabular-nums sm:grid-cols-3">
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">Servidor</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">
                      {serverOnline
                        ? healthStatus?.latencyMs
                          ? `En línea · ${healthStatus.latencyMs} ms`
                          : 'En línea'
                        : 'Desconectado'}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">MongoDB</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">
                      {dbConnected ? 'Conectado' : 'Sin conexión'}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">Chats / Materias</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">
                      {counts.chats} / {counts.courses}
                    </div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">Audios</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">{counts.audios}</div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">Documentos PDF</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">{counts.pdfs}</div>
                  </div>
                  <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="text-[#64748B]">Hilos de Consulta</div>
                    <div className="mt-0.5 font-semibold text-[#0F172A]">{counts.threads}</div>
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
