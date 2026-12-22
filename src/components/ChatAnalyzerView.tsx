import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileJson,
  FolderOpen,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authorizedFetch } from '../lib/apiClient';
import {
  collectDroppedFiles,
  collectInputFiles,
  describeFileAccessError,
  DiscoveredFile,
  FlaggedJsonFile,
  FolderScanSummary,
  scanAndNormalizeFiles,
  StagedValidChat,
} from '../lib/folderDropScanner';
import {
  formatCanonicalMessages,
  type SenderSummary,
} from '../lib/telegramNormalizer';
import {
  computeCourseNameSimilarity,
  inferCourseCodeFromName,
} from '../lib/courseDisplay';
import {
  ChatDecisionMeta,
  CustomAnalysisResult,
  StoredChatRecord,
} from '../types/academic';

interface ChatAnalyzerViewProps {
  storedChats: StoredChatRecord[];
  pendingRegeneration: boolean;
  regenerating: boolean;
  onReplaceOrAddChat: (
    targetChatId: string,
    newRecord: StoredChatRecord
  ) => Promise<void>;
  onRegenerateReport: () => Promise<void>;
}

type QueueStatus = 'pending' | 'analyzing' | 'stopped' | 'ready' | 'error';

interface ChatSelectionStats {
  totalMessages: number;
  selectedMessages: number;
  adminMessagesCount: number;
  dateMessagesCount: number;
  anchoredMessagesCount?: number;
  decisionPromotedCount?: number;
  decisionOmittedCount?: number;
  replyChainAddedCount: number;
  wasTrimmedForBudget: boolean;
}

interface BatchQueueItem {
  id: string;
  filename: string;
  relativePath: string;
  telegramTitle: string;
  sourceFormat: string;
  messageCount: number;
  voiceRefsCount: number;
  serviceEventsCount: number;
  dateRange: string;
  formattedCorpus: string;
  stagedChat: StagedValidChat;
  detectedAdmins: string[];
  availableSenders: SenderSummary[];
  manualAdminNames: string[];
  selectionStats?: ChatSelectionStats;
  decisionScores?: Record<string, number>;
  decisionMeta?: ChatDecisionMeta;
  status: QueueStatus;
  error?: string;
  analysis?: CustomAnalysisResult;
  targetSlotId: string;
  included: boolean;
}

const AI_REQUEST_TIMEOUT_MS = 90000;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function autoMatchChatSlot(
  uploadedName: string,
  uploadedPathOrFile: string,
  chats: StoredChatRecord[]
): string {
  const normName = normalizeText(uploadedName);
  const normFile = normalizeText(uploadedPathOrFile.replace(/\.json$/i, ''));

  for (const chat of chats) {
    const tTitle = normalizeText(chat.telegramTitle);
    const cName = normalizeText(chat.courseName);
    if (normName && (tTitle === normName || cName === normName)) return chat.id;
    if (normName && (tTitle.includes(normName) || normName.includes(tTitle))) return chat.id;
    if (normName && (cName.includes(normName) || normName.includes(cName))) return chat.id;
    if (normFile && normalizeText(chat.filename).includes(normFile)) return chat.id;
    if (
      computeCourseNameSimilarity(uploadedName, chat.courseName) >= 0.7 ||
      computeCourseNameSimilarity(uploadedName, chat.telegramTitle) >= 0.7
    ) {
      return chat.id;
    }
  }

  const combined = `${normName} ${normFile}`;
  if (combined.includes('basededatos') || combined.includes('mongodb') || combined.includes('bdd')) {
    return chats.find((c) => c.courseId === 'base-de-datos-2')?.id || 'add-new';
  }
  if (combined.includes('sistemasoperativos') || combined.startsWith('so')) {
    return chats.find((c) => c.courseId === 'sistemas-operativos')?.id || 'add-new';
  }
  if (combined.includes('pst')) {
    return chats.find((c) => c.courseId === 'pst-3')?.id || 'add-new';
  }
  if (combined.includes('sociocritica')) {
    return chats.find((c) => c.courseId === 'sociocritica-3')?.id || 'add-new';
  }
  if (combined.includes('programacion') || combined.includes('progiii')) {
    return chats.find((c) => c.courseId === 'programacion-3')?.id || 'add-new';
  }

  return 'add-new';
}

function formatSourceLabel(source: string): string {
  if (source === 'telethon') return 'Telethon / MTProto';
  if (source === 'desktop') return 'Telegram Desktop';
  return 'Canónico';
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export const ChatAnalyzerView: React.FC<ChatAnalyzerViewProps> = ({
  storedChats,
  pendingRegeneration,
  regenerating,
  onReplaceOrAddChat,
  onRegenerateReport,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);

  const [savedNotice, setSavedNotice] = useState('');
  const [scanSummaryNote, setScanSummaryNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Gate state when non-chat JSON files or unreadable OS paths are detected
  const [flaggedReview, setFlaggedReview] = useState<FolderScanSummary | null>(null);

  // Active batch queue (analyzing + review before saving)
  const [batchQueue, setBatchQueue] = useState<BatchQueueItem[]>([]);
  const [expandedDeadlines, setExpandedDeadlines] = useState<Record<string, boolean>>({});
  const [expandedAdmins, setExpandedAdmins] = useState<Record<string, boolean>>({});
  const [customAdminDrafts, setCustomAdminDrafts] = useState<Record<string, string>>({});

  const dragCounterRef = useRef(0);
  const userStopRequestedRef = useRef(false);
  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  useEffect(() => {
    return () => {
      userStopRequestedRef.current = true;
      activeAbortControllerRef.current?.abort();
    };
  }, []);

  const resetStagingState = () => {
    userStopRequestedRef.current = true;
    activeAbortControllerRef.current?.abort();
    activeAbortControllerRef.current = null;
    setAnalyzingBatch(false);
    setScanning(false);
    setFlaggedReview(null);
    setBatchQueue([]);
    setExpandedDeadlines({});
    setExpandedAdmins({});
    setCustomAdminDrafts({});
    setScanSummaryNote('');
    setErrorMsg('');
  };

  const handleStopOngoingAnalyses = () => {
    userStopRequestedRef.current = true;
    activeAbortControllerRef.current?.abort(
      new DOMException('Análisis detenido por el usuario.', 'AbortError')
    );
  };

  const runAnalysisForIds = async (
    itemsSource: BatchQueueItem[],
    targetIds: string[]
  ) => {
    const idSet = new Set(targetIds);
    const itemsToProcess = itemsSource.filter((item) => idSet.has(item.id));
    if (itemsToProcess.length === 0) return;

    userStopRequestedRef.current = false;
    setErrorMsg('');
    setSavedNotice('');
    setAnalyzingBatch(true);

    // Reset targeted items to pending before starting loop
    setBatchQueue((prev) =>
      prev.map((q) =>
        idSet.has(q.id) ? { ...q, status: 'pending', error: undefined } : q
      )
    );

    try {
      for (const item of itemsToProcess) {
        if (userStopRequestedRef.current) {
          break;
        }

        setBatchQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'analyzing', error: undefined } : q
          )
        );

        const controller = new AbortController();
        activeAbortControllerRef.current = controller;
        let timedOut = false;
        const timeoutTimer = setTimeout(() => {
          timedOut = true;
          controller.abort(
            new DOMException('Tiempo de espera agotado al analizar el chat.', 'AbortError')
          );
        }, AI_REQUEST_TIMEOUT_MS);

        try {
          const res = await authorizedFetch('/api/analyze-export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              chatJson: item.stagedChat.chat,
              filename: item.filename,
              relativePath: item.relativePath,
              manualAdminNames: item.manualAdminNames,
            }),
          });

          const rawResponseText = await res.text();
          let data: {
            analysis?: CustomAnalysisResult;
            messageCount?: number;
            normalizedChatName?: string;
            detectedAdmins?: string[];
            selectionStats?: ChatSelectionStats;
            decisionScores?: Record<string, number>;
            decisionMeta?: ChatDecisionMeta;
            error?: string;
          } = {};
          try {
            data = JSON.parse(rawResponseText);
          } catch {
            if (!res.ok) {
              throw new Error(
                `El servidor respondió HTTP ${res.status} sin JSON válido.`
              );
            }
          }

          if (!res.ok || !data.analysis) {
            throw new Error(
              data.error || 'No se pudo analizar la exportación de Telegram.'
            );
          }

          const resolvedTitle =
            item.telegramTitle && item.telegramTitle !== 'Chat de Telegram'
              ? item.telegramTitle
              : data.analysis.courseName || data.normalizedChatName || item.filename;

          const refinedSlot = autoMatchChatSlot(
            `${resolvedTitle} ${data.analysis.courseName || ''}`,
            item.relativePath || item.filename,
            storedChats
          );

          setBatchQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'ready',
                    telegramTitle: resolvedTitle,
                    analysis: data.analysis,
                    detectedAdmins:
                      Array.isArray(data.detectedAdmins) && data.detectedAdmins.length > 0
                        ? data.detectedAdmins
                        : q.detectedAdmins,
                    selectionStats: data.selectionStats,
                    decisionScores: data.decisionScores,
                    decisionMeta: data.decisionMeta,
                    formattedCorpus: formatCanonicalMessages(q.stagedChat.chat.messages, {
                      manualAdminNames: q.manualAdminNames,
                    }),
                    targetSlotId: refinedSlot,
                    included: true,
                    error: undefined,
                  }
                : q
            )
          );
        } catch (err) {
          if (userStopRequestedRef.current && isAbortError(err)) {
            // Mark interrupted item + any unstarted items in this run as stopped so user can resume
            setBatchQueue((prev) =>
              prev.map((q) =>
                q.id === item.id || (idSet.has(q.id) && q.status === 'pending')
                  ? { ...q, status: 'stopped', error: undefined }
                  : q
              )
            );
            break;
          }

          const msg = timedOut
            ? 'Tiempo de espera agotado (90 s) al analizar este chat. Puedes reintentarlo.'
            : err instanceof Error
              ? err.message
              : 'Error al analizar el archivo JSON.';

          setBatchQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? { ...q, status: 'error', error: msg, included: false }
                : q
            )
          );
        } finally {
          clearTimeout(timeoutTimer);
          if (activeAbortControllerRef.current === controller) {
            activeAbortControllerRef.current = null;
          }
        }
      }

      if (userStopRequestedRef.current) {
        setBatchQueue((prev) =>
          prev.map((q) =>
            idSet.has(q.id) && (q.status === 'pending' || q.status === 'analyzing')
              ? { ...q, status: 'stopped', error: undefined }
              : q
          )
        );
      }
    } finally {
      activeAbortControllerRef.current = null;
      setAnalyzingBatch(false);
    }
  };

  const analyzeStagedChats = async (stagedChats: StagedValidChat[]) => {
    if (stagedChats.length === 0) return;

    setFlaggedReview(null);
    setErrorMsg('');
    setSavedNotice('');

    const initialQueue: BatchQueueItem[] = stagedChats.map((staged) => ({
      id: staged.id,
      filename: staged.filename,
      relativePath: staged.relativePath,
      telegramTitle: staged.chat.name,
      sourceFormat: staged.chat.sourceFormat,
      messageCount: staged.chat.messages.length,
      voiceRefsCount: staged.chat.voiceRefsCount,
      serviceEventsCount: staged.chat.serviceEventsCount,
      dateRange: staged.chat.dateRange,
      formattedCorpus: formatCanonicalMessages(staged.chat.messages),
      stagedChat: staged,
      detectedAdmins: staged.chat.detectedAdmins || [],
      availableSenders: staged.chat.availableSenders || [],
      manualAdminNames: [],
      status: 'pending',
      targetSlotId: autoMatchChatSlot(
        staged.chat.name,
        staged.relativePath || staged.filename,
        storedChats
      ),
      included: true,
    }));

    setBatchQueue(initialQueue);
    await runAnalysisForIds(
      initialQueue,
      initialQueue.map((q) => q.id)
    );
  };

  const handleRetryItem = async (itemId: string) => {
    if (analyzingBatch) return;
    await runAnalysisForIds(batchQueue, [itemId]);
  };

  const handleRetryAllFailed = async () => {
    if (analyzingBatch) return;
    const failedIds = batchQueue
      .filter((q) => q.status === 'error')
      .map((q) => q.id);
    if (failedIds.length === 0) return;
    await runAnalysisForIds(batchQueue, failedIds);
  };

  const handleResumeStoppedItem = async (itemId: string) => {
    if (analyzingBatch) return;
    await runAnalysisForIds(batchQueue, [itemId]);
  };

  const handleResumeAllStopped = async () => {
    if (analyzingBatch) return;
    const stoppedIds = batchQueue
      .filter((q) => q.status === 'stopped' || q.status === 'pending')
      .map((q) => q.id);
    if (stoppedIds.length === 0) return;
    await runAnalysisForIds(batchQueue, stoppedIds);
  };

  const processDiscoveredFiles = async (
    discovered: DiscoveredFile[],
    readErrors: FlaggedJsonFile[] = []
  ) => {
    if (discovered.length === 0 && readErrors.length === 0) {
      setErrorMsg(
        'No se pudieron leer archivos desde la ubicación seleccionada. En Linux, el navegador suele bloquear carpetas ocultas (que empiezan con ".") o rutas sin permisos; mueve la carpeta a una ubicación normal e inténtalo de nuevo.'
      );
      return;
    }

    setErrorMsg('');
    setSavedNotice('');
    setScanSummaryNote('');
    setFlaggedReview(null);
    setBatchQueue([]);
    setExpandedDeadlines({});
    setScanning(true);

    try {
      const summary = await scanAndNormalizeFiles(discovered, readErrors);

      if (summary.totalJsonFound === 0 && summary.flaggedFiles.length === 0) {
        setErrorMsg(
          `No se encontró ningún archivo .json entre los ${summary.totalFilesScanned} elementos seleccionados.`
        );
        return;
      }

      if (summary.ignoredNonJsonCount > 0) {
        setScanSummaryNote(
          `Se ignoraron ${summary.ignoredNonJsonCount} archivos multimedia o no-JSON al recorrer las carpetas.`
        );
      }

      // Pause and ask the user if any non-chat JSONs or unreadable files/folders were flagged
      if (summary.flaggedFiles.length > 0) {
        setFlaggedReview(summary);
        return;
      }

      await analyzeStagedChats(summary.validChats);
    } catch (err) {
      setErrorMsg(describeFileAccessError(err));
    } finally {
      setScanning(false);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const discovered = collectInputFiles(e.target.files);
      e.target.value = '';
      if (discovered.length === 0) {
        setErrorMsg(
          'El navegador no devolvió ningún archivo legible. Si intentaste subir desde una carpeta oculta (.) en Linux o una ruta sin permisos, cópiala a una carpeta visible e inténtalo nuevamente.'
        );
        return;
      }
      await processDiscoveredFiles(discovered);
    } catch (err) {
      e.target.value = '';
      setScanning(false);
      setAnalyzingBatch(false);
      setErrorMsg(describeFileAccessError(err));
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (scanning || analyzingBatch || savingBatch) return;

    setScanning(true);
    try {
      const { files, readErrors } = await collectDroppedFiles(e.dataTransfer);
      await processDiscoveredFiles(files, readErrors);
    } catch (err) {
      setErrorMsg(describeFileAccessError(err));
    } finally {
      setScanning(false);
    }
  };

  const includedReadyItems = useMemo(
    () => batchQueue.filter((q) => q.status === 'ready' && q.included && q.analysis),
    [batchQueue]
  );

  const duplicateSlotWarnings = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of includedReadyItems) {
      if (item.targetSlotId !== 'add-new') {
        counts.set(item.targetSlotId, (counts.get(item.targetSlotId) || 0) + 1);
      }
    }
    const duplicatedNames: string[] = [];
    counts.forEach((count, slotId) => {
      if (count > 1) {
        const course = storedChats.find((c) => c.id === slotId);
        duplicatedNames.push(course ? course.courseName : slotId);
      }
    });
    return duplicatedNames;
  }, [includedReadyItems, storedChats]);

  const progressStats = useMemo(() => {
    const total = batchQueue.length;
    const completed = batchQueue.filter(
      (q) => q.status === 'ready' || q.status === 'error'
    ).length;
    const readyCount = batchQueue.filter((q) => q.status === 'ready').length;
    const errorCount = batchQueue.filter((q) => q.status === 'error').length;
    const stoppedCount = batchQueue.filter(
      (q) => q.status === 'stopped' || (!analyzingBatch && q.status === 'pending')
    ).length;
    return { total, completed, readyCount, errorCount, stoppedCount };
  }, [batchQueue, analyzingBatch]);

  const handleConfirmBatchSave = async () => {
    if (includedReadyItems.length === 0 || analyzingBatch) return;
    setSavingBatch(true);
    setErrorMsg('');

    try {
      const baseTs = Date.now();
      let savedCount = 0;

      for (let idx = 0; idx < includedReadyItems.length; idx++) {
        const item = includedReadyItems[idx];
        const analysis = item.analysis!;
        const existingTarget = storedChats.find((c) => c.id === item.targetSlotId);
        const now = new Date().toISOString();

        const newRecord: StoredChatRecord = existingTarget
          ? {
              ...existingTarget,
              telegramTitle: item.telegramTitle,
              filename: item.relativePath || item.filename,
              messageCount: item.messageCount,
              voiceRefsCount: item.voiceRefsCount,
              dateRange: item.dateRange,
              formattedCorpus: item.formattedCorpus,
              updatedAt: now,
              isReplaced: true,
              detectedAdmins: item.detectedAdmins,
              manualAdminNames: item.manualAdminNames,
              decisionScores: item.decisionScores,
              decisionMeta: item.decisionMeta,
              analysis,
            }
          : {
              id: `chat-custom-${baseTs}-${idx}`,
              courseId: `custom-${baseTs}-${idx}`,
              courseCode: inferCourseCodeFromName(
                analysis.courseName || item.telegramTitle,
                'MAT'
              ),
              courseName: analysis.courseName || item.telegramTitle,
              telegramTitle: item.telegramTitle,
              filename: item.relativePath || item.filename,
              messageCount: item.messageCount,
              voiceRefsCount: item.voiceRefsCount,
              dateRange: item.dateRange,
              formattedCorpus: item.formattedCorpus,
              updatedAt: now,
              isReplaced: false,
              detectedAdmins: item.detectedAdmins,
              manualAdminNames: item.manualAdminNames,
              decisionScores: item.decisionScores,
              decisionMeta: item.decisionMeta,
              analysis,
            };

        await onReplaceOrAddChat(
          existingTarget ? existingTarget.id : 'add-new',
          newRecord
        );
        savedCount += 1;
      }

      const totalMsgs = includedReadyItems.reduce((acc, i) => acc + i.messageCount, 0);
      setSavedNotice(
        savedCount === 1
          ? `Se guardó "${includedReadyItems[0].analysis?.courseName || includedReadyItems[0].telegramTitle}" (${totalMsgs.toLocaleString()} mensajes) en MongoDB y caché local.`
          : `Se guardaron ${savedCount} chats (${totalMsgs.toLocaleString()} mensajes en total) en MongoDB y caché local.`
      );
      setBatchQueue([]);
      setExpandedDeadlines({});
      setExpandedAdmins({});
      setCustomAdminDrafts({});
      setScanSummaryNote('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el lote de chats.');
    } finally {
      setSavingBatch(false);
    }
  };

  const toggleItemDeadlines = (id: string) => {
    setExpandedDeadlines((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleItemAdmins = (id: string) => {
    setExpandedAdmins((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleManualAdmin = (itemId: string, senderName: string) => {
    setBatchQueue((prev) =>
      prev.map((q) => {
        if (q.id !== itemId) return q;
        const exists = q.manualAdminNames.some(
          (n) => n.toLowerCase() === senderName.toLowerCase()
        );
        const nextManual = exists
          ? q.manualAdminNames.filter((n) => n.toLowerCase() !== senderName.toLowerCase())
          : [...q.manualAdminNames, senderName];
        return {
          ...q,
          manualAdminNames: nextManual,
          formattedCorpus: formatCanonicalMessages(q.stagedChat.chat.messages, {
            manualAdminNames: nextManual,
          }),
        };
      })
    );
  };

  const addCustomManualAdmin = (itemId: string) => {
    const raw = (customAdminDrafts[itemId] || '').trim();
    if (!raw) return;
    setBatchQueue((prev) =>
      prev.map((q) => {
        if (q.id !== itemId) return q;
        if (q.manualAdminNames.some((n) => n.toLowerCase() === raw.toLowerCase())) {
          return q;
        }
        const nextManual = [...q.manualAdminNames, raw];
        return {
          ...q,
          manualAdminNames: nextManual,
          formattedCorpus: formatCanonicalMessages(q.stagedChat.chat.messages, {
            manualAdminNames: nextManual,
          }),
        };
      })
    );
    setCustomAdminDrafts((prev) => ({ ...prev, [itemId]: '' }));
  };

  const updateItemSlot = (id: string, slotId: string) => {
    setBatchQueue((prev) =>
      prev.map((q) => (q.id === id ? { ...q, targetSlotId: slotId } : q))
    );
  };

  const toggleIncludeItem = (id: string) => {
    setBatchQueue((prev) =>
      prev.map((q) => (q.id === id ? { ...q, included: !q.included } : q))
    );
  };

  const isBusy = scanning || analyzingBatch || savingBatch;

  return (
    <div className="space-y-6">
      {/* Upload & Drop Zone Card */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            Importar o Reemplazar Exportaciones de Telegram
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
            Compatible con exportaciones oficiales de Telegram Desktop (result.json) y herramientas MTProto / Telethon (messages.json). Acepta múltiples archivos y carpetas con subcarpetas.
          </p>
        </div>

        {/* Drag-and-Drop Zone */}
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={(e) => void handleDrop(e)}
          className={`mt-4 rounded-lg border border-dashed p-6 transition-colors duration-150 ${
            isDragging
              ? 'border-[#2563EB] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#172554]/40'
              : 'border-[#CBD5E1] bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#0F172A]'
          }`}
        >
          <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-md border border-[#E2E8F0] bg-white p-2 text-[#2563EB] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#60A5FA]">
                {scanning || analyzingBatch ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Upload className="h-5 w-5" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  {scanning
                    ? 'Escaneando carpetas y normalizando archivos JSON...'
                    : analyzingBatch
                      ? `Analizando lote (${progressStats.completed} de ${progressStats.total})...`
                      : isDragging
                        ? 'Suelta aquí los archivos o carpetas de Telegram'
                        : 'Arrastra y suelta uno o varios JSON, o carpetas completas'}
                </p>
                <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Los archivos multimedia dentro de carpetas se omiten automáticamente; los JSON se normalizan en orden cronológico antes de analizar.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Subir JSON(s)</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Subir Carpeta</span>
              </button>

              <input
                ref={filesInputRef}
                type="file"
                multiple
                accept=".json,application/json"
                onChange={(e) => void handleFilesSelected(e)}
                disabled={isBusy}
                className="hidden"
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                onChange={(e) => void handleFilesSelected(e)}
                disabled={isBusy}
                className="hidden"
              />
            </div>
          </div>
        </div>

        {scanSummaryNote && (
          <p className="mt-3 text-xs text-[#64748B] dark:text-[#94A3B8]">{scanSummaryNote}</p>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {savedNotice && (
          <div className="mt-4 flex flex-col gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/60 dark:text-[#86EFAC] sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
            {pendingRegeneration && (
              <button
                type="button"
                disabled={regenerating}
                onClick={() => void onRegenerateReport()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#16A34A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#15803D] disabled:opacity-50"
              >
                {regenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{regenerating ? 'Regenerando...' : 'Regenerar Reporte Ahora'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Flagged Non-Chat JSON or Unreadable File/Folder Gate */}
      {flaggedReview && (
        <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-6 dark:border-[#78350F] dark:bg-[#451A03]/30">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706] dark:text-[#FBBF24]" />
              <div>
                <h3 className="font-display text-base font-bold text-[#92400E] dark:text-[#FDE68A]">
                  Se detectaron {flaggedReview.flaggedFiles.length} archivo(s) o rutas no válidas
                </h3>
                <p className="mt-1 text-xs text-[#B45309] dark:text-[#FCD34D]">
                  {flaggedReview.validChats.length > 0
                    ? `Además se encontraron ${flaggedReview.validChats.length} chat(s) válidos listos para analizar. Puedes omitir los elementos marcados para continuar o cancelar e intentar subir otra selección.`
                    : 'No se encontró ningún historial de chat legible y válido. Revisa los detalles abajo e intenta nuevamente.'}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 max-h-56 divide-y divide-[#FDE68A]/70 overflow-y-auto rounded-md border border-[#FDE68A] bg-white/80 dark:divide-[#78350F]/60 dark:border-[#78350F] dark:bg-[#0F172A]/70">
            {flaggedReview.flaggedFiles.map((f: FlaggedJsonFile) => (
              <div
                key={f.id}
                className="flex flex-col gap-0.5 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <span className="truncate font-mono font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {f.relativePath}
                </span>
                <span className="text-[#B45309] dark:text-[#FCD34D]">{f.reason}</span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetStagingState}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
            >
              <X className="h-3.5 w-3.5" />
              <span>
                {flaggedReview.validChats.length > 0
                  ? 'Cancelar e intentar de nuevo'
                  : 'Intentar de nuevo'}
              </span>
            </button>

            {flaggedReview.validChats.length > 0 && (
              <button
                type="button"
                onClick={() => void analyzeStagedChats(flaggedReview.validChats)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  Omitir no válidos y analizar ({flaggedReview.validChats.length})
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Batch Analysis Progress & Unified Review Queue */}
      {batchQueue.length > 0 && (
        <div className="rounded-lg border border-[#BFDBFE] bg-white p-6 dark:border-[#1E3A8A] dark:bg-[#111827]">
          <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937] lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                {analyzingBatch
                  ? 'Analizando lote de chats con IA'
                  : 'Revisión del lote antes de guardar'}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                <span>
                  {progressStats.completed} de {progressStats.total} procesados
                </span>
                <span aria-hidden="true">·</span>
                <span>{progressStats.readyCount} listos</span>
                {progressStats.stoppedCount > 0 && !analyzingBatch && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#D97706] dark:text-[#FBBF24]">
                      {progressStats.stoppedCount} detenidos
                    </span>
                  </>
                )}
                {progressStats.errorCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#DC2626] dark:text-[#F87171]">
                      {progressStats.errorCount} con error
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {analyzingBatch ? (
                <button
                  type="button"
                  onClick={handleStopOngoingAnalyses}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#FEE2E2] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Detener análisis</span>
                </button>
              ) : (
                <>
                  {progressStats.stoppedCount > 0 && (
                    <button
                      type="button"
                      disabled={savingBatch}
                      onClick={() => void handleResumeAllStopped()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50 dark:border-[#78350F] dark:bg-[#451A03]/60 dark:text-[#FDE68A] dark:hover:bg-[#78350F]/60"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Reanudar detenidos ({progressStats.stoppedCount})</span>
                    </button>
                  )}

                  {progressStats.errorCount > 0 && (
                    <button
                      type="button"
                      disabled={savingBatch}
                      onClick={() => void handleRetryAllFailed()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#FEE2E2] disabled:opacity-50 dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5] dark:hover:bg-[#7F1D1D]/60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reintentar fallidos ({progressStats.errorCount})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={resetStagingState}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Descartar lote</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingBatch || includedReadyItems.length === 0}
                    onClick={() => void handleConfirmBatchSave()}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {savingBatch ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Database className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {savingBatch
                        ? 'Guardando lote...'
                        : includedReadyItems.length === 1
                          ? 'Confirmar y guardar chat'
                          : `Confirmar y guardar lote (${includedReadyItems.length})`}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>

          {duplicateSlotWarnings.length > 0 && (
            <div className="mt-4 flex items-center gap-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/40 dark:text-[#FDE68A]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Varios archivos del lote apuntan a la misma materia ({duplicateSlotWarnings.join(', ')}). Ajusta el destino antes de guardar si no deseas sobrescribir el primero.
              </span>
            </div>
          )}

          <div className="mt-4 divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
            {batchQueue.map((item) => {
              const isExpanded = Boolean(expandedDeadlines[item.id]);
              const deadlines = item.analysis?.deadlines || [];
              const isStopped =
                item.status === 'stopped' || (!analyzingBatch && item.status === 'pending');

              return (
                <div key={item.id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {item.status === 'analyzing' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#2563EB] dark:text-[#60A5FA]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Analizando...
                          </span>
                        )}
                        {analyzingBatch && item.status === 'pending' && (
                          <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">
                            En espera
                          </span>
                        )}
                        {isStopped && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#D97706] dark:text-[#FBBF24]">
                            <PauseCircle className="h-3.5 w-3.5" />
                            Detenido
                          </span>
                        )}
                        {item.status === 'ready' && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#16A34A] dark:text-[#4ADE80]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {item.included ? 'Listo para guardar' : 'Excluido del lote'}
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#DC2626] dark:text-[#F87171]">
                            <AlertCircle className="h-3.5 w-3.5" />
                            Error al analizar
                          </span>
                        )}

                        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#475569]">
                          ·
                        </span>
                        <span className="truncate font-mono text-[#475569] dark:text-[#94A3B8]">
                          {item.relativePath || item.filename}
                        </span>
                        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#475569]">
                          ·
                        </span>
                        <span className="text-[#64748B] dark:text-[#94A3B8]">
                          {formatSourceLabel(item.sourceFormat)}
                        </span>
                        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#475569]">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                          {item.messageCount.toLocaleString()} mensajes
                        </span>
                        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#475569]">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                          {item.dateRange}
                        </span>
                      </div>

                      <h4 className="mt-1.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                        {item.analysis?.courseName || item.telegramTitle}
                      </h4>

                      {/* Unboxed admin & signal metadata + optional manual admin selector */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                        <span>
                          {item.detectedAdmins.length} admin(s) detectado(s)
                        </span>
                        {item.manualAdminNames.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#2563EB] dark:text-[#60A5FA]">
                              +{item.manualAdminNames.length} manual(es)
                            </span>
                          </>
                        )}
                        {item.selectionStats && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {item.selectionStats.selectedMessages} mensajes clave
                              {item.selectionStats.replyChainAddedCount > 0
                                ? ` (+${item.selectionStats.replyChainAddedCount} respuestas raíz)`
                                : ''}
                            </span>
                          </>
                        )}
                        {item.decisionMeta && (
                          <>
                            <span aria-hidden="true">·</span>
                            {item.decisionMeta.used ? (
                              <span
                                className="font-mono text-[11px] text-[#2563EB] tabular-nums dark:text-[#60A5FA]"
                                title={`Modelo ${item.decisionMeta.model || 'gemini-decision-2'} · Umbral ${item.decisionMeta.threshold.toFixed(2)}`}
                              >
                                Decision (≥{item.decisionMeta.threshold.toFixed(2)}): +{item.selectionStats?.decisionPromotedCount ?? item.decisionMeta.promotedCount} promov.
                                {typeof item.selectionStats?.decisionOmittedCount === 'number' &&
                                item.selectionStats.decisionOmittedCount > 0
                                  ? ` · ${item.selectionStats.decisionOmittedCount} omit.`
                                  : ''}
                              </span>
                            ) : (
                              <span
                                className="text-[11px] text-[#64748B] dark:text-[#94A3B8]"
                                title={item.decisionMeta.fallbackReason || 'Filtro clásico aplicado'}
                              >
                                Filtro clásico
                              </span>
                            )}
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => toggleItemAdmins(item.id)}
                          className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                        >
                          <Shield className="h-3 w-3" />
                          <span>
                            {expandedAdmins[item.id] ? 'Ocultar admins' : 'Admins (opcional)'}
                          </span>
                        </button>
                      </div>

                      {expandedAdmins[item.id] && (
                        <div className="mt-2 space-y-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs dark:border-[#334155] dark:bg-[#0F172A]">
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            Los admins detectados automáticamente se priorizan siempre. Marca o agrega nombres adicionales (ej. el docente) y pulsa Reintentar/Reanalizar si ya se procesó.
                          </p>

                          {item.availableSenders.length > 0 && (
                            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                              {item.availableSenders.slice(0, 30).map((sender) => {
                                const isManual = item.manualAdminNames.some(
                                  (n) => n.toLowerCase() === sender.name.toLowerCase()
                                );
                                const checked = sender.isAutoAdmin || isManual;
                                return (
                                  <button
                                    key={`${sender.name}-${sender.fromId || ''}`}
                                    type="button"
                                    disabled={sender.isAutoAdmin || analyzingBatch || savingBatch}
                                    onClick={() => toggleManualAdmin(item.id, sender.name)}
                                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-80 ${
                                      checked
                                        ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#172554]/60 dark:text-[#93C5FD]'
                                        : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                                    }`}
                                  >
                                    <span>{sender.name}</span>
                                    <span className="font-mono text-[10px] opacity-75">
                                      {sender.isAutoAdmin
                                        ? 'auto'
                                        : `${sender.messageCount}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={customAdminDrafts[item.id] || ''}
                              onChange={(e) =>
                                setCustomAdminDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addCustomManualAdmin(item.id);
                                }
                              }}
                              disabled={analyzingBatch || savingBatch}
                              placeholder="Agregar nombre o ID manual (ej. Prof. Pérez)"
                              className="min-w-[200px] flex-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B]"
                            />
                            <button
                              type="button"
                              disabled={analyzingBatch || savingBatch}
                              onClick={() => addCustomManualAdmin(item.id)}
                              className="whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
                            >
                              Agregar
                            </button>
                            {item.status === 'ready' && !analyzingBatch && (
                              <button
                                type="button"
                                disabled={savingBatch}
                                onClick={() => void handleRetryItem(item.id)}
                                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>Reanalizar chat</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {item.status === 'ready' && item.analysis && (
                        <>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8]">
                            <span>
                              Docente:{' '}
                              <strong className="text-[#0F172A] dark:text-[#F1F5F9]">
                                {item.analysis.professor || 'No especificado'}
                              </strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Horario: {item.analysis.schedule || 'No especificado'}</span>
                            {item.analysis.modality && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Modalidad: {item.analysis.modality}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {deadlines.length} fecha(s) límite
                            </span>
                          </div>

                          <p className="mt-2 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                            {item.analysis.summary}
                          </p>

                          {(deadlines.length > 0 ||
                            (item.analysis.gradingWeights && item.analysis.gradingWeights.length > 0) ||
                            item.analysis.teamPolicy ||
                            item.analysis.aiPolicy) && (
                            <button
                              type="button"
                              onClick={() => toggleItemDeadlines(item.id)}
                              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {isExpanded
                                  ? 'Ocultar detalles extraídos'
                                  : `Ver ${deadlines.length} fecha(s) límite y reglas`}
                              </span>
                            </button>
                          )}

                          {isExpanded && (
                            <div className="mt-2 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-[#F8FAFC] dark:divide-[#1F2937] dark:border-[#334155] dark:bg-[#0F172A]">
                              {(item.analysis.teamPolicy ||
                                item.analysis.aiPolicy ||
                                (item.analysis.gradingWeights &&
                                  item.analysis.gradingWeights.length > 0)) && (
                                <div className="space-y-1 p-3 text-xs text-[#334155] dark:text-[#CBD5E1]">
                                  {item.analysis.gradingWeights &&
                                    item.analysis.gradingWeights.length > 0 && (
                                      <div>
                                        <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                                          Evaluación:{' '}
                                        </span>
                                        {item.analysis.gradingWeights
                                          .map((g) => `${g.label} (${g.weight})`)
                                          .join(' · ')}
                                      </div>
                                    )}
                                  {item.analysis.teamPolicy && (
                                    <div>
                                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                                        Equipos:{' '}
                                      </span>
                                      {item.analysis.teamPolicy}
                                    </div>
                                  )}
                                  {item.analysis.aiPolicy && (
                                    <div>
                                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                                        Política de IA:{' '}
                                      </span>
                                      {item.analysis.aiPolicy}
                                    </div>
                                  )}
                                </div>
                              )}
                              {deadlines.map((d, idx) => (
                                <div key={idx} className="p-3 text-xs">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                                      {d.title}
                                    </span>
                                    <span className="font-mono font-medium tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
                                      {d.dueDate} · {d.status}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[#334155] dark:text-[#CBD5E1]">
                                    {d.requirements}
                                  </p>
                                  <div className="mt-1 text-[#64748B] dark:text-[#94A3B8]">
                                    Canal: {d.submissionChannel}
                                    {d.sourceMessageIds ? ` · Mensajes: ${d.sourceMessageIds}` : ''}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}

                      {item.status === 'error' && item.error && (
                        <p className="mt-1.5 text-xs text-[#991B1B] dark:text-[#FCA5A5]">
                          {item.error}
                        </p>
                      )}
                    </div>

                    {/* Row Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {item.status === 'ready' && (
                        <>
                          <select
                            value={item.targetSlotId}
                            disabled={!item.included || savingBatch}
                            onChange={(e) => updateItemSlot(item.id, e.target.value)}
                            aria-label={`Destino para ${item.filename}`}
                            className="max-w-xs rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
                          >
                            {storedChats.map((c) => (
                              <option key={c.id} value={c.id}>
                                Reemplazar: {c.courseName} ({c.messageCount} msgs)
                              </option>
                            ))}
                            <option value="add-new">+ Agregar como materia nueva</option>
                          </select>

                          <button
                            type="button"
                            disabled={savingBatch}
                            onClick={() => toggleIncludeItem(item.id)}
                            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                          >
                            {item.included ? 'Omitir' : 'Incluir'}
                          </button>
                        </>
                      )}

                      {isStopped && !analyzingBatch && (
                        <button
                          type="button"
                          disabled={savingBatch}
                          onClick={() => void handleResumeStoppedItem(item.id)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50 dark:border-[#78350F] dark:bg-[#451A03]/60 dark:text-[#FDE68A] dark:hover:bg-[#78350F]/60"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>Reanudar</span>
                        </button>
                      )}

                      {item.status === 'error' && !analyzingBatch && (
                        <button
                          type="button"
                          disabled={savingBatch}
                          onClick={() => void handleRetryItem(item.id)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Reintentar</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Stored Chats Inventory */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            <Database className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
            <h3>Chats Guardados en tu Espacio ({storedChats.length})</h3>
          </div>
          {pendingRegeneration && (
            <button
              type="button"
              disabled={regenerating}
              onClick={() => void onRegenerateReport()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#2563EB] bg-[#EFF6FF] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-[#3B82F6] dark:bg-[#172554]/60 dark:text-[#93C5FD] dark:hover:bg-[#1E3A8A]/70"
            >
              {regenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{regenerating ? 'Regenerando...' : 'Regenerar Reporte'}</span>
            </button>
          )}
        </div>

        <div className="mt-3 overflow-x-auto rounded-md border border-[#E2E8F0] dark:border-[#334155]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold uppercase tracking-wider text-[#64748B] dark:border-[#1F2937] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                <th className="px-3 py-2.5">Materia</th>
                <th className="px-3 py-2.5">Archivo Activo</th>
                <th className="px-3 py-2.5">Grupo de Telegram</th>
                <th className="px-3 py-2.5 text-right">Mensajes</th>
                <th className="px-3 py-2.5">Rango / Origen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
              {storedChats.map((chat) => (
                <tr key={chat.id}>
                  <td className="px-3 py-2.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                    {chat.courseName}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                    <span className="inline-flex items-center gap-1.5">
                      <FileJson className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                      {chat.filename}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[#334155] dark:text-[#CBD5E1]">
                    {chat.telegramTitle}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono font-medium text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                    {chat.messageCount}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    {chat.dateRange}
                    {chat.isReplaced ? ' · Reemplazado' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
