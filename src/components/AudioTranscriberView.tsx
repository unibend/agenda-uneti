import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  authorizedFetch,
  fetchAuthenticatedMediaBlobUrl,
  type SttProviderKind,
} from '../lib/apiClient';
import { CourseDetail, VoiceNoteItem } from '../types/academic';

interface AudioTranscriberViewProps {
  audios: VoiceNoteItem[];
  courses: CourseDetail[];
  sttProvider?: SttProviderKind;
  pendingRegeneration: boolean;
  regenerating: boolean;
  onSaveAudioRecord: (record: VoiceNoteItem) => Promise<void>;
  onDeleteAudioRecord: (id: string) => Promise<void>;
  onRegenerateReport: () => Promise<void>;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const AuthenticatedAudioPlayer: React.FC<{
  audioSrc: string;
  gridFsFileId?: string;
  hasLocalDataUrl?: boolean;
}> = ({ audioSrc, gridFsFileId, hasLocalDataUrl }) => {
  const [resolvedSrc, setResolvedSrc] = useState(audioSrc);
  const [retriedAuth, setRetriedAuth] = useState(false);

  useEffect(() => {
    setResolvedSrc(audioSrc);
    setRetriedAuth(false);
  }, [audioSrc]);

  useEffect(() => {
    return () => {
      if (resolvedSrc.startsWith('blob:')) {
        URL.revokeObjectURL(resolvedSrc);
      }
    };
  }, [resolvedSrc]);

  const handleError = async () => {
    if (retriedAuth || hasLocalDataUrl || !gridFsFileId) return;
    setRetriedAuth(true);
    try {
      const objectUrl = await fetchAuthenticatedMediaBlobUrl(gridFsFileId);
      setResolvedSrc(objectUrl);
    } catch {
      // keep existing src if offline
    }
  };

  return (
    <audio
      controls
      preload="none"
      src={resolvedSrc}
      onError={() => void handleError()}
      className="mt-2 h-9 w-full"
    />
  );
};

export const AudioTranscriberView: React.FC<AudioTranscriberViewProps> = ({
  audios,
  courses,
  sttProvider = 'gemini',
  pendingRegeneration,
  regenerating,
  onSaveAudioRecord,
  onDeleteAudioRecord,
  onRegenerateReport,
}) => {
  const [loadingIds, setLoadingIds] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);

  const [uploadCourseId, setUploadCourseId] = useState<string>(courses[0]?.id || 'general');
  const [uploadSpeaker, setUploadSpeaker] = useState<string>('');
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string>('');

  const transcribeVoiceNote = async (note: VoiceNoteItem) => {
    setLoadingIds((prev) => ({ ...prev, [note.id]: true }));
    setErrorMap((prev) => {
      const next = { ...prev };
      delete next[note.id];
      return next;
    });

    try {
      const payload: Record<string, string | undefined> = {
        audioId: note.id,
        courseName: note.courseName,
        speakerHint: note.speaker,
        fileName: note.filename,
      };

      if (note.audioDataUrl) {
        const commaIdx = note.audioDataUrl.indexOf(',');
        payload.base64Data =
          commaIdx >= 0 ? note.audioDataUrl.slice(commaIdx + 1) : note.audioDataUrl;
        payload.mimeType = note.filename;
      }

      const res = await authorizedFetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        transcript?: string;
        model?: string;
        provider?: string;
        transcribedAt?: string;
        error?: string;
      };

      if (!res.ok || !data.transcript) {
        throw new Error(data.error || 'No se pudo transcribir el audio.');
      }

      const modelLabel =
        data.provider && data.model
          ? `${data.provider}:${data.model}`
          : data.model || sttProvider;

      const updated: VoiceNoteItem = {
        ...note,
        transcript: data.transcript,
        transcriptModel: modelLabel,
        transcribedAt: data.transcribedAt || new Date().toISOString(),
        verifiedSummary: note.isCustom
          ? data.transcript.slice(0, 180) + (data.transcript.length > 180 ? '...' : '')
          : note.verifiedSummary,
      };

      await onSaveAudioRecord(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de transcripción.';
      setErrorMap((prev) => ({ ...prev, [note.id]: msg }));
    } finally {
      setLoadingIds((prev) => ({ ...prev, [note.id]: false }));
    }
  };

  const transcribeAllPending = async () => {
    setBatchRunning(true);
    try {
      for (const note of audios) {
        if (!note.transcript) {
          await transcribeVoiceNote(note);
        }
      }
    } finally {
      setBatchRunning(false);
    }
  };

  const handleCustomAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setCustomError('');
    setCustomLoading(true);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo de audio.'));
        reader.readAsDataURL(file);
      });

      const commaIdx = dataUrl.indexOf(',');
      const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const targetCourse = courses.find((c) => c.id === uploadCourseId);
      const courseName = targetCourse?.name || 'General';
      const speakerName = uploadSpeaker.trim() || targetCourse?.professor || 'Docente / Alumno';

      const res = await authorizedFetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Data,
          mimeType: file.type || file.name,
          fileName: file.name,
          courseName,
          speakerHint: speakerName,
        }),
      });

      const data = (await res.json()) as {
        transcript?: string;
        model?: string;
        provider?: string;
        transcribedAt?: string;
        error?: string;
      };

      if (!res.ok || !data.transcript) {
        throw new Error(data.error || 'Error al transcribir el audio cargado.');
      }

      const nowIso = new Date().toISOString();
      const modelLabel =
        data.provider && data.model
          ? `${data.provider}:${data.model}`
          : data.model || sttProvider;

      const newAudio: VoiceNoteItem = {
        id: `vn-custom-${Date.now()}`,
        courseId: uploadCourseId,
        courseName,
        speaker: speakerName,
        recordedAt: nowIso.slice(0, 16).replace('T', ' '),
        durationSec: 0,
        filename: file.name,
        audioUrl: dataUrl,
        audioDataUrl: dataUrl,
        telegramMsgId: 'Subido por usuario',
        verifiedSummary:
          data.transcript.slice(0, 180) + (data.transcript.length > 180 ? '...' : ''),
        extractedPoints: ['Audio subido e incluido en corpus y regeneración de reportes.'],
        isCustom: true,
        transcript: data.transcript,
        transcriptModel: modelLabel,
        transcribedAt: data.transcribedAt || nowIso,
      };

      await onSaveAudioRecord(newAudio);
      setUploadSpeaker('');
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Error al procesar el archivo.');
    } finally {
      setCustomLoading(false);
      e.target.value = '';
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const transcribedCount = audios.filter((n) => Boolean(n.transcript)).length;
  const sttLabel =
    sttProvider === 'groq'
      ? 'Groq Whisper (whisper-large-v3-turbo)'
      : sttProvider === 'openai-compatible'
        ? 'OpenAI-compatible Audio'
        : 'Google Gemini Multimodal';

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              <Mic className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>Motor STT activo: {sttLabel}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {transcribedCount}/{audios.length} transcritos y guardados
              </span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Notas de Voz Docentes y Audios Subidos ({audios.length})
            </h2>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Los audios subidos aquí se almacenan en MongoDB GridFS + caché local, aparecen en el corpus y cuentan al regenerar los reportes.
            </p>
          </div>

          <button
            type="button"
            disabled={batchRunning || transcribedCount === audios.length}
            onClick={transcribeAllPending}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {batchRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {batchRunning
                ? 'Transcribiendo lote...'
                : transcribedCount === audios.length
                  ? 'Todos transcritos'
                  : 'Transcribir pendientes'}
            </span>
          </button>
        </div>

        {/* Upload New Audio Toolbar */}
        <div className="mt-4 flex flex-col gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937] md:flex-row md:items-center">
          <select
            value={uploadCourseId}
            onChange={(e) => setUploadCourseId(e.target.value)}
            aria-label="Materia del audio nuevo"
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="general">General / Sin materia</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={uploadSpeaker}
            onChange={(e) => setUploadSpeaker(e.target.value)}
            placeholder="Hablante opcional (ej. Prof. Daniel Rivero)"
            className="flex-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
          />

          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]">
            {customLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
            ) : (
              <Upload className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
            )}
            <span>
              {customLoading
                ? 'Transcribiendo y guardando...'
                : 'Subir y persistir audio (.mp3 / .ogg / .wav)'}
            </span>
            <input
              type="file"
              accept="audio/*,.ogg,.mp3,.wav,.m4a"
              disabled={customLoading}
              onChange={handleCustomAudioUpload}
              className="hidden"
            />
          </label>
        </div>

        {customError && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{customError}</span>
          </div>
        )}

        {pendingRegeneration && (
          <div className="mt-3 flex flex-col gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 dark:border-[#1E3A8A] dark:bg-[#172554]/50 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs font-medium text-[#1E40AF] dark:text-[#BFDBFE]">
              Se agregaron o transcribieron audios recientemente. Regenera el reporte para reflejarlos en entregas y conflictos.
            </span>
            <button
              type="button"
              disabled={regenerating}
              onClick={() => void onRegenerateReport()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {regenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{regenerating ? 'Regenerando...' : 'Regenerar Reporte'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Voice Note Cards */}
      {audios.length === 0 ? (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
          No hay notas de voz cargadas todavía. Sube un archivo de audio o importa un respaldo.
        </div>
      ) : (
        <div className="space-y-4">
          {audios.map((note) => {
            const isLoading = Boolean(loadingIds[note.id]);
            const errMsg = errorMap[note.id];
            const audioSrc = note.audioDataUrl || note.audioUrl;

            return (
              <div
                key={note.id}
                className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      <span className="font-semibold text-[#2563EB] dark:text-[#60A5FA]">{note.courseName}</span>
                      <span>·</span>
                      <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{note.speaker}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{note.recordedAt}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        Duración {formatDuration(note.durationSec)}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {note.isCustom ? 'Subido por usuario' : `Msg ${note.telegramMsgId}`}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                      {note.verifiedSummary}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isLoading || batchRunning}
                      onClick={() => void transcribeVoiceNote(note)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:border-[#3B82F6] dark:hover:text-[#60A5FA]"
                    >
                      {isLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                      ) : (
                        <Play className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                      )}
                      <span>
                        {isLoading
                          ? 'Transcribiendo...'
                          : note.transcript
                            ? 'Retranscribir'
                            : 'Transcribir audio'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onDeleteAudioRecord(note.id)}
                      title="Eliminar audio"
                      className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:border-[#7F1D1D] dark:hover:bg-[#450A0A]/50 dark:hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Audio Player + Extracted Key Points */}
                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937] lg:grid-cols-12">
                  <div className="lg:col-span-5">
                    <div className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                      Audio ({note.filename})
                    </div>
                    {audioSrc ? (
                      <AuthenticatedAudioPlayer
                        audioSrc={audioSrc}
                        gridFsFileId={note.gridFsFileId}
                        hasLocalDataUrl={Boolean(note.audioDataUrl)}
                      />
                    ) : (
                      <p className="mt-2 text-xs text-[#94A3B8] dark:text-[#64748B]">
                        Archivo binario no adjunto en este registro.
                      </p>
                    )}
                  </div>

                  <div className="lg:col-span-7">
                    <div className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                      Puntos clave detectados
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                      {note.extractedPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#64748B] dark:bg-[#94A3B8]" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {errMsg && (
                  <div className="mt-3 flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{errMsg}</span>
                  </div>
                )}

                {note.transcript && (
                  <div className="mt-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#334155] dark:bg-[#0F172A]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        Transcripción literal ({note.transcriptModel || sttProvider})
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(note.id, note.transcript || '')}
                        className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                      >
                        {copiedId === note.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === note.id ? 'Copiado' : 'Copiar texto'}</span>
                      </button>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#1E293B] dark:text-[#E2E8F0]">
                      {note.transcript}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
