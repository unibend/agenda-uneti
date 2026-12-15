import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  authorizedFetch,
  fetchAuthenticatedMediaBlobUrl,
  type AiProviderKind,
} from '../lib/apiClient';
import { CourseDetail, StoredPdfRecord } from '../types/academic';

interface PdfDocumentsViewProps {
  pdfs: StoredPdfRecord[];
  courses: CourseDetail[];
  aiProvider?: AiProviderKind;
  dbConnected?: boolean;
  pendingRegeneration: boolean;
  regenerating: boolean;
  onAddPdf: (pdf: StoredPdfRecord) => Promise<void>;
  onDeletePdf: (id: string) => Promise<void>;
  onRegenerateReport: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Archivo base';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const PdfDocumentsView: React.FC<PdfDocumentsViewProps> = ({
  pdfs,
  courses,
  aiProvider = 'gemini',
  dbConnected = false,
  pendingRegeneration,
  regenerating,
  onAddPdf,
  onDeletePdf,
  onRegenerateReport,
}) => {
  const [courseHint, setCourseHint] = useState<string>('auto');
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedTextIds, setExpandedTextIds] = useState<Record<string, boolean>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const toggleText = (id: string) => {
    setExpandedTextIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleDownloadPdf = async (pdf: StoredPdfRecord) => {
    if (pdf.pdfDataUrl) {
      const a = document.createElement('a');
      a.href = pdf.pdfDataUrl;
      a.download = pdf.filename || `${pdf.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    if (!pdf.gridFsFileId && !pdf.pdfUrl) return;
    setDownloadingId(pdf.id);
    setErrorMsg('');
    try {
      if (pdf.gridFsFileId) {
        const blobUrl = await fetchAuthenticatedMediaBlobUrl(pdf.gridFsFileId);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = pdf.filename || `${pdf.id}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        return;
      }
      if (pdf.pdfUrl) {
        const a = document.createElement('a');
        a.href = pdf.pdfUrl;
        a.download = pdf.filename || `${pdf.id}.pdf`;
        a.target = '_blank';
        a.rel = 'noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo descargar el PDF.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setErrorMsg('');

    try {
      let extractedText = '';
      if (aiProvider === 'openai-compatible') {
        setUploadStage('Extrayendo texto del PDF en el navegador...');
        const { extractTextFromPdfFile } = await import('../lib/pdfExtractor');
        const extracted = await extractTextFromPdfFile(file);
        extractedText = extracted.extractedText.trim();
        if (!extractedText) {
          throw new Error(
            'El PDF no contiene texto seleccionable (puede ser un escaneo). Usa Google AI Studio (Gemini) para leer PDFs escaneados.'
          );
        }
      }

      setUploadStage('Analizando PDF...');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo PDF.'));
        reader.readAsDataURL(file);
      });

      const commaIdx = dataUrl.indexOf(',');
      const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

      const selectedCourseName =
        courseHint === 'auto'
          ? ''
          : courseHint === 'general'
            ? 'General'
            : courses.find((c) => c.id === courseHint)?.name || '';

      const recordId = `pdf-${Date.now()}`;

      const res = await authorizedFetch('/api/analyze-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: recordId,
          base64Data,
          extractedText: extractedText || undefined,
          filename: file.name,
          courseHint: selectedCourseName,
          courseId: courseHint,
          fileSizeBytes: file.size,
          saveToDb: dbConnected,
        }),
      });

      const data = (await res.json()) as {
        pdfAnalysis?: {
          title?: string;
          courseIdGuess?: string;
          courseName?: string;
          summary?: string;
          extractedText?: string;
          keyDeadlines?: string[];
          keyRequirements?: string[];
          discrepancies?: string[];
        };
        pdfRecord?: StoredPdfRecord;
        error?: string;
      };

      if (!res.ok || !data.pdfAnalysis) {
        throw new Error(data.error || 'No se pudo analizar el documento PDF.');
      }

      const analysis = data.pdfAnalysis;
      const resolvedCourseId =
        courseHint !== 'auto' ? courseHint : analysis.courseIdGuess || 'general';
      const resolvedCourseName =
        courseHint !== 'auto'
          ? selectedCourseName || 'General'
          : analysis.courseName || 'General';

      const newRecord: StoredPdfRecord = data.pdfRecord
        ? {
            ...data.pdfRecord,
            pdfDataUrl: data.pdfRecord.gridFsFileId ? undefined : dataUrl,
          }
        : {
            id: recordId,
            courseId: resolvedCourseId,
            courseName: resolvedCourseName,
            filename: file.name,
            title: analysis.title || file.name,
            fileSizeBytes: file.size,
            pdfDataUrl: dataUrl,
            uploadedAt: new Date().toISOString(),
            isSeeded: false,
            summary: analysis.summary || 'Documento PDF procesado.',
            extractedText: analysis.extractedText || extractedText || '',
            keyDeadlines: Array.isArray(analysis.keyDeadlines) ? analysis.keyDeadlines : [],
            keyRequirements: Array.isArray(analysis.keyRequirements)
              ? analysis.keyRequirements
              : [],
            discrepancies: Array.isArray(analysis.discrepancies) ? analysis.discrepancies : [],
          };

      await onAddPdf(newRecord);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al procesar el PDF.');
    } finally {
      setUploading(false);
      setUploadStage('');
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Upload Bar */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              <FileText className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>
                {aiProvider === 'openai-compatible'
                  ? 'Preparación de texto PDF en navegador (OpenAI-compatible)'
                  : 'Ingesta Multimodal Nativa de Documentos PDF (Gemini)'}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">{pdfs.length} documentos</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              Documentos PDF del Curso y Malla Académica
            </h2>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Sube guías, rúbricas o planes de evaluación en PDF para extraer sus fechas y requisitos e incluirlos en tu corpus y en la regeneración de reportes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={courseHint}
              onChange={(e) => setCourseHint(e.target.value)}
              aria-label="Materia asociada al PDF"
              className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
            >
              <option value="auto">Detectar materia automáticamente</option>
              <option value="general">General / Malla UNETI</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]">
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{uploading ? uploadStage || 'Analizando PDF...' : 'Subir archivo PDF'}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                disabled={uploading}
                onChange={handlePdfUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {pendingRegeneration && (
          <div className="mt-4 flex flex-col gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 dark:border-[#1E3A8A] dark:bg-[#172554]/50 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs font-medium text-[#1E40AF] dark:text-[#BFDBFE]">
              Hay cambios recientes en documentos. Regenera el reporte para actualizar entregas, materias y matriz de conflictos.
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

      {/* Stored PDF Cards */}
      {pdfs.length === 0 ? (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
          No hay documentos PDF almacenados. Sube un archivo PDF para comenzar.
        </div>
      ) : (
        <div className="space-y-4">
          {pdfs.map((pdf) => {
            const isExpanded = Boolean(expandedTextIds[pdf.id]);
            const downloadHref = pdf.pdfDataUrl || pdf.pdfUrl;

            return (
              <div
                key={pdf.id}
                className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      <span className="font-semibold text-[#2563EB] dark:text-[#60A5FA]">{pdf.courseName}</span>
                      <span>·</span>
                      <span className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">{pdf.filename}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{formatBytes(pdf.fileSizeBytes)}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {pdf.uploadedAt.slice(0, 10)}
                      </span>
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                      {pdf.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">{pdf.summary}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {downloadHref && (
                      <button
                        type="button"
                        disabled={downloadingId === pdf.id}
                        onClick={() => void handleDownloadPdf(pdf)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:border-[#3B82F6] dark:hover:text-[#60A5FA]"
                      >
                        {downloadingId === pdf.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        <span>{downloadingId === pdf.id ? 'Descargando...' : 'Descargar PDF'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void onDeletePdf(pdf.id)}
                      title="Eliminar documento"
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:border-[#7F1D1D] dark:hover:bg-[#450A0A]/50 dark:hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Eliminar</span>
                    </button>
                  </div>
                </div>

                {/* Extracted Details */}
                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937] lg:grid-cols-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                      Fechas y Ponderaciones Detectadas
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                      {pdf.keyDeadlines.length === 0 ? (
                        <li className="text-[#64748B] dark:text-[#94A3B8]">Sin fechas calendario explícitas.</li>
                      ) : (
                        pdf.keyDeadlines.map((d, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#2563EB] dark:bg-[#60A5FA]" />
                            <span>{d}</span>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>

                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                      Requisitos y Lineamientos Clave
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                      {pdf.keyRequirements.length === 0 ? (
                        <li className="text-[#64748B] dark:text-[#94A3B8]">Sin requisitos adicionales listados.</li>
                      ) : (
                        pdf.keyRequirements.map((r, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#475569] dark:bg-[#94A3B8]" />
                            <span>{r}</span>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </div>

                {pdf.discrepancies.length > 0 && (
                  <div className="mt-3 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/50 dark:text-[#FDE68A]">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706] dark:text-[#FBBF24]" />
                      <span>Discrepancias o alertas identificadas en el PDF</span>
                    </div>
                    <ul className="mt-1 space-y-1">
                      {pdf.discrepancies.map((disc, i) => (
                        <li key={i}>• {disc}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {pdf.extractedText && (
                  <div className="mt-3 border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937]">
                    <button
                      type="button"
                      onClick={() => toggleText(pdf.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isExpanded
                          ? 'Ocultar texto extraído'
                          : 'Ver texto extraído incorporado al corpus'}
                      </span>
                    </button>

                    {isExpanded && (
                      <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-sans text-xs leading-relaxed text-[#334155] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#CBD5E1]">
                        {pdf.extractedText}
                      </pre>
                    )}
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
