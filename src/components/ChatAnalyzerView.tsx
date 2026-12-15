import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileJson,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { authorizedFetch } from '../lib/apiClient';
import { CustomAnalysisResult, StoredChatRecord } from '../types/academic';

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

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function autoMatchChatSlot(
  uploadedName: string,
  uploadedFilename: string,
  chats: StoredChatRecord[]
): string {
  const normName = normalizeText(uploadedName);
  const normFile = normalizeText(uploadedFilename.replace(/\.json$/i, ''));

  for (const chat of chats) {
    const tTitle = normalizeText(chat.telegramTitle);
    const cName = normalizeText(chat.courseName);
    if (normName && (tTitle === normName || cName === normName)) return chat.id;
    if (normName && (tTitle.includes(normName) || normName.includes(tTitle))) return chat.id;
    if (normName && (cName.includes(normName) || normName.includes(cName))) return chat.id;
    if (normFile && normalizeText(chat.filename).includes(normFile)) return chat.id;
  }

  // Keyword heuristics across UNETI subjects
  const combined = `${normName} ${normFile}`;
  if (combined.includes('basededatos') || combined.includes('mongodb')) {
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

function formatTelegramMessages(messages: Array<Record<string, unknown>>): string {
  return messages
    .map((m) => {
      const rawText = m.text;
      const textStr = Array.isArray(rawText)
        ? rawText
            .map((part) =>
              typeof part === 'string'
                ? part
                : String((part as { text?: string })?.text || '')
            )
            .join('')
        : String(rawText || '');
      const fileStr = m.file ? ` [Archivo: ${String(m.file)}]` : '';
      const cleanBody = `${textStr}${fileStr}`.trim();
      if (!cleanBody) return '';
      const dateStr = String(m.date || '').slice(0, 16);
      const sender = String(m.from || m.actor || 'Sistema');
      return `#${String(m.id ?? '')} [${dateStr}] ${sender}: ${cleanBody}`;
    })
    .filter(Boolean)
    .join('\n');
}

export const ChatAnalyzerView: React.FC<ChatAnalyzerViewProps> = ({
  storedChats,
  pendingRegeneration,
  regenerating,
  onReplaceOrAddChat,
  onRegenerateReport,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [pendingUpload, setPendingUpload] = useState<{
    filename: string;
    telegramTitle: string;
    messageCount: number;
    voiceRefsCount: number;
    dateRange: string;
    formattedCorpus: string;
    analysis: CustomAnalysisResult;
  } | null>(null);

  const [targetSlotId, setTargetSlotId] = useState<string>('add-new');

  const handleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMsg('');
    setSavedNotice('');
    setPendingUpload(null);
    setAnalyzing(true);

    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as {
        name?: string;
        messages?: Array<Record<string, unknown>>;
      };

      if (!Array.isArray(parsed.messages)) {
        throw new Error('El archivo JSON no contiene un arreglo válido de mensajes de Telegram.');
      }

      const res = await authorizedFetch('/api/analyze-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatJson: parsed }),
      });

      const data = (await res.json()) as {
        analysis?: CustomAnalysisResult;
        messageCount?: number;
        error?: string;
      };

      if (!res.ok || !data.analysis) {
        throw new Error(data.error || 'No se pudo analizar la exportación de Telegram.');
      }

      const msgs = parsed.messages;
      const firstDate = String(msgs[0]?.date || '').slice(0, 10);
      const lastDate = String(msgs[msgs.length - 1]?.date || '').slice(0, 10);
      const voiceRefs = msgs.filter(
        (m) => typeof m.file === 'string' && m.file.includes('voice_messages')
      ).length;

      const matchedSlot = autoMatchChatSlot(
        parsed.name || data.analysis.courseName || '',
        file.name,
        storedChats
      );

      setTargetSlotId(matchedSlot);
      setPendingUpload({
        filename: file.name,
        telegramTitle: parsed.name || data.analysis.courseName || file.name,
        messageCount: msgs.length,
        voiceRefsCount: voiceRefs,
        dateRange: firstDate && lastDate ? `${firstDate} · ${lastDate}` : 'Sin rango',
        formattedCorpus: formatTelegramMessages(msgs),
        analysis: data.analysis,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Error al leer o analizar el archivo JSON.'
      );
    } finally {
      setAnalyzing(false);
      e.target.value = '';
    }
  };

  const handleConfirmStore = async () => {
    if (!pendingUpload) return;
    setSaving(true);
    setErrorMsg('');

    try {
      const existingTarget = storedChats.find((c) => c.id === targetSlotId);
      const now = new Date().toISOString();

      const newRecord: StoredChatRecord = existingTarget
        ? {
            ...existingTarget,
            telegramTitle: pendingUpload.telegramTitle,
            filename: pendingUpload.filename,
            messageCount: pendingUpload.messageCount,
            voiceRefsCount: pendingUpload.voiceRefsCount,
            dateRange: pendingUpload.dateRange,
            formattedCorpus: pendingUpload.formattedCorpus,
            updatedAt: now,
            isReplaced: true,
            analysis: pendingUpload.analysis,
          }
        : {
            id: `chat-custom-${Date.now()}`,
            courseId: `custom-${Date.now()}`,
            courseCode: 'EXTRA',
            courseName: pendingUpload.analysis.courseName || pendingUpload.telegramTitle,
            telegramTitle: pendingUpload.telegramTitle,
            filename: pendingUpload.filename,
            messageCount: pendingUpload.messageCount,
            voiceRefsCount: pendingUpload.voiceRefsCount,
            dateRange: pendingUpload.dateRange,
            formattedCorpus: pendingUpload.formattedCorpus,
            updatedAt: now,
            isReplaced: false,
            analysis: pendingUpload.analysis,
          };

      await onReplaceOrAddChat(
        existingTarget ? existingTarget.id : newRecord.id,
        newRecord
      );

      setSavedNotice(
        existingTarget
          ? `Se reemplazó "${existingTarget.courseName}" con ${pendingUpload.filename} (${pendingUpload.messageCount} mensajes) en MongoDB y caché local.`
          : `Se agregó "${newRecord.courseName}" (${pendingUpload.messageCount} mensajes) a tu espacio académico.`
      );
      setPendingUpload(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el chat.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Upload & Replace Card */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Actualización y reemplazo en MongoDB y caché local</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Importar o Reemplazar Exportación de Telegram (result.json)
            </h2>
            <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
              Sube un JSON actualizado de Telegram. El sistema detectará automáticamente qué materia existente coincide por nombre (con opción de cambiar el destino manualmente) para sincronizarlo en MongoDB y caché local.
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]">
            {analyzing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            <span>{analyzing ? 'Analizando chat...' : 'Subir JSON de Telegram'}</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleJsonUpload}
              disabled={analyzing}
              className="hidden"
            />
          </label>
        </div>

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

      {/* Replacement Target Confirmation + Extracted Preview */}
      {pendingUpload && (
        <div className="space-y-5 rounded-lg border border-[#BFDBFE] bg-white p-6 dark:border-[#1E3A8A] dark:bg-[#111827]">
          <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937] lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#16A34A] dark:text-[#4ADE80]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Archivo leído: {pendingUpload.filename}</span>
                <span>·</span>
                <span className="font-mono tabular-nums">{pendingUpload.messageCount} mensajes</span>
              </div>
              <h3 className="mt-1 font-display text-xl font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                {pendingUpload.analysis.courseName || pendingUpload.telegramTitle}
              </h3>
              <div className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                Docente: <strong className="text-[#0F172A] dark:text-[#F1F5F9]">{pendingUpload.analysis.professor}</strong> · Horario: {pendingUpload.analysis.schedule}
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                value={targetSlotId}
                onChange={(e) => setTargetSlotId(e.target.value)}
                aria-label="Destino del JSON en tu espacio académico"
                className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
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
                disabled={saving}
                onClick={() => void handleConfirmStore()}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Database className="h-3.5 w-3.5" />
                )}
                <span>
                  {targetSlotId === 'add-new'
                    ? 'Guardar nuevo chat'
                    : 'Confirmar reemplazo'}
                </span>
              </button>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
            {pendingUpload.analysis.summary}
          </p>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              Fechas Límite Detectadas ({pendingUpload.analysis.deadlines.length})
            </h4>
            <div className="mt-2 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#334155]">
              {pendingUpload.analysis.deadlines.length === 0 ? (
                <div className="p-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No se detectaron fechas límite explícitas.
                </div>
              ) : (
                pendingUpload.analysis.deadlines.map((d, idx) => (
                  <div key={idx} className="p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">{d.title}</span>
                      <span className="font-mono font-medium text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                        {d.dueDate} · {d.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[#334155] dark:text-[#CBD5E1]">{d.requirements}</p>
                    <div className="mt-1 text-[#64748B] dark:text-[#94A3B8]">
                      Canal: {d.submissionChannel}
                      {d.sourceMessageIds ? ` · Mensajes: ${d.sourceMessageIds}` : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stored Chats Inventory in IndexedDB */}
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
                  <td className="px-3 py-2.5 text-[#334155] dark:text-[#CBD5E1]">{chat.telegramTitle}</td>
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
