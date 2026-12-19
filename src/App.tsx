import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Database,
  FileJson,
  FileText,
  Files,
  GraduationCap,
  Loader2,
  Menu,
  MessageSquareText,
  Mic,
  Moon,
  Printer,
  RefreshCw,
  Settings,
  Sun,
  User as UserIcon,
  WifiOff,
  X,
} from 'lucide-react';
import { useTheme } from './hooks/useTheme';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { AskCorpusView } from './components/AskCorpusView';
import { AudioTranscriberView } from './components/AudioTranscriberView';
import { ChatAnalyzerView } from './components/ChatAnalyzerView';
import { CoursesView } from './components/CoursesView';
import { DeadlinesView } from './components/DeadlinesView';
import { ExecutiveReportView } from './components/ExecutiveReportView';
import { HomePageView } from './components/HomePageView';
import { OnboardingGuide } from './components/OnboardingGuide';
import { PdfDocumentsView } from './components/PdfDocumentsView';
import { OfflineIndicator, PWAInstallBanner } from './components/PWAInstallUI';
import { SettingsView } from './components/SettingsView';
import {
  INITIAL_REPORT_STATE,
  REPORT_REFERENCE_DATE,
  createEmptyReportState,
} from './data/academicReportData';
import {
  clearOutboxForEntities,
  clearStoreRecords,
  deleteRecord,
  enqueueOutboxMutation,
  exportFullBackupZip,
  getOutboxCount,
  initializeAndHydrateDatabase,
  inspectBackupArchive,
  putRecord,
  resetDatabaseToBaseline,
  restoreBackupArchive,
  setMetaValue,
  syncLocalCacheFromRemote,
  type BackupPreviewInfo,
  type OutboxEntity,
} from './db/indexedDb';
import {
  bulkDeleteRemoteScope,
  deleteRemoteAudio,
  deleteRemoteChat,
  deleteRemotePdf,
  deleteRemoteThread,
  exportBackupRemote,
  fetchReportJobStatus,
  fetchWorkspace,
  importBackupRemote,
  isTransientNetworkError,
  pingHealth,
  saveRemoteAudio,
  saveRemoteChat,
  saveRemoteCompletionMap,
  saveRemotePdf,
  saveRemoteThread,
  saveUserPreferences,
  startReportRegenerationJob,
  type BackupImportMode,
  type BulkDeleteScope,
  type PublicUserConfigSummary,
  type ServerHealthStatus,
} from './lib/apiClient';
import {
  APP_BUILD_ID,
  APP_VERSION,
  formatShortBuildId,
} from './lib/appVersion';
import {
  applyAppUpdate,
  checkForAppUpdate,
  getAppUpdateState,
  notifyServerBuildId,
  subscribeAppUpdate,
  type AppUpdateState,
} from './lib/appUpdater';
import { getCourseDisplayName } from './lib/courseDisplay';
import { flushOutboxMutations, subscribeOutboxUpdates } from './lib/syncEngine';
import {
  initFirebaseClient,
  onAuthStateChange,
  signOutUser,
} from './lib/firebase';
import {
  AcademicReportState,
  AskChatThread,
  CompletionStatus,
  CourseId,
  MoodleSnapshotPayload,
  ReportJobSummary,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from './types/academic';

type ActiveTab =
  | 'deadlines'
  | 'courses'
  | 'ask'
  | 'audio'
  | 'pdfs'
  | 'report'
  | 'analyzer'
  | 'settings';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; Icon: typeof CalendarClock }> = [
  { id: 'deadlines', label: 'Entregas y Fechas', Icon: CalendarClock },
  { id: 'courses', label: 'Requisitos por Materia', Icon: BookOpen },
  { id: 'ask', label: 'Preguntar al Corpus', Icon: MessageSquareText },
  { id: 'audio', label: 'Transcripción de Audios', Icon: Mic },
  { id: 'pdfs', label: 'PDFs e Imágenes', Icon: Files },
  { id: 'report', label: 'Reporte Ejecutivo', Icon: FileText },
  { id: 'analyzer', label: 'Analizar Otro Chat', Icon: FileJson },
  { id: 'settings', label: 'Configuración', Icon: Settings },
];

const VIEW_TITLE: Record<ActiveTab, string> = {
  deadlines: 'Cronograma de Entregas y Fechas Límite',
  courses: 'Requisitos de Proyecto y Reglas por Materia',
  ask: 'Preguntar a la IA sobre el Corpus',
  audio: 'Centro de Transcripción de Notas de Voz',
  pdfs: 'Documentos PDF e Imágenes',
  report: 'Reporte Ejecutivo y Auditoría de Conflictos',
  analyzer: 'Importación y Reemplazo de Chats JSON',
  settings: 'Configuración, Conexiones y Respaldos',
};

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const isOnline = useOnlineStatus();
  const [authLoading, setAuthLoading] = useState(true);
  const [firebaseConfigured, setFirebaseConfigured] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authProviders, setAuthProviders] = useState<string[]>([]);
  const [authEmailVerified, setAuthEmailVerified] = useState(false);
  const [userConfig, setUserConfig] = useState<PublicUserConfigSummary | null>(null);
  const [moodleSnapshot, setMoodleSnapshot] = useState<MoodleSnapshotPayload | null>(null);
  const [hostGeminiFallbackEnabled, setHostGeminiFallbackEnabled] = useState(false);

  const [healthStatus, setHealthStatus] = useState<ServerHealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [wakingServer, setWakingServer] = useState(false);
  const [lastHealthCheckAt, setLastHealthCheckAt] = useState<string | null>(null);
  const lastHealthCheckMsRef = useRef<number>(0);
  const healthProbeInFlightRef = useRef(false);

  const [appUpdate, setAppUpdate] = useState<AppUpdateState>(() => getAppUpdateState());
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('deadlines');
  const [selectedCourseId, setSelectedCourseId] = useState<CourseId>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pwaBannerDismissed, setPwaBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('uneti_pwa_banner_dismissed') === '1';
    } catch {
      return false;
    }
  });

  const [hydrated, setHydrated] = useState(false);
  const [chats, setChats] = useState<StoredChatRecord[]>([]);
  const [audios, setAudios] = useState<VoiceNoteItem[]>([]);
  const [pdfs, setPdfs] = useState<StoredPdfRecord[]>([]);
  const [reportState, setReportState] = useState<AcademicReportState>(INITIAL_REPORT_STATE);
  const [completionMap, setCompletionMap] = useState<Record<string, CompletionStatus>>({});
  const [completionUpdatedAt, setCompletionUpdatedAt] = useState<Record<string, string>>({});
  const completionUpdatedAtRef = useRef<Record<string, string>>({});
  const [chatThreads, setChatThreads] = useState<AskChatThread[]>([]);
  const [pendingRegeneration, setPendingRegeneration] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncingOutbox, setSyncingOutbox] = useState(false);

  const [startingRegen, setStartingRegen] = useState(false);
  const [activeReportJob, setActiveReportJob] = useState<ReportJobSummary | null>(null);
  const [queuedOfflineRegen, setQueuedOfflineRegen] = useState(false);
  const [reportNetworkPaused, setReportNetworkPaused] = useState(false);
  const startingRegenRef = useRef(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const [backupImportPending, setBackupImportPending] = useState<{
    file: File;
    preview: BackupPreviewInfo;
  } | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const regenerating =
    startingRegen ||
    Boolean(
      activeReportJob &&
        (activeReportJob.status === 'queued' || activeReportJob.status === 'running')
    );

  const createClientMutationId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  useEffect(() => {
    completionUpdatedAtRef.current = completionUpdatedAt;
  }, [completionUpdatedAt]);

  useEffect(() => {
    return subscribeAppUpdate((next) => {
      setAppUpdate(next);
    });
  }, []);

  const authUidRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    authUidRef.current = authUser?.uid;
  }, [authUser]);

  const flushOutboxForUser = useCallback(async (uid: string, notify = false) => {
    if (!uid || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    setSyncingOutbox(true);
    try {
      const result = await flushOutboxMutations(uid);
      setPendingOutboxCount(result.remaining);
      if (result.flushed > 0) {
        setLastSyncedAt(new Date().toISOString());
        if (notify) {
          setBannerNotice(
            result.flushed === 1
              ? '1 cambio pendiente se sincronizó con el servidor.'
              : `${result.flushed} cambios pendientes se sincronizaron con el servidor.`
          );
        }
      }
    } finally {
      setSyncingOutbox(false);
    }
  }, []);

  const handlePingServer = useCallback(
    async (options?: { silent?: boolean; wakeMode?: boolean }) => {
      if (healthProbeInFlightRef.current) return;
      const silent = Boolean(options?.silent);
      const wakeMode = Boolean(options?.wakeMode);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const ts = new Date().toISOString();
        setLastHealthCheckAt(ts);
        lastHealthCheckMsRef.current = Date.now();
        setHealthStatus({
          ok: false,
          version: APP_VERSION,
          dbConnected: false,
          dbConfigured: false,
          dbError: 'Dispositivo sin conexión a internet.',
          firebaseConfigured: false,
          encryptionConfigured: false,
          timestamp: ts,
        });
        setWakingServer(false);
        return;
      }

      healthProbeInFlightRef.current = true;
      if (!silent) setCheckingHealth(true);
      if (wakeMode) setWakingServer(true);

      const timeouts = wakeMode ? [10_000, 12_000, 14_000] : [8_000];
      let succeeded = false;
      let lastErrMsg = 'Sin respuesta del servidor.';
      let lastTimedOut = false;

      try {
        for (let i = 0; i < timeouts.length; i++) {
          try {
            const status = await pingHealth({ timeoutMs: timeouts[i] });
            const ts = new Date().toISOString();
            setHealthStatus(status);
            setLastHealthCheckAt(ts);
            lastHealthCheckMsRef.current = Date.now();
            if (typeof status.hostGeminiFallbackEnabled === 'boolean') {
              setHostGeminiFallbackEnabled(status.hostGeminiFallbackEnabled);
            }
            if (status.buildId) {
              notifyServerBuildId(status.buildId);
            }
            succeeded = true;

            if (status.dbConnected && authUidRef.current) {
              void flushOutboxForUser(authUidRef.current, !silent);
            }
            break;
          } catch (err) {
            lastErrMsg =
              err instanceof Error ? err.message : 'Sin respuesta del servidor.';
            lastTimedOut = Boolean((err as { isTimeout?: boolean })?.isTimeout);
            if (i < timeouts.length - 1) {
              if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                break;
              }
              await new Promise((r) => setTimeout(r, 2000));
            }
          }
        }

        if (!succeeded) {
          const ts = new Date().toISOString();
          setLastHealthCheckAt(ts);
          lastHealthCheckMsRef.current = Date.now();
          setHealthStatus({
            ok: false,
            version: APP_VERSION,
            dbConnected: false,
            dbConfigured: false,
            dbError: lastErrMsg,
            firebaseConfigured: false,
            encryptionConfigured: false,
            timestamp: ts,
            isTimeout: lastTimedOut,
          });
        }
      } finally {
        healthProbeInFlightRef.current = false;
        if (!silent) setCheckingHealth(false);
        if (wakeMode) setWakingServer(false);
      }
    },
    [flushOutboxForUser]
  );

  const handleManualPingServer = useCallback(async () => {
    const currentlyHealthy = Boolean(healthStatus?.ok && healthStatus.dbConnected);
    await handlePingServer({
      silent: false,
      wakeMode: !currentlyHealthy,
    });
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      void checkForAppUpdate();
    }
  }, [handlePingServer, healthStatus]);

  const handleAuthMethodsChanged = useCallback(
    (next: { providers: string[]; emailVerified: boolean }) => {
      setAuthProviders(next.providers);
      setAuthEmailVerified(next.emailVerified);
    },
    []
  );

  useEffect(() => {
    let active = true;
    let unsubscribeAuth = () => {};

    let shouldAutoPing = true;
    try {
      shouldAutoPing = localStorage.getItem('uneti_auto_connect_server') !== 'false';
    } catch {
      shouldAutoPing = true;
    }
    if (shouldAutoPing) {
      void handlePingServer({ silent: false, wakeMode: false });
    }

    initFirebaseClient()
      .then((status) => {
        if (!active) return;
        setFirebaseConfigured(status.configured);
        if (!status.configured) {
          setAuthLoading(false);
          return;
        }
        unsubscribeAuth = onAuthStateChange((user) => {
          if (!active) return;
          setAuthUser(user);
          setAuthProviders(user ? user.providerData.map((p) => p.providerId) : []);
          setAuthEmailVerified(Boolean(user?.emailVerified));
          setAuthLoading(false);
        });
      })
      .catch(() => {
        if (!active) return;
        setFirebaseConfigured(false);
        setAuthLoading(false);
      });

    return () => {
      active = false;
      unsubscribeAuth();
    };
  }, [handlePingServer]);

  // Automatic health heartbeat (every 60s while visible) + focus/visibility/online checks
  useEffect(() => {
    const HEALTH_POLL_INTERVAL_MS = 60_000;
    const FOCUS_THROTTLE_MS = 5_000;

    const triggerFocusCheck = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (Date.now() - lastHealthCheckMsRef.current < FOCUS_THROTTLE_MS) return;
      void handlePingServer({ silent: true, wakeMode: false });
      void checkForAppUpdate();
    };

    const handleOnline = () => {
      void handlePingServer({ silent: false, wakeMode: true });
      void checkForAppUpdate();
    };

    const handleOffline = () => {
      const ts = new Date().toISOString();
      setLastHealthCheckAt(ts);
      setWakingServer(false);
      setHealthStatus((prev) => ({
        ok: false,
        version: prev?.version || APP_VERSION,
        buildId: prev?.buildId,
        cacheSchemaVersion: prev?.cacheSchemaVersion,
        dbConnected: false,
        dbConfigured: prev?.dbConfigured ?? false,
        dbError: 'Dispositivo sin conexión a internet.',
        firebaseConfigured: prev?.firebaseConfigured ?? false,
        encryptionConfigured: prev?.encryptionConfigured ?? false,
        timestamp: ts,
      }));
    };

    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void handlePingServer({ silent: true, wakeMode: false });
    }, HEALTH_POLL_INTERVAL_MS);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', triggerFocusCheck);
    document.addEventListener('visibilitychange', triggerFocusCheck);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', triggerFocusCheck);
      document.removeEventListener('visibilitychange', triggerFocusCheck);
    };
  }, [handlePingServer]);

  // Keep pending outbox badge synced across tabs
  useEffect(() => {
    const uid = authUser?.uid;
    if (!uid) return;
    return subscribeOutboxUpdates(uid, (remaining) => {
      setPendingOutboxCount(remaining);
    });
  }, [authUser?.uid]);

  const hydrateForUser = useCallback(async (uid: string) => {
    setHydrated(false);
    setBannerError(null);
    try {
      const localData = await initializeAndHydrateDatabase(uid);
      setChats(localData.chats);
      setAudios(localData.audios);
      setPdfs(localData.pdfs);
      setReportState(localData.reportState);
      setCompletionMap(localData.completionMap);
      setCompletionUpdatedAt(localData.completionUpdatedAt || {});
      completionUpdatedAtRef.current = localData.completionUpdatedAt || {};
      setChatThreads(localData.chatThreads);
      setPendingRegeneration(localData.pendingRegeneration);
      setPendingOutboxCount(localData.pendingOutboxCount || 0);
      setLastSyncedAt(localData.lastSyncedAt || null);
      setUserConfig(localData.userConfig || null);
      setMoodleSnapshot(localData.moodleSnapshot || null);
      setActiveReportJob(localData.activeReportJob || null);
      setQueuedOfflineRegen(Boolean(localData.queuedReportRegeneration));
      setSelectedCourseId(localData.reportState.courses[0]?.id || '');

      try {
        // Flush any offline edits FIRST so remote hydration never overwrites newer local changes
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          const flushResult = await flushOutboxMutations(uid);
          setPendingOutboxCount(flushResult.remaining);
        }

        const remote = await fetchWorkspace();
        setUserConfig(remote.config);
        setMoodleSnapshot(remote.moodle || null);
        await setMetaValue('userConfig', remote.config, uid).catch(() => undefined);
        await setMetaValue('moodleSnapshot', remote.moodle || null, uid).catch(() => undefined);
        try {
          localStorage.setItem(
            'uneti_auto_connect_server',
            String(remote.config.preferences.autoConnectServer !== false)
          );
        } catch {
          // ignore storage quota
        }
        if (typeof remote.hostGeminiFallbackEnabled === 'boolean') {
          setHostGeminiFallbackEnabled(remote.hostGeminiFallbackEnabled);
        }

        const hasRemoteRecords =
          remote.chats.length > 0 ||
          remote.audios.length > 0 ||
          remote.pdfs.length > 0 ||
          remote.threads.length > 0 ||
          remote.reportState.courses.length > 0 ||
          remote.reportState.deadlines.length > 0 ||
          Object.keys(remote.completionMap || {}).length > 0;

        if (hasRemoteRecords) {
          const remoteHydrated = {
            chats: remote.chats,
            audios: remote.audios,
            pdfs: remote.pdfs,
            reportState: remote.reportState,
            completionMap: remote.completionMap,
            completionUpdatedAt: remote.completionUpdatedAt || {},
            chatThreads: remote.threads,
            pendingRegeneration: remote.pendingRegeneration,
            moodleSnapshot: remote.moodle || null,
            userConfig: remote.config,
          };
          const reconciled = await syncLocalCacheFromRemote(remoteHydrated, uid);
          setChats(reconciled.chats);
          setAudios(reconciled.audios);
          setPdfs(reconciled.pdfs);
          setReportState(remote.reportState);
          setCompletionMap(reconciled.completionMap);
          setCompletionUpdatedAt(reconciled.completionUpdatedAt);
          completionUpdatedAtRef.current = reconciled.completionUpdatedAt;
          setChatThreads(reconciled.chatThreads);
          setPendingRegeneration(remote.pendingRegeneration);
          setLastSyncedAt(reconciled.lastSyncedAt);
          setSelectedCourseId(remote.reportState.courses[0]?.id || '');
        }
        const remainingCount = await getOutboxCount(uid).catch(() => 0);
        setPendingOutboxCount(remainingCount);

        const remoteJob = remote.activeReportJob || null;
        const localJob = localData.activeReportJob || null;
        if (remoteJob && (remoteJob.status === 'queued' || remoteJob.status === 'running')) {
          setActiveReportJob(remoteJob);
          await setMetaValue('activeReportJob', remoteJob, uid).catch(() => undefined);
        } else if (
          localJob &&
          (localJob.status === 'queued' || localJob.status === 'running')
        ) {
          setActiveReportJob(null);
          await setMetaValue('activeReportJob', null, uid).catch(() => undefined);
          if (
            remoteJob?.status === 'completed' ||
            remote.reportState.version > localData.reportState.version
          ) {
            setBannerNotice(
              `El reporte en segundo plano (v${remote.reportState.version}) finalizó mientras la app estaba cerrada.`
            );
          } else if (remoteJob?.status === 'failed') {
            setBannerError(
              remoteJob.error || 'La generación del reporte en segundo plano falló.'
            );
          }
        }
      } catch {
        // Keep hydrated local userConfig & moodleSnapshot when offline or server is unreachable
      }
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? `Error al inicializar la caché local: ${err.message}`
          : 'Error al inicializar el espacio local.'
      );
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!authUser) {
      setHydrated(false);
      setUserConfig(null);
      setMoodleSnapshot(null);
      setActiveReportJob(null);
      setQueuedOfflineRegen(false);
      setReportNetworkPaused(false);
      return;
    }
    void hydrateForUser(authUser.uid);
  }, [authUser, hydrateForUser]);

  const showNotice = (msg: string) => {
    setBannerError(null);
    setBannerNotice(msg);
  };

  const currentUid = authUser?.uid;
  const dbOnline = Boolean(healthStatus?.dbConnected);

  const queueMutation = async (
    input: Parameters<typeof enqueueOutboxMutation>[0]
  ) => {
    if (!currentUid) return;
    await enqueueOutboxMutation(input, currentUid).catch(() => undefined);
    const count = await getOutboxCount(currentUid).catch(() => 0);
    setPendingOutboxCount(count);
  };

  const handleToggleCompletion = (id: string) => {
    const nowIso = new Date().toISOString();
    setCompletionMap((prev) => {
      const current = prev[id] || 'pending';
      const nextStatus: CompletionStatus =
        current === 'pending'
          ? 'submitted'
          : current === 'submitted'
            ? 'clarification'
            : 'pending';
      const updated = { ...prev, [id]: nextStatus };
      const updatedTimes = { ...completionUpdatedAtRef.current, [id]: nowIso };
      completionUpdatedAtRef.current = updatedTimes;
      setCompletionUpdatedAt(updatedTimes);

      setMetaValue('completionMap', updated, currentUid).catch(() => {
        setBannerError('No se pudo guardar el estado de la entrega en caché local.');
      });
      setMetaValue('completionUpdatedAt', updatedTimes, currentUid).catch(() => undefined);

      const mutId = createClientMutationId();
      if (isOnline && dbOnline) {
        saveRemoteCompletionMap({ [id]: nextStatus }, { [id]: nowIso }, mutId)
          .then((res) => {
            if (res.completionMap && res.completionUpdatedAt) {
              setMetaValue('lastSyncedAt', new Date().toISOString(), currentUid).catch(
                () => undefined
              );
              setLastSyncedAt(new Date().toISOString());
            }
          })
          .catch((err) => {
            if (isTransientNetworkError(err)) {
              void queueMutation({
                mutationId: mutId,
                entity: 'completion',
                op: 'merge',
                targetId: 'completionMap',
                payload: {
                  completionMap: { [id]: nextStatus },
                  completionUpdatedAt: { [id]: nowIso },
                },
                clientTimestamp: nowIso,
              });
            } else {
              setBannerError('No se pudo sincronizar el estado de la entrega en MongoDB.');
            }
          });
      } else {
        void queueMutation({
          mutationId: mutId,
          entity: 'completion',
          op: 'merge',
          targetId: 'completionMap',
          payload: {
            completionMap: { [id]: nextStatus },
            completionUpdatedAt: { [id]: nowIso },
          },
          clientTimestamp: nowIso,
        });
      }
      return updated;
    });
  };

  const markPendingRegeneration = async () => {
    setPendingRegeneration(true);
    await setMetaValue('pendingRegeneration', true, currentUid);
  };

  const handleSaveAudioRecord = async (record: VoiceNoteItem) => {
    const isNew = !audios.some((item) => item.id === record.id);
    const mutId = createClientMutationId();
    let finalRecord = record;

    // Persist locally first for instant offline-safe availability
    await putRecord('audios', finalRecord, currentUid);
    setAudios((prev) => {
      const exists = prev.some((item) => item.id === finalRecord.id);
      return exists
        ? prev.map((item) => (item.id === finalRecord.id ? finalRecord : item))
        : [finalRecord, ...prev];
    });

    if (isOnline && dbOnline) {
      try {
        const remoteSaved = await saveRemoteAudio(record, mutId);
        finalRecord = {
          ...remoteSaved,
          audioDataUrl: record.audioDataUrl || remoteSaved.audioDataUrl,
        };
        await putRecord('audios', finalRecord, currentUid);
        setAudios((prev) =>
          prev.map((item) => (item.id === finalRecord.id ? finalRecord : item))
        );
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'audio',
            op: 'upsert',
            targetId: record.id,
            payload: record,
            localOnlyBeforeCreate: isNew,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo guardar el audio en MongoDB.'
          );
        }
      }
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'audio',
        op: 'upsert',
        targetId: record.id,
        payload: record,
        localOnlyBeforeCreate: isNew,
      });
    }

    await markPendingRegeneration();
  };

  const handleDeleteAudioRecord = async (id: string) => {
    const mutId = createClientMutationId();
    await deleteRecord('audios', id, currentUid);
    setAudios((prev) => prev.filter((item) => item.id !== id));
    if (isOnline && dbOnline) {
      await deleteRemoteAudio(id, mutId).catch(async (err) => {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'audio',
            op: 'delete',
            targetId: id,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo eliminar el audio en MongoDB.'
          );
        }
      });
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'audio',
        op: 'delete',
        targetId: id,
      });
    }
    await markPendingRegeneration();
  };

  const handleAddPdf = async (pdf: StoredPdfRecord) => {
    const isNew = !pdfs.some((item) => item.id === pdf.id);
    const mutId = createClientMutationId();
    let finalPdf = pdf;

    await putRecord('pdfs', finalPdf, currentUid);
    setPdfs((prev) => {
      const exists = prev.some((item) => item.id === finalPdf.id);
      return exists
        ? prev.map((item) => (item.id === finalPdf.id ? finalPdf : item))
        : [finalPdf, ...prev];
    });

    // If /api/analyze-pdf did not already persist to GridFS + MongoDB, persist now
    if (!pdf.gridFsFileId) {
      if (isOnline && dbOnline) {
        try {
          const remoteSaved = await saveRemotePdf(pdf, mutId);
          finalPdf = {
            ...remoteSaved,
            pdfDataUrl: pdf.pdfDataUrl || remoteSaved.pdfDataUrl,
          };
          await putRecord('pdfs', finalPdf, currentUid);
          setPdfs((prev) =>
            prev.map((item) => (item.id === finalPdf.id ? finalPdf : item))
          );
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          if (isTransientNetworkError(err)) {
            await queueMutation({
              mutationId: mutId,
              entity: 'pdf',
              op: 'upsert',
              targetId: pdf.id,
              payload: pdf,
              localOnlyBeforeCreate: isNew,
            });
          } else {
            setBannerError(
              err instanceof Error ? err.message : 'No se pudo guardar el PDF en MongoDB.'
            );
          }
        }
      } else {
        await queueMutation({
          mutationId: mutId,
          entity: 'pdf',
          op: 'upsert',
          targetId: pdf.id,
          payload: pdf,
          localOnlyBeforeCreate: isNew,
        });
      }
    }

    await markPendingRegeneration();
    showNotice(
      isOnline && dbOnline
        ? `Archivo "${finalPdf.title}" guardado. Regenera el reporte para integrarlo.`
        : `Archivo "${finalPdf.title}" guardado en caché local; se sincronizará al reconectar.`
    );
  };

  const handleDeletePdf = async (id: string) => {
    const mutId = createClientMutationId();
    await deleteRecord('pdfs', id, currentUid);
    setPdfs((prev) => prev.filter((item) => item.id !== id));
    if (isOnline && dbOnline) {
      await deleteRemotePdf(id, mutId).catch(async (err) => {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'pdf',
            op: 'delete',
            targetId: id,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo eliminar el PDF en MongoDB.'
          );
        }
      });
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'pdf',
        op: 'delete',
        targetId: id,
      });
    }
    await markPendingRegeneration();
  };

  const handleReplaceOrAddChat = async (targetChatId: string, newRecord: StoredChatRecord) => {
    const isNew = targetChatId === 'add-new' || !chats.some((c) => c.id === newRecord.id);
    const mutId = createClientMutationId();
    let finalRecord = newRecord;

    await putRecord('chats', finalRecord, currentUid);
    setChats((prev) => {
      if (targetChatId === 'add-new') {
        return [...prev, finalRecord];
      }
      const found = prev.some((c) => c.id === targetChatId);
      if (found) {
        return prev.map((c) => (c.id === targetChatId ? finalRecord : c));
      }
      return [...prev, finalRecord];
    });

    if (isOnline && dbOnline) {
      try {
        finalRecord = await saveRemoteChat(newRecord, mutId);
        await putRecord('chats', finalRecord, currentUid);
        setChats((prev) =>
          prev.map((c) => (c.id === finalRecord.id ? finalRecord : c))
        );
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'chat',
            op: 'upsert',
            targetId: newRecord.id,
            payload: newRecord,
            localOnlyBeforeCreate: isNew,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo guardar el chat en MongoDB.'
          );
        }
      }
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'chat',
        op: 'upsert',
        targetId: newRecord.id,
        payload: newRecord,
        localOnlyBeforeCreate: isNew,
      });
    }

    await markPendingRegeneration();
    showNotice(
      isOnline && dbOnline
        ? `Chat "${finalRecord.courseName}" (${finalRecord.messageCount} msgs) guardado.`
        : `Chat "${finalRecord.courseName}" guardado en caché local; se sincronizará al reconectar.`
    );
  };

  const handleSaveThread = async (thread: AskChatThread) => {
    const isNew = !chatThreads.some((t) => t.id === thread.id);
    const mutId = createClientMutationId();
    await putRecord('threads', thread, currentUid);
    setChatThreads((prev) => {
      const filtered = prev.filter((t) => t.id !== thread.id);
      return [thread, ...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
    if (isOnline && dbOnline) {
      await saveRemoteThread(thread, mutId).catch(async (err) => {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'thread',
            op: 'upsert',
            targetId: thread.id,
            payload: thread,
            localOnlyBeforeCreate: isNew,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo guardar el hilo en MongoDB.'
          );
        }
      });
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'thread',
        op: 'upsert',
        targetId: thread.id,
        payload: thread,
        localOnlyBeforeCreate: isNew,
      });
    }
  };

  const handleDeleteThread = async (id: string) => {
    const mutId = createClientMutationId();
    await deleteRecord('threads', id, currentUid);
    setChatThreads((prev) => prev.filter((t) => t.id !== id));
    if (isOnline && dbOnline) {
      await deleteRemoteThread(id, mutId).catch(async (err) => {
        if (isTransientNetworkError(err)) {
          await queueMutation({
            mutationId: mutId,
            entity: 'thread',
            op: 'delete',
            targetId: id,
          });
        } else {
          setBannerError(
            err instanceof Error ? err.message : 'No se pudo eliminar el hilo en MongoDB.'
          );
        }
      });
    } else {
      await queueMutation({
        mutationId: mutId,
        entity: 'thread',
        op: 'delete',
        targetId: id,
      });
    }
  };

  const handleDismissPwaBanner = () => {
    setPwaBannerDismissed(true);
    try {
      localStorage.setItem('uneti_pwa_banner_dismissed', '1');
    } catch {
      // ignore storage quota
    }
  };

  const applyCompletedReportState = useCallback(
    async (nextState: AcademicReportState, fromBackground = false) => {
      await setMetaValue('reportState', nextState, currentUid).catch(() => undefined);
      await setMetaValue('pendingRegeneration', false, currentUid).catch(() => undefined);
      await setMetaValue('activeReportJob', null, currentUid).catch(() => undefined);
      await setMetaValue('queuedReportRegeneration', false, currentUid).catch(() => undefined);

      setReportState(nextState);
      setPendingRegeneration(false);
      setActiveReportJob(null);
      setQueuedOfflineRegen(false);
      setReportNetworkPaused(false);
      setSelectedCourseId((prev) =>
        nextState.courses.some((c) => c.id === prev) ? prev : nextState.courses[0]?.id || ''
      );
      showNotice(
        fromBackground
          ? `Reporte regenerado en segundo plano (v${nextState.version}) y sincronizado.`
          : `Reporte regenerado (v${nextState.version}) integrando ${nextState.auditStats.totalChatsAnalyzed} chats, ${nextState.auditStats.totalVoiceFilesAvailable} audios y ${nextState.auditStats.totalPdfDocuments} documentos.`
      );
    },
    [currentUid]
  );

  const handleRegenerateReport = useCallback(async () => {
    if (startingRegenRef.current) return;
    if (
      activeReportJob &&
      (activeReportJob.status === 'queued' || activeReportJob.status === 'running')
    ) {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setQueuedOfflineRegen(true);
      await setMetaValue('queuedReportRegeneration', true, currentUid).catch(() => undefined);
      showNotice(
        'Sin conexión a internet: la regeneración del reporte quedó en cola y comenzará automáticamente al reconectar.'
      );
      return;
    }

    startingRegenRef.current = true;
    setStartingRegen(true);
    setBannerError(null);
    setBannerNotice(null);
    setReportNetworkPaused(false);

    const payload = {
      chats: chats.map((c) => ({
        courseId: c.courseId,
        courseCode: c.courseCode,
        courseName: c.courseName,
        telegramTitle: c.telegramTitle,
        filename: c.filename,
        messageCount: c.messageCount,
        dateRange: c.dateRange,
        formattedCorpus: c.formattedCorpus,
        analysis: c.analysis,
      })),
      audios: audios.map((a) => ({
        id: a.id,
        courseId: a.courseId,
        courseName: a.courseName,
        speaker: a.speaker,
        recordedAt: a.recordedAt,
        durationSec: a.durationSec,
        filename: a.filename,
        telegramMsgId: a.telegramMsgId,
        verifiedSummary: a.verifiedSummary,
        extractedPoints: a.extractedPoints,
        transcript: a.transcript,
        isCustom: a.isCustom,
      })),
      pdfs: pdfs.map((p) => ({
        id: p.id,
        courseId: p.courseId,
        courseName: p.courseName,
        filename: p.filename,
        title: p.title,
        summary: p.summary,
        extractedText: p.extractedText,
        keyDeadlines: p.keyDeadlines,
        keyRequirements: p.keyRequirements,
        discrepancies: p.discrepancies,
      })),
      currentCourses: reportState.courses as unknown as Array<Record<string, unknown>>,
      referenceDate: REPORT_REFERENCE_DATE,
    };

    try {
      let started: { job: ReportJobSummary; alreadyRunning: boolean };
      try {
        started = await startReportRegenerationJob(payload);
      } catch (firstErr) {
        if (!isTransientNetworkError(firstErr)) {
          throw firstErr;
        }
        // Retry once after brief wake-up delay before queueing offline
        await new Promise((r) => setTimeout(r, 1400));
        started = await startReportRegenerationJob(payload);
      }

      setActiveReportJob(started.job);
      setQueuedOfflineRegen(false);
      await setMetaValue('activeReportJob', started.job, currentUid).catch(() => undefined);
      await setMetaValue('queuedReportRegeneration', false, currentUid).catch(() => undefined);
    } catch (err) {
      if (isTransientNetworkError(err)) {
        setQueuedOfflineRegen(true);
        await setMetaValue('queuedReportRegeneration', true, currentUid).catch(() => undefined);
        showNotice(
          'Conexión interrumpida al enviar la solicitud: la regeneración quedó en cola y comenzará automáticamente al recuperar red.'
        );
      } else {
        setBannerError(
          err instanceof Error ? err.message : 'Error inesperado al regenerar el reporte.'
        );
      }
    } finally {
      startingRegenRef.current = false;
      setStartingRegen(false);
    }
  }, [activeReportJob, audios, chats, currentUid, pdfs, reportState.courses]);

  // Background report polling + screen wake / reconnect recovery + offline queue flush
  useEffect(() => {
    if (!hydrated || !currentUid) return;

    const isJobActive = Boolean(
      activeReportJob &&
        (activeReportJob.status === 'queued' || activeReportJob.status === 'running')
    );

    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let consecutiveNetErrors = 0;

    const pollOnce = async () => {
      if (cancelled || !activeReportJob) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setReportNetworkPaused(true);
        return;
      }

      try {
        const res = await fetchReportJobStatus(activeReportJob.jobId);
        if (cancelled) return;
        consecutiveNetErrors = 0;
        setReportNetworkPaused(false);

        if (!res.job) {
          setActiveReportJob(null);
          await setMetaValue('activeReportJob', null, currentUid).catch(() => undefined);
          return;
        }

        if (res.job.status === 'completed') {
          if (res.reportState) {
            await applyCompletedReportState(res.reportState, false);
          } else {
            const ws = await fetchWorkspace();
            await applyCompletedReportState(ws.reportState, true);
          }
          return;
        }

        if (res.job.status === 'failed') {
          setActiveReportJob(null);
          await setMetaValue('activeReportJob', null, currentUid).catch(() => undefined);
          setBannerError(res.job.error || 'No se pudo regenerar el reporte.');
          return;
        }

        setActiveReportJob(res.job);
        await setMetaValue('activeReportJob', res.job, currentUid).catch(() => undefined);
      } catch (err) {
        if (cancelled) return;
        if (isTransientNetworkError(err)) {
          consecutiveNetErrors += 1;
          setReportNetworkPaused(true);
        } else {
          setActiveReportJob(null);
          await setMetaValue('activeReportJob', null, currentUid).catch(() => undefined);
          setBannerError(
            err instanceof Error ? err.message : 'Error al verificar el estado del reporte.'
          );
          return;
        }
      }

      if (!cancelled) {
        const delayMs =
          consecutiveNetErrors > 0
            ? Math.min(12000, 3500 * Math.pow(1.5, Math.min(3, consecutiveNetErrors)))
            : 3500;
        pollTimer = setTimeout(() => {
          void pollOnce();
        }, delayMs);
      }
    };

    if (isJobActive) {
      pollTimer = setTimeout(() => {
        void pollOnce();
      }, 2500);
    } else if (
      queuedOfflineRegen &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      pollTimer = setTimeout(() => {
        if (!cancelled) void handleRegenerateReport();
      }, 900);
    }

    const handleWakeOrReconnect = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      // Give mobile OS radios ~700ms after waking screen before checking server
      setTimeout(() => {
        if (cancelled) return;
        if (isJobActive) {
          if (pollTimer) clearTimeout(pollTimer);
          void pollOnce();
        } else if (queuedOfflineRegen) {
          void handleRegenerateReport();
        }
      }, 700);
    };

    window.addEventListener('online', handleWakeOrReconnect);
    window.addEventListener('focus', handleWakeOrReconnect);
    document.addEventListener('visibilitychange', handleWakeOrReconnect);

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      window.removeEventListener('online', handleWakeOrReconnect);
      window.removeEventListener('focus', handleWakeOrReconnect);
      document.removeEventListener('visibilitychange', handleWakeOrReconnect);
    };
  }, [
    activeReportJob,
    applyCompletedReportState,
    currentUid,
    handleRegenerateReport,
    hydrated,
    queuedOfflineRegen,
  ]);

  const handleExportBackup = async () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    setBannerError(null);
    try {
      if (dbOnline) {
        const { blob, filename } = await exportBackupRemote();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showNotice(`Respaldo V2 exportado desde MongoDB (${filename}).`);
        return;
      }

      const { blob, filename, payload, mediaFilesCount } = await exportFullBackupZip(currentUid);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice(
        `Respaldo ZIP local exportado (${payload.chats.length} chats, ${payload.audios.length} audios, ${payload.pdfs.length} PDFs, ${mediaFilesCount} archivos multimedia).`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Error al exportar respaldo.');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelectBackupFile = async (file: File) => {
    try {
      const preview = await inspectBackupArchive(file);
      setBackupImportPending({ file, preview });
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'No se pudo leer el archivo de respaldo.'
      );
    }
  };

  const executeBackupImport = async (mode: BackupImportMode) => {
    if (!backupImportPending || importingBackup) return;
    const { file } = backupImportPending;
    setImportingBackup(true);
    setBannerError(null);

    try {
      if (dbOnline) {
        const { workspace, stats } = await importBackupRemote(file, mode);
        const remoteHydrated = {
          chats: workspace.chats,
          audios: workspace.audios,
          pdfs: workspace.pdfs,
          reportState: workspace.reportState,
          completionMap: workspace.completionMap,
          chatThreads: workspace.threads,
          pendingRegeneration: workspace.pendingRegeneration,
          moodleSnapshot: workspace.moodle || null,
          userConfig: workspace.config,
        };
        await syncLocalCacheFromRemote(remoteHydrated, currentUid);
        setUserConfig(workspace.config);
        setChats(workspace.chats);
        setAudios(workspace.audios);
        setPdfs(workspace.pdfs);
        setReportState(workspace.reportState);
        setCompletionMap(workspace.completionMap);
        setChatThreads(workspace.threads);
        setPendingRegeneration(workspace.pendingRegeneration);
        setMoodleSnapshot(workspace.moodle || null);
        setSelectedCourseId(workspace.reportState.courses[0]?.id || '');
        setBackupImportPending(null);
        showNotice(
          `Respaldo "${file.name}" importado en MongoDB (${mode === 'merge' ? 'combinado' : 'reemplazado'}: ${stats.chatsCount} chats, ${stats.audiosCount} audios, ${stats.pdfsCount} PDFs, ${stats.mediaUploadedCount} binarios en GridFS).`
        );
      } else {
        const restored = await restoreBackupArchive(file, currentUid, mode);
        setChats(restored.chats);
        setAudios(restored.audios);
        setPdfs(restored.pdfs);
        setReportState(restored.reportState);
        setCompletionMap(restored.completionMap);
        setChatThreads(restored.chatThreads);
        setPendingRegeneration(restored.pendingRegeneration);
        setSelectedCourseId(restored.reportState.courses[0]?.id || '');
        setBackupImportPending(null);
        showNotice(
          `Respaldo "${file.name}" restaurado localmente (${mode === 'merge' ? 'combinado' : 'reemplazado'}).`
        );
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'No se pudo importar el archivo de respaldo.'
      );
    } finally {
      setImportingBackup(false);
    }
  };

  const handleResetBaseline = async () => {
    try {
      const baseline = await resetDatabaseToBaseline(currentUid);
      setChats(baseline.chats);
      setAudios(baseline.audios);
      setPdfs(baseline.pdfs);
      setReportState(baseline.reportState);
      setCompletionMap(baseline.completionMap);
      setChatThreads(baseline.chatThreads);
      setPendingRegeneration(baseline.pendingRegeneration);
      setMoodleSnapshot(null);
      setSelectedCourseId('');
      showNotice('Espacio local reiniciado en blanco.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Error al reiniciar el espacio.');
    }
  };

  const handleRenameCourse = async (courseId: string, nextNickname: string | null) => {
    const currentPrefs = userConfig?.preferences || {
      autoConnectServer: true,
      compactMode: false,
      displayName: '',
      courseNicknames: {},
    };
    const nextNicknames: Record<string, string> = {
      ...(currentPrefs.courseNicknames || {}),
    };
    if (nextNickname && nextNickname.trim()) {
      nextNicknames[courseId] = nextNickname.trim().slice(0, 48);
    } else {
      delete nextNicknames[courseId];
    }

    if (userConfig) {
      const optimistic: PublicUserConfigSummary = {
        ...userConfig,
        preferences: {
          ...currentPrefs,
          courseNicknames: nextNicknames,
        },
      };
      setUserConfig(optimistic);
      await setMetaValue('userConfig', optimistic, currentUid).catch(() => undefined);
    }

    if (isOnline && dbOnline) {
      try {
        const updated = await saveUserPreferences({ courseNicknames: nextNicknames });
        setUserConfig(updated);
        await setMetaValue('userConfig', updated, currentUid).catch(() => undefined);
      } catch (err) {
        setBannerError(
          err instanceof Error
            ? err.message
            : 'No se pudo guardar el apodo de la materia en la nube.'
        );
      }
    }
  };

  const handleBulkDeleteScope = async (scope: BulkDeleteScope) => {
    const mutId = createClientMutationId();
    if (isOnline && dbOnline) {
      await bulkDeleteRemoteScope(scope, mutId);
    }

    const emptyReport = createEmptyReportState();
    const entitiesToClear: OutboxEntity[] = [];

    if (scope === 'corpus' || scope === 'chats') {
      await clearStoreRecords('chats', currentUid).catch(() => undefined);
      setChats([]);
      entitiesToClear.push('chat');
    }
    if (scope === 'corpus' || scope === 'pdfs') {
      await clearStoreRecords('pdfs', currentUid).catch(() => undefined);
      setPdfs([]);
      entitiesToClear.push('pdf');
    }
    if (scope === 'corpus' || scope === 'audios') {
      await clearStoreRecords('audios', currentUid).catch(() => undefined);
      setAudios([]);
      entitiesToClear.push('audio');
    }
    if (scope === 'corpus' || scope === 'threads') {
      await clearStoreRecords('threads', currentUid).catch(() => undefined);
      setChatThreads([]);
      entitiesToClear.push('thread');
    }
    if (scope === 'corpus' || scope === 'report') {
      await setMetaValue('reportState', emptyReport, currentUid).catch(() => undefined);
      await setMetaValue('completionMap', {}, currentUid).catch(() => undefined);
      await setMetaValue('completionUpdatedAt', {}, currentUid).catch(() => undefined);
      await setMetaValue('activeReportJob', null, currentUid).catch(() => undefined);
      await setMetaValue('queuedReportRegeneration', false, currentUid).catch(() => undefined);
      setReportState(emptyReport);
      setCompletionMap({});
      completionUpdatedAtRef.current = {};
      setCompletionUpdatedAt({});
      setActiveReportJob(null);
      setQueuedOfflineRegen(false);
      setSelectedCourseId('');
      entitiesToClear.push('completion');
    }

    if (scope === 'corpus' || scope === 'report') {
      await setMetaValue('pendingRegeneration', false, currentUid).catch(() => undefined);
      setPendingRegeneration(false);
    } else if (scope === 'chats' || scope === 'pdfs' || scope === 'audios') {
      await markPendingRegeneration();
    }

    if (entitiesToClear.length > 0) {
      await clearOutboxForEntities(entitiesToClear, currentUid).catch(() => undefined);
      const count = await getOutboxCount(currentUid).catch(() => 0);
      setPendingOutboxCount(count);
    }

    setLastSyncedAt(new Date().toISOString());
    showNotice('Limpieza completada en la nube y en tu caché local.');
  };

  const handleJumpToCourse = (courseId: CourseId) => {
    setSelectedCourseId(courseId);
    setActiveTab('courses');
    setMobileMenuOpen(false);
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
        <Loader2 className="h-6 w-6 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
        <p className="text-sm font-medium text-[#475569] dark:text-[#94A3B8]">Verificando sesión...</p>
      </div>
    );
  }

  if (!authUser) {
    return (
      <>
        <OfflineIndicator />
        <HomePageView
          firebaseConfigured={firebaseConfigured}
          healthStatus={healthStatus}
          checkingHealth={checkingHealth || wakingServer}
          onPingServer={handleManualPingServer}
          theme={theme}
          onToggleTheme={toggleTheme}
          pwaBannerDismissed={pwaBannerDismissed}
          onDismissPwaBanner={handleDismissPwaBanner}
        />
      </>
    );
  }

  if (!hydrated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
        <Loader2 className="h-6 w-6 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
        <p className="text-sm font-medium text-[#475569] dark:text-[#94A3B8]">
          Cargando tu espacio académico...
        </p>
      </div>
    );
  }

  const serverOnline = Boolean(healthStatus?.ok);
  const connectionMode: 'connected' | 'cached' | 'waking' | 'offline' = !isOnline
    ? 'offline'
    : wakingServer
      ? 'waking'
      : serverOnline && dbOnline
        ? 'connected'
        : 'cached';

  const statusLabel =
    connectionMode === 'connected'
      ? 'Conectado'
      : connectionMode === 'waking'
        ? 'Despertando...'
        : connectionMode === 'offline'
          ? 'Sin conexión'
          : 'En caché';

  const statusDotClass =
    connectionMode === 'connected'
      ? 'bg-[#16A34A]'
      : connectionMode === 'offline'
        ? 'bg-[#DC2626]'
        : 'bg-[#D97706]';

  const lastCheckLabel = lastHealthCheckAt
    ? new Date(lastHealthCheckAt).toLocaleTimeString('es-VE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Pendiente';

  const statusTooltipLines = [
    `Estado: ${statusLabel}${serverOnline && !dbOnline ? ' (servidor activo, MongoDB sin conexión)' : ''}`,
    `Última verificación: ${lastCheckLabel}${healthStatus?.latencyMs ? ` · ${healthStatus.latencyMs} ms` : ''}`,
    `Versión local: v${APP_VERSION} (${formatShortBuildId(APP_BUILD_ID)})`,
    healthStatus?.buildId ? `Versión servidor: v${healthStatus.version} (${formatShortBuildId(healthStatus.buildId)})` : '',
    pendingOutboxCount > 0 ? `Cambios pendientes de sincronizar: ${pendingOutboxCount}` : '',
    connectionMode === 'connected'
      ? 'Clic para verificar estado y buscar actualizaciones.'
      : 'Clic para despertar el servidor y sincronizar cambios pendientes.',
  ].filter(Boolean);
  const statusTooltip = statusTooltipLines.join('\n');
  const userLabel =
    userConfig?.preferences.displayName || authUser.displayName || authUser.email || 'Mi cuenta';
  const isBlankWorkspace =
    chats.length === 0 &&
    audios.length === 0 &&
    pdfs.length === 0 &&
    reportState.deadlines.length === 0 &&
    reportState.courses.length === 0;
  const hasAiKeyConfigured = Boolean(
    userConfig?.hasGeminiKey || userConfig?.hasOpenAiKey || hostGeminiFallbackEnabled
  );
  const hasAnySources =
    chats.length > 0 ||
    audios.length > 0 ||
    pdfs.length > 0 ||
    Boolean(moodleSnapshot?.courses.length);
  const hasReport =
    reportState.version > 1 ||
    reportState.deadlines.length > 0 ||
    reportState.courses.length > 0;

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between overflow-y-auto">
      <div>
        <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] px-4 py-4 dark:border-[#1F2937]">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#2563EB] text-white">
            <GraduationCap className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-sm font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              UNETI Tracker V2
            </div>
            <div className="truncate text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {reportState.courses.length} materias registradas
            </div>
          </div>
        </div>

        <nav className="space-y-1 p-3" aria-label="Navegación principal">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            const countBadge =
              id === 'pdfs'
                ? pdfs.length
                : id === 'audio'
                  ? audios.length
                  : id === 'ask'
                    ? chatThreads.length
                    : null;

            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveTab(id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172554]/70 dark:text-[#93C5FD]'
                    : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F1F5F9]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? 'text-[#2563EB] dark:text-[#60A5FA]'
                        : 'text-[#64748B] dark:text-[#94A3B8]'
                    }`}
                  />
                  <span className="truncate">{label}</span>
                </span>
                {countBadge !== null && countBadge > 0 && (
                  <span className="shrink-0 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#E2E8F0] px-4 py-3.5 dark:border-[#1F2937]">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Acceso Rápido Materias
          </div>
          {reportState.courses.length === 0 ? (
            <p className="mt-2 text-[11px] leading-relaxed text-[#94A3B8] dark:text-[#64748B]">
              Sin materias todavía. Importa chats, PDFs o sincroniza UNETI Moodle.
            </p>
          ) : (
            <div className="mt-2 space-y-1">
              {reportState.courses.map((c) => {
                const isCurrent = activeTab === 'courses' && selectedCourseId === c.id;
                const displayName = getCourseDisplayName(c, userConfig?.preferences.courseNicknames);
                return (
                  <button
                    key={c.id}
                    type="button"
                    title={c.name}
                    onClick={() => handleJumpToCourse(c.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                      isCurrent
                        ? 'bg-[#F1F5F9] font-semibold text-[#0F172A] dark:bg-[#1E293B] dark:text-[#F1F5F9]'
                        : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]/60 dark:hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span className="truncate">{displayName}</span>
                    <span className="shrink-0 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                      {c.messageCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2.5 border-t border-[#E2E8F0] px-4 py-3.5 text-[11px] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
        <button
          type="button"
          onClick={toggleTheme}
          className="flex w-full items-center justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
        >
          <span>{theme === 'dark' ? 'Tema oscuro' : 'Tema claro'}</span>
          {theme === 'dark' ? (
            <Sun className="h-3.5 w-3.5 text-[#FBBF24]" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-[#2563EB]" />
          )}
        </button>

        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
            <Database className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            <span>{dbOnline ? 'MongoDB + Caché' : 'Caché Local (PWA)'}</span>
          </span>
          <span className="font-mono text-[11px] text-[#475569] tabular-nums dark:text-[#94A3B8]">
            v{reportState.version}
          </span>
        </div>

        <div className="text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
          {chats.length} chats · {audios.length} audios · {pdfs.length} PDFs
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
      <OfflineIndicator />
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[256px] border-r border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827] lg:block">
        {renderSidebarContent()}
      </aside>

      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0F172A]/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-[268px] border-r border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Cerrar menú"
              className="absolute right-3 top-3 rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="lg:pl-[256px]">
        <header className="no-print sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white/95 px-4 backdrop-blur-sm dark:border-[#1F2937] dark:bg-[#111827]/95 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegación"
              className="rounded-md p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span>UNETI V2.0.0</span>
                <span>/</span>
                <span className="truncate font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {VIEW_TITLE[activeTab]}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* 4-State Live Server + MongoDB Connection Indicator */}
            <button
              type="button"
              onClick={() => void handleManualPingServer()}
              disabled={checkingHealth || wakingServer}
              title={statusTooltip}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-75 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
            >
              {connectionMode === 'waking' || checkingHealth || syncingOutbox ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
              ) : (
                <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
              )}
              <span className="hidden sm:inline">{statusLabel}</span>
              {pendingOutboxCount > 0 && (
                <span className="font-mono text-[10px] tabular-nums text-[#D97706] dark:text-[#FBBF24]">
                  · {pendingOutboxCount} pend.
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleRegenerateReport}
              disabled={regenerating}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${
                pendingRegeneration
                  ? 'bg-[#D97706] text-white hover:bg-[#B45309]'
                  : 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]'
              }`}
            >
              {regenerating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Regenerando...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">
                    {pendingRegeneration ? 'Regenerar (Cambios)' : 'Regenerar Reporte'}
                  </span>
                </>
              )}
            </button>

            {activeTab !== 'report' ? (
              <button
                type="button"
                onClick={() => setActiveTab('report')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]"
              >
                <FileText className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ver Reporte</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Imprimir / PDF</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              title="Ir a Configuración y Cuenta"
              className="inline-flex max-w-[160px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
            >
              <UserIcon className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
              <span className="truncate">{userLabel}</span>
            </button>
          </div>
        </header>

        {appUpdate.updateAvailable && !updateBannerDismissed && (
          <div className="no-print mx-auto max-w-[1280px] px-4 pt-4 md:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/60 dark:text-[#BFDBFE]">
              <div className="flex min-w-0 items-center gap-2">
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA] ${
                    appUpdate.applyingUpdate ? 'animate-spin' : ''
                  }`}
                />
                <span className="truncate">
                  Hay una nueva versión disponible
                  {appUpdate.serverBuildId ? (
                    <span className="ml-1.5 font-mono text-[11px] tabular-nums text-[#3B82F6] dark:text-[#93C5FD]">
                      ({formatShortBuildId(appUpdate.serverBuildId)})
                    </span>
                  ) : null}
                  . Tus datos locales y cambios pendientes se conservarán.
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={appUpdate.applyingUpdate}
                  onClick={() => void applyAppUpdate()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-60"
                >
                  {appUpdate.applyingUpdate && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>
                    {appUpdate.applyingUpdate ? 'Actualizando...' : 'Actualizar ahora'}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Ocultar aviso de actualización"
                  onClick={() => setUpdateBannerDismissed(true)}
                  className="shrink-0 text-[#1E3A8A] hover:opacity-75 dark:text-[#BFDBFE]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {(bannerError || bannerNotice) && (
          <div className="no-print mx-auto max-w-[1280px] px-4 pt-4 md:px-6">
            {bannerError && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/70 dark:text-[#FCA5A5]">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{bannerError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerError(null)}
                  className="shrink-0 text-[#991B1B] hover:opacity-75 dark:text-[#FCA5A5]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {bannerNotice && !bannerError && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-2.5 text-xs text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/70 dark:text-[#86EFAC]">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{bannerNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerNotice(null)}
                  className="shrink-0 text-[#166534] hover:opacity-75 dark:text-[#86EFAC]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        <main className="mx-auto max-w-[1280px] space-y-5 p-4 md:p-6">
          {(regenerating || queuedOfflineRegen) && (
            <div
              className={`no-print flex flex-col gap-2.5 rounded-lg border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                queuedOfflineRegen || reportNetworkPaused
                  ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/50 dark:text-[#FDE68A]'
                  : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/50 dark:text-[#BFDBFE]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {queuedOfflineRegen || reportNetworkPaused ? (
                  <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706] dark:text-[#FBBF24]" />
                ) : (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                )}
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {queuedOfflineRegen
                      ? 'Regeneración en cola sin conexión'
                      : reportNetworkPaused
                        ? 'Generando en el servidor (esperando reconexión para actualizar pantalla)'
                        : 'Generando reporte académico en segundo plano'}
                  </div>
                  <div className="text-[11px] opacity-90">
                    {queuedOfflineRegen
                      ? 'Se iniciará automáticamente en cuanto vuelvas a tener internet.'
                      : activeReportJob?.stage || 'Iniciando proceso en el servidor...'}
                    {!queuedOfflineRegen && activeReportJob?.activeModel && (
                      <span className="ml-2 font-mono tabular-nums">
                        · {activeReportJob.activeModel}
                        {activeReportJob.attempt > 0
                          ? ` (${activeReportJob.attempt}/${activeReportJob.maxAttempts})`
                          : ''}
                      </span>
                    )}
                  </div>
                  {!queuedOfflineRegen && (
                    <div className="text-[11px] opacity-80">
                      Puedes cambiar de pestaña, bloquear la pantalla o cerrar la app; el servidor continuará generando el reporte.
                    </div>
                  )}
                </div>
              </div>

              {queuedOfflineRegen && (
                <button
                  type="button"
                  onClick={() => {
                    setQueuedOfflineRegen(false);
                    void setMetaValue('queuedReportRegeneration', false, currentUid).catch(
                      () => undefined
                    );
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[#F59E0B]/40 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-[#92400E] hover:bg-white dark:border-[#78350F] dark:bg-[#451A03] dark:text-[#FDE68A]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Cancelar cola</span>
                </button>
              )}
            </div>
          )}

          <div className="no-print">
            <PWAInstallBanner
              dismissed={pwaBannerDismissed}
              onDismiss={handleDismissPwaBanner}
            />
          </div>

          {activeTab === 'deadlines' && (
            <div className="space-y-6">
              {isBlankWorkspace && (
                <OnboardingGuide
                  hasAiKeyConfigured={hasAiKeyConfigured}
                  hasAnySources={hasAnySources}
                  hasReport={hasReport}
                  regenerating={regenerating}
                  onOpenSettings={() => setActiveTab('settings')}
                  onGoToChats={() => setActiveTab('analyzer')}
                  onGoToPdfs={() => setActiveTab('pdfs')}
                  onRegenerateReport={handleRegenerateReport}
                />
              )}
              <DeadlinesView
                reportState={reportState}
                completionMap={completionMap}
                courseNicknames={userConfig?.preferences.courseNicknames}
                pendingRegeneration={pendingRegeneration}
                regenerating={regenerating}
                compactMode={Boolean(userConfig?.preferences.compactMode)}
                onToggleCompletion={handleToggleCompletion}
                onSelectCourse={handleJumpToCourse}
                onRegenerateReport={handleRegenerateReport}
              />
            </div>
          )}

          {activeTab === 'courses' && (
            <CoursesView
              courses={reportState.courses}
              selectedCourseId={selectedCourseId}
              courseNicknames={userConfig?.preferences.courseNicknames}
              onSelectCourse={setSelectedCourseId}
              onRenameCourse={handleRenameCourse}
            />
          )}

          {activeTab === 'ask' && (
            <AskCorpusView
              chats={chats}
              audios={audios}
              pdfs={pdfs}
              courses={reportState.courses}
              threads={chatThreads}
              moodle={moodleSnapshot}
              aiProvider={userConfig?.aiProvider}
              courseNicknames={userConfig?.preferences.courseNicknames}
              onSaveThread={handleSaveThread}
              onDeleteThread={handleDeleteThread}
            />
          )}

          {activeTab === 'audio' && (
            <AudioTranscriberView
              audios={audios}
              courses={reportState.courses}
              sttProvider={userConfig?.sttProvider}
              pendingRegeneration={pendingRegeneration}
              regenerating={regenerating}
              onSaveAudioRecord={handleSaveAudioRecord}
              onDeleteAudioRecord={handleDeleteAudioRecord}
              onRegenerateReport={handleRegenerateReport}
            />
          )}

          {activeTab === 'pdfs' && (
            <PdfDocumentsView
              pdfs={pdfs}
              courses={reportState.courses}
              aiProvider={userConfig?.aiProvider}
              dbConnected={dbOnline}
              pendingRegeneration={pendingRegeneration}
              regenerating={regenerating}
              onAddPdf={handleAddPdf}
              onDeletePdf={handleDeletePdf}
              onRegenerateReport={handleRegenerateReport}
            />
          )}

          {activeTab === 'report' && (
            <ExecutiveReportView
              reportState={reportState}
              audios={audios}
              pdfs={pdfs}
              completionMap={completionMap}
              courseNicknames={userConfig?.preferences.courseNicknames}
              pendingRegeneration={pendingRegeneration}
              regenerating={regenerating}
              compactMode={Boolean(userConfig?.preferences.compactMode)}
              onRegenerateReport={handleRegenerateReport}
            />
          )}

          {activeTab === 'analyzer' && (
            <ChatAnalyzerView
              storedChats={chats}
              pendingRegeneration={pendingRegeneration}
              regenerating={regenerating}
              onReplaceOrAddChat={handleReplaceOrAddChat}
              onRegenerateReport={handleRegenerateReport}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              userEmail={authUser.email || ''}
              userUid={authUser.uid}
              authProviders={authProviders}
              emailVerified={authEmailVerified}
              dbConnected={dbOnline}
              hostGeminiFallbackEnabled={hostGeminiFallbackEnabled}
              healthStatus={healthStatus}
              checkingHealth={checkingHealth || wakingServer}
              connectionMode={connectionMode}
              pendingOutboxCount={pendingOutboxCount}
              lastSyncedAt={lastSyncedAt}
              syncingOutbox={syncingOutbox}
              appUpdate={appUpdate}
              config={userConfig}
              moodle={moodleSnapshot}
              counts={{
                chats: chats.length,
                audios: audios.length,
                pdfs: pdfs.length,
                threads: chatThreads.length,
                courses: reportState.courses.length,
              }}
              exportingBackup={exportingBackup}
              theme={theme}
              onToggleTheme={toggleTheme}
              onPingServer={handleManualPingServer}
              onSyncOutboxNow={async () => {
                if (authUser?.uid) {
                  await flushOutboxForUser(authUser.uid, true);
                }
              }}
              onCheckForUpdate={async () => {
                const res = await checkForAppUpdate();
                if (res.updateAvailable) {
                  setUpdateBannerDismissed(false);
                } else {
                  showNotice('Estás usando la versión más reciente de la aplicación.');
                }
              }}
              onApplyUpdate={() => void applyAppUpdate()}
              onAuthMethodsChanged={handleAuthMethodsChanged}
              onConfigUpdated={(next) => {
                setUserConfig(next);
                void setMetaValue('userConfig', next, currentUid);
                try {
                  localStorage.setItem(
                    'uneti_auto_connect_server',
                    String(next.preferences.autoConnectServer !== false)
                  );
                } catch {
                  // ignore storage quota
                }
              }}
              onMoodleUpdated={(next) => {
                setMoodleSnapshot(next);
                void setMetaValue('moodleSnapshot', next, currentUid);
                if (next.connected) {
                  void markPendingRegeneration();
                }
              }}
              onExportBackup={handleExportBackup}
              onSelectBackupFile={handleSelectBackupFile}
              onResetLocalWorkspace={handleResetBaseline}
              onAccountDataWiped={handleResetBaseline}
              onBulkDeleteScope={handleBulkDeleteScope}
              onSignOut={async () => {
                await signOutUser();
              }}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}
        </main>
      </div>

      {/* Backup Import Replace vs Merge Confirmation Modal */}
      {backupImportPending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                Importar respaldo académico
              </h3>
              <button
                type="button"
                disabled={importingBackup}
                onClick={() => setBackupImportPending(null)}
                className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs dark:border-[#334155] dark:bg-[#0F172A]">
              <div className="font-mono font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                {backupImportPending.preview.filename}
              </div>
              <div className="mt-1 text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                Versión {backupImportPending.preview.appVersion} ·{' '}
                {backupImportPending.preview.chatsCount} chats ·{' '}
                {backupImportPending.preview.audiosCount} audios ·{' '}
                {backupImportPending.preview.pdfsCount} PDFs ·{' '}
                {backupImportPending.preview.threadsCount} hilos
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              ¿Cómo deseas incorporar este respaldo {dbOnline ? 'en MongoDB y caché local' : 'en tu caché local'}?
            </p>

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                disabled={importingBackup}
                onClick={() => void executeBackupImport('merge')}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {importingBackup && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Combinar con datos existentes</span>
              </button>

              <button
                type="button"
                disabled={importingBackup}
                onClick={() => void executeBackupImport('replace')}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-[#FECACA] bg-white px-4 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50 dark:border-[#7F1D1D] dark:bg-[#1E293B] dark:text-[#F87171] dark:hover:bg-[#450A0A]/50"
              >
                <span>Reemplazar espacio actual</span>
              </button>

              <button
                type="button"
                disabled={importingBackup}
                onClick={() => setBackupImportPending(null)}
                className="rounded-md border border-[#E2E8F0] px-4 py-1.5 text-xs text-[#475569] hover:bg-[#F8FAFC] dark:border-[#334155] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
