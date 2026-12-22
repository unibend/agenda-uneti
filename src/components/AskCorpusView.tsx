import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CornerDownLeft,
  Edit3,
  HelpCircle,
  History,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  Quote,
  Trash2,
  X,
} from 'lucide-react';
import { authorizedFetch, type AiProviderKind } from '../lib/apiClient';
import {
  getCourseDisplayCode,
  getCourseDisplayName,
} from '../lib/courseDisplay';
import {
  AskChatThread,
  AskCorpusResponse,
  ChatExchange,
  CourseDetail,
  MoodleSnapshotPayload,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';

interface AskCorpusViewProps {
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  courses: CourseDetail[];
  threads: AskChatThread[];
  moodle?: MoodleSnapshotPayload | null;
  aiProvider?: AiProviderKind;
  courseNicknames?: Record<string, string>;
  onSaveThread: (thread: AskChatThread) => Promise<void>;
  onDeleteThread: (id: string) => Promise<void>;
}

interface SourceCheckboxOption {
  id: string;
  label: string;
  sublabel?: string;
}

const STARTER_QUESTIONS = [
  '¿Cuáles son las entregas más próximas y qué canal oficial exige cada materia?',
  '¿Qué requisitos técnicos o reglas de equipos aparecen en los documentos cargados?',
  '¿Existen conflictos de fechas entre las guías PDF, los chats y el aula virtual?',
  '¿Qué lecturas, formularios o actividades aparecen pendientes de aclaración?',
];

export const AskCorpusView: React.FC<AskCorpusViewProps> = ({
  chats,
  audios,
  pdfs,
  courses,
  threads,
  moodle,
  aiProvider = 'gemini',
  courseNicknames,
  onSaveThread,
  onDeleteThread,
}) => {
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    threads[0]?.id || null
  );

  const availableSources = useMemo<SourceCheckboxOption[]>(() => {
    const map = new Map<string, SourceCheckboxOption>();
    for (const c of courses) {
      map.set(c.id, {
        id: c.id,
        label: getCourseDisplayName(c, courseNicknames),
        sublabel: getCourseDisplayCode(c),
      });
    }
    for (const ch of chats) {
      if (!map.has(ch.courseId)) {
        map.set(ch.courseId, {
          id: ch.courseId,
          label: getCourseDisplayName(
            { id: ch.courseId, code: ch.courseCode, name: ch.courseName },
            courseNicknames
          ),
          sublabel: `${ch.messageCount} msgs`,
        });
      }
    }
    map.set('general', {
      id: 'general',
      label: 'Documentos y audios generales',
      sublabel: 'General',
    });
    map.set('moodle', {
      id: 'moodle',
      label: 'Datos académicos UNETI Moodle',
      sublabel: moodle?.courses.length
        ? `${moodle.courses.length} materias`
        : 'Fuente del campus',
    });
    return Array.from(map.values());
  }, [courses, chats, moodle, courseNicknames]);

  const allSourceIds = useMemo(
    () => availableSources.map((s) => s.id),
    [availableSources]
  );

  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>(allSourceIds);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editTitleValue, setEditTitleValue] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const activeMessages: ChatExchange[] = activeThread?.messages || [];

  useEffect(() => {
    if (activeThread) {
      if (
        Array.isArray(activeThread.selectedCourseIds) &&
        activeThread.selectedCourseIds.length > 0
      ) {
        if (activeThread.selectedCourseIds.includes('all')) {
          setSelectedCourseIds(allSourceIds);
        } else {
          setSelectedCourseIds(activeThread.selectedCourseIds);
        }
      } else if (activeThread.courseScope && activeThread.courseScope !== 'all') {
        setSelectedCourseIds([activeThread.courseScope]);
      } else {
        setSelectedCourseIds(allSourceIds);
      }
    } else {
      setSelectedCourseIds((prev) => (prev.length > 0 ? prev : allSourceIds));
    }
  }, [activeThreadId, activeThread, allSourceIds]);

  const isAllSelected =
    allSourceIds.length > 0 &&
    allSourceIds.every((id) => selectedCourseIds.includes(id));

  const selectAllSources = () => {
    setValidationError(null);
    setSelectedCourseIds(allSourceIds);
  };

  const clearAllSources = () => {
    setSelectedCourseIds([]);
    setValidationError(
      'Selecciona al menos una fuente para contextualizar tu consulta.'
    );
  };

  const toggleSourceId = (id: string) => {
    setValidationError(null);
    setSelectedCourseIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const startNewThread = () => {
    setActiveThreadId(null);
    setSelectedCourseIds(allSourceIds);
    setQuestion('');
    setValidationError(null);
  };

  const handleRenameSubmit = async (thread: AskChatThread) => {
    const clean = editTitleValue.trim();
    if (clean) {
      await onSaveThread({
        ...thread,
        title: clean,
        updatedAt: new Date().toISOString(),
      });
    }
    setEditingThreadId(null);
  };

  const handleDelete = async (id: string) => {
    await onDeleteThread(id);
    if (activeThreadId === id) {
      const next = threads.find((t) => t.id !== id);
      setActiveThreadId(next?.id || null);
    }
  };

  const submitQuestion = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    if (selectedCourseIds.length === 0) {
      setValidationError(
        'Selecciona al menos una materia o fuente (checkbox) antes de enviar tu consulta.'
      );
      return;
    }

    setValidationError(null);
    const nowIso = new Date().toISOString();
    const userMsg: ChatExchange = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: nowIso,
    };

    const computedScope = isAllSelected
      ? 'all'
      : selectedCourseIds.length === 1
        ? selectedCourseIds[0]
        : 'multi';

    const baseThread: AskChatThread = activeThread
      ? {
          ...activeThread,
          courseScope: computedScope,
          selectedCourseIds,
          updatedAt: nowIso,
          messages: [...activeThread.messages, userMsg],
        }
      : {
          id: `thread-${Date.now()}`,
          title: trimmed.length > 52 ? `${trimmed.slice(0, 52)}...` : trimmed,
          courseScope: computedScope,
          selectedCourseIds,
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [userMsg],
        };

    setActiveThreadId(baseThread.id);
    await onSaveThread(baseThread);
    setQuestion('');
    setLoading(true);

    const historyPayload = baseThread.messages
      .slice(0, -1)
      .filter((m) => !m.error)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: m.text,
      }));

    try {
      const res = await authorizedFetch('/api/ask-corpus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          courseScope: computedScope,
          selectedCourseIds: isAllSelected ? ['all'] : selectedCourseIds,
          history: historyPayload,
          liveCorpus: {
            chats: chats.map((c) => ({
              courseId: c.courseId,
              courseName: c.courseName,
              telegramTitle: c.telegramTitle,
              filename: c.filename,
              messageCount: c.messageCount,
              formattedCorpus: c.formattedCorpus,
            })),
            audios: audios.map((a) => ({
              id: a.id,
              courseId: a.courseId,
              courseName: a.courseName,
              speaker: a.speaker,
              recordedAt: a.recordedAt,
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
            })),
          },
        }),
      });

      const data = (await res.json()) as Partial<AskCorpusResponse> & { error?: string };

      if (!res.ok || !data.answer) {
        throw new Error(data.error || 'No se pudo consultar el corpus.');
      }

      const assistantMsg: ChatExchange = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.answer,
        groundedStatus: data.groundedStatus || 'grounded',
        citations: data.citations || [],
        searchedCourses: data.searchedCourses || [],
        decisionMeta: data.decisionMeta,
        createdAt: new Date().toISOString(),
      };

      const completedThread: AskChatThread = {
        ...baseThread,
        updatedAt: assistantMsg.createdAt,
        messages: [...baseThread.messages, assistantMsg],
      };

      await onSaveThread(completedThread);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Error consultando el corpus.';
      const errorExchange: ChatExchange = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        text: errMsg,
        error: errMsg,
        createdAt: new Date().toISOString(),
      };
      await onSaveThread({
        ...baseThread,
        updatedAt: errorExchange.createdAt,
        messages: [...baseThread.messages, errorExchange],
      });
    } finally {
      setLoading(false);
      setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 60);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const renderStatusLabel = (status?: 'grounded' | 'partial' | 'not_found') => {
    if (status === 'not_found') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>No encontrado en el corpus</span>
        </span>
      );
    }
    if (status === 'partial') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D97706] dark:text-[#FBBF24]">
          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Información parcial en el corpus</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16A34A] dark:text-[#4ADE80]">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Verificado en el corpus</span>
      </span>
    );
  };

  const totalMessagesCount = chats.reduce((acc, c) => acc + c.messageCount, 0);
  const providerLabel = aiProvider === 'openai-compatible' ? 'OpenAI-compatible' : 'Gemini';

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left History Rail */}
      <aside className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827] lg:col-span-4 xl:col-span-3">
        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3 dark:border-[#1F2937]">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            <History className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            <span>Historial ({threads.length})</span>
          </div>
          <button
            type="button"
            onClick={startNewThread}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Nueva</span>
          </button>
        </div>

        <div className="mt-3 max-h-[540px] space-y-2 overflow-y-auto pr-0.5">
          {threads.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
              Tus consultas se guardarán automáticamente en MongoDB y caché local.
            </p>
          ) : (
            threads.map((t) => {
              const isSelected = t.id === activeThread?.id;
              const isEditing = editingThreadId === t.id;
              return (
                <div
                  key={t.id}
                  className={`rounded-md border p-2.5 transition-colors ${
                    isSelected
                      ? 'border-[#2563EB] bg-[#EFF6FF]/60 dark:border-[#3B82F6] dark:bg-[#172554]/50'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white dark:border-[#334155] dark:bg-[#0F172A] dark:hover:bg-[#1E293B]'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={editTitleValue}
                        onChange={(e) => setEditTitleValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleRenameSubmit(t);
                          if (e.key === 'Escape') setEditingThreadId(null);
                        }}
                        autoFocus
                        className="min-w-0 flex-1 rounded border border-[#2563EB] bg-white px-2 py-1 text-xs text-[#0F172A] focus:outline-none dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSubmit(t)}
                        aria-label="Guardar título"
                        className="rounded p-1 text-[#16A34A] hover:bg-white dark:text-[#4ADE80] dark:hover:bg-[#1E293B]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingThreadId(null)}
                        aria-label="Cancelar"
                        className="rounded p-1 text-[#64748B] hover:bg-white dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveThreadId(t.id)}
                        className="w-full text-left"
                      >
                        <div className="line-clamp-2 text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {t.title}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                          <span>{t.updatedAt.slice(0, 10)}</span>
                          <span>·</span>
                          <span>{Math.ceil(t.messages.length / 2)} turnos</span>
                        </div>
                      </button>
                      <div className="mt-2 flex items-center justify-end gap-1 border-t border-[#E2E8F0]/80 pt-1.5 dark:border-[#1F2937]">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingThreadId(t.id);
                            setEditTitleValue(t.title);
                          }}
                          title="Renombrar conversación"
                          className="rounded p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#334155] dark:hover:text-[#F1F5F9]"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(t.id)}
                          title="Eliminar conversación"
                          className="rounded p-1 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:text-[#94A3B8] dark:hover:bg-[#450A0A]/60 dark:hover:text-[#F87171]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Q&A Thread Workspace */}
      <div className="space-y-5 lg:col-span-8 xl:col-span-9">
        <div className="space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
              <span className="font-medium text-[#2563EB] dark:text-[#60A5FA]">
                Corpus en Vivo ({providerLabel})
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {chats.length} chats ({totalMessagesCount.toLocaleString()} msgs)
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">{audios.length} audios</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{pdfs.length} PDFs</span>
              {moodle && moodle.courses.length > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono tabular-nums">
                    {moodle.courses.length} cursos Moodle
                  </span>
                </>
              )}
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Preguntar a la IA sobre el Corpus
            </h2>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Marca exactamente qué materias, documentos generales o datos de UNETI Moodle deseas incluir en la búsqueda.
            </p>
          </div>

          {/* Multi-Course Checkbox Selector */}
          <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#334155] dark:bg-[#0F172A]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2 dark:border-[#1F2937]">
              <span className="text-xs font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                {selectedCourseIds.length} de {availableSources.length} fuentes seleccionadas
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllSources}
                  className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                    isAllSelected
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172554]/80 dark:text-[#93C5FD]'
                      : 'text-[#2563EB] hover:bg-white dark:text-[#60A5FA] dark:hover:bg-[#1E293B]'
                  }`}
                >
                  Incluir todo
                </button>
                <button
                  type="button"
                  onClick={clearAllSources}
                  className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                    selectedCourseIds.length === 0
                      ? 'bg-[#FEF2F2] text-[#DC2626] dark:bg-[#450A0A]/70 dark:text-[#FCA5A5]'
                      : 'text-[#64748B] hover:bg-white hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  Ninguno
                </button>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {availableSources.map((src) => {
                const checked = selectedCourseIds.includes(src.id);
                return (
                  <label
                    key={src.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                      checked
                        ? 'border-[#2563EB] bg-white text-[#0F172A] dark:border-[#3B82F6] dark:bg-[#1E293B] dark:text-[#F1F5F9]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] hover:bg-white dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSourceId(src.id)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-[#CBD5E1] text-[#2563EB]"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{src.label}</span>
                      {src.sublabel && (
                        <span className="block truncate font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                          {src.sublabel}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>

            {validationError && (
              <div className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{validationError}</span>
              </div>
            )}
          </div>
        </div>

        {/* Starter Prompts when thread is empty */}
        {activeMessages.length === 0 && (
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <MessageSquareText className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>Consultas sugeridas sobre chats, audios, PDFs y Moodle</span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {STARTER_QUESTIONS.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={loading}
                  onClick={() => void submitQuestion(q)}
                  className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-left text-xs leading-relaxed text-[#334155] transition-colors hover:border-[#2563EB] hover:bg-white hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#CBD5E1] dark:hover:border-[#3B82F6] dark:hover:bg-[#1E293B] dark:hover:text-[#F1F5F9]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages Feed */}
        {activeMessages.length > 0 && (
          <div className="space-y-4">
            {activeMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg border p-4 ${
                  msg.role === 'user'
                    ? 'border-[#CBD5E1] bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#0F172A]'
                    : msg.error
                      ? 'border-[#FECACA] bg-[#FEF2F2] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60'
                      : 'border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                      {msg.role === 'user' ? 'Tu pregunta' : 'Respuesta desde el corpus'}
                    </span>
                    {msg.role === 'assistant' && !msg.error && msg.decisionMeta && (
                      <span
                        className="font-mono text-[10px] text-[#64748B] tabular-nums dark:text-[#94A3B8]"
                        title={
                          msg.decisionMeta.used
                            ? `Ranking Decision (${msg.decisionMeta.model || 'gemini-decision-2'}, umbral ${msg.decisionMeta.threshold.toFixed(2)})`
                            : msg.decisionMeta.fallbackReason || 'Todas las fuentes seleccionadas'
                        }
                      >
                        {msg.decisionMeta.used
                          ? `· Decision ${msg.decisionMeta.keptSources}/${msg.decisionMeta.totalSources} fuentes`
                          : '· Sin filtrado previo'}
                      </span>
                    )}
                  </div>
                  {msg.role === 'assistant' && !msg.error && renderStatusLabel(msg.groundedStatus)}
                </div>

                <div
                  className={`mt-2 whitespace-pre-wrap text-sm leading-relaxed ${
                    msg.error ? 'text-[#991B1B] dark:text-[#FCA5A5]' : 'text-[#0F172A] dark:text-[#F1F5F9]'
                  }`}
                >
                  {msg.text}
                </div>

                {msg.citations && msg.citations.length > 0 && (
                  <div className="mt-4 border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937]">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]">
                      <Quote className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                      <span>Fuentes citadas ({msg.citations.length})</span>
                    </div>
                    <div className="mt-2 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-[#F8FAFC] dark:divide-[#1F2937] dark:border-[#334155] dark:bg-[#0F172A]">
                      {msg.citations.map((cit, idx) => (
                        <div key={idx} className="px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                            <span>{cit.courseName}</span>
                            <span className="text-[#94A3B8] dark:text-[#64748B]">·</span>
                            <span className="font-mono text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                              {cit.messageRef}
                            </span>
                          </div>
                          <p className="mt-0.5 italic text-[#475569] dark:text-[#94A3B8]">"{cit.excerpt}"</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {loading && (
          <div className="flex items-center gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-xs font-medium text-[#1E40AF] dark:border-[#1E3A8A] dark:bg-[#172554]/50 dark:text-[#93C5FD]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Consultando fuentes seleccionadas con {providerLabel}...</span>
          </div>
        )}

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-[#E2E8F0] bg-white p-3 dark:border-[#1F2937] dark:bg-[#111827]"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <textarea
              rows={2}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitQuestion(question);
                }
              }}
              placeholder="Escribe tu pregunta sobre fechas, PDFs, audios, chats o Moodle..."
              className="w-full resize-none rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
            />
            <button
              type="submit"
              disabled={loading || !question.trim() || selectedCourseIds.length === 0}
              className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-4 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CornerDownLeft className="h-3.5 w-3.5" />
              )}
              <span>Preguntar</span>
            </button>
          </div>
        </form>

        <div ref={bottomRef} />
      </div>
    </div>
  );
};
