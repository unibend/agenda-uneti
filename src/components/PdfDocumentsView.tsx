import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  authorizedFetch,
  fetchAuthenticatedMediaBlobUrl,
  type AiProviderKind,
} from '../lib/apiClient';
import {
  collectDroppedFiles,
  collectInputFiles,
  describeFileAccessError,
  DiscoveredFile,
} from '../lib/folderDropScanner';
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

interface SkippedTriageItem {
  id: string;
  filename: string;
  mimeType: string;
  base64Data: string;
  extractedText?: string;
  dataUrl: string;
  fileSizeBytes: number;
  isImg: boolean;
  courseId: string;
  courseHint: string;
  score?: number;
  threshold: number;
  reason: string;
  retrying?: boolean;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const FILE_READ_TIMEOUT_MS = 15000;
const ANALYZE_TIMEOUT_MS = 120000;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Archivo base';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function inferMimeFromFile(file: File): string {
  const lowerType = (file.type || '').toLowerCase().trim();
  if (lowerType === 'application/pdf') return 'application/pdf';
  if (lowerType === 'image/jpg') return 'image/jpeg';
  if (
    lowerType === 'image/png' ||
    lowerType === 'image/jpeg' ||
    lowerType === 'image/webp' ||
    lowerType === 'image/gif'
  ) {
    return lowerType;
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  return 'application/pdf';
}

function isImageFile(file: File): boolean {
  const lowerType = (file.type || '').toLowerCase();
  if (
    lowerType === 'image/png' ||
    lowerType === 'image/jpeg' ||
    lowerType === 'image/jpg' ||
    lowerType === 'image/webp' ||
    lowerType === 'image/gif'
  ) {
    return true;
  }
  return IMAGE_EXT_RE.test(file.name);
}

function isPdfFile(file: File): boolean {
  const lowerType = (file.type || '').toLowerCase();
  if (lowerType === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}

function isSupportedDocumentCandidate(file: File): boolean {
  return isPdfFile(file) || isImageFile(file);
}

function isRecordImage(record: StoredPdfRecord): boolean {
  if (record.pdfDataUrl && record.pdfDataUrl.toLowerCase().startsWith('data:image/')) {
    return true;
  }
  return IMAGE_EXT_RE.test(record.filename || '');
}

function readFileAsDataUrlSafe(file: File, pathHint: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    const timer = setTimeout(() => {
      try {
        reader.abort();
      } catch {
        // ignore abort failure
      }
      reject(
        new Error(
          `Tiempo de espera agotado al leer "${pathHint}". Verifica permisos o muévelo fuera de carpetas ocultas.`
        )
      );
    }, FILE_READ_TIMEOUT_MS);

    reader.onload = () => {
      clearTimeout(timer);
      resolve(String(reader.result || ''));
    };
    reader.onerror = () => {
      clearTimeout(timer);
      reject(new Error(describeFileAccessError(reader.error, pathHint)));
    };
    reader.readAsDataURL(file);
  });
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

const AuthenticatedImagePreview: React.FC<{
  alt: string;
  dataUrl?: string;
  fallbackUrl?: string;
  gridFsFileId?: string;
}> = ({ alt, dataUrl, fallbackUrl, gridFsFileId }) => {
  const [src, setSrc] = useState<string>(dataUrl || '');
  const [loading, setLoading] = useState<boolean>(!dataUrl && Boolean(gridFsFileId));
  const [failed, setFailed] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    let objectUrlToRevoke: string | null = null;

    if (dataUrl) {
      setSrc(dataUrl);
      setLoading(false);
      setFailed(false);
      return;
    }

    if (gridFsFileId) {
      setLoading(true);
      setFailed(false);
      fetchAuthenticatedMediaBlobUrl(gridFsFileId)
        .then((blobUrl) => {
          if (!active) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          objectUrlToRevoke = blobUrl;
          setSrc(blobUrl);
          setLoading(false);
        })
        .catch(() => {
          if (!active) return;
          if (fallbackUrl && !fallbackUrl.startsWith('/api/media/')) {
            setSrc(fallbackUrl);
          } else {
            setFailed(true);
          }
          setLoading(false);
        });
    } else if (fallbackUrl) {
      setSrc(fallbackUrl);
      setLoading(false);
      setFailed(false);
    }

    return () => {
      active = false;
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [dataUrl, fallbackUrl, gridFsFileId]);

  if (loading) {
    return (
      <div className="mt-3 flex h-32 w-48 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#64748B] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8]">
        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
        <span>Cargando vista previa...</span>
      </div>
    );
  }

  if (failed || !src) {
    return null;
  }

  return (
    <div className="mt-3">
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        className="max-h-64 max-w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] object-contain dark:border-[#334155] dark:bg-[#0F172A]"
      />
    </div>
  );
};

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
  const [noticeMsg, setNoticeMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedTextIds, setExpandedTextIds] = useState<Record<string, boolean>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [skippedTriageItems, setSkippedTriageItems] = useState<SkippedTriageItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const dragCounterRef = useRef(0);
  const stopUploadRef = useRef(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      stopUploadRef.current = true;
      uploadAbortRef.current?.abort();
    };
  }, []);

  const toggleText = (id: string) => {
    setExpandedTextIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleDownloadPdf = async (pdf: StoredPdfRecord) => {
    const isImg = isRecordImage(pdf);
    const defaultExt = isImg ? 'png' : 'pdf';
    if (pdf.pdfDataUrl) {
      const a = document.createElement('a');
      a.href = pdf.pdfDataUrl;
      a.download = pdf.filename || `${pdf.id}.${defaultExt}`;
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
        a.download = pdf.filename || `${pdf.id}.${defaultExt}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        return;
      }
      if (pdf.pdfUrl) {
        const a = document.createElement('a');
        a.href = pdf.pdfUrl;
        a.download = pdf.filename || `${pdf.id}.${defaultExt}`;
        a.target = '_blank';
        a.rel = 'noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo descargar el archivo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const processDocumentBatch = async (
    discovered: DiscoveredFile[],
    readErrors: string[] = []
  ) => {
    const validItems = discovered.filter((d) => isSupportedDocumentCandidate(d.file));
    const skippedCount = discovered.length - validItems.length;

    if (validItems.length === 0) {
      if (readErrors.length > 0) {
        setErrorMsg(readErrors.join(' · '));
      } else {
        setErrorMsg(
          'No se encontró ningún archivo PDF ni imagen válida (.pdf, .png, .jpg, .jpeg, .webp, .gif).'
        );
      }
      return;
    }

    stopUploadRef.current = false;
    setUploading(true);
    setErrorMsg('');
    setNoticeMsg('');

    const selectedCourseName =
      courseHint === 'auto'
        ? ''
        : courseHint === 'general'
          ? 'General'
          : courses.find((c) => c.id === courseHint)?.name || '';

    const batchBaseTs = Date.now();
    const failures: string[] = [...readErrors];
    let savedCount = 0;

    try {
      for (let idx = 0; idx < validItems.length; idx++) {
        if (stopUploadRef.current) break;

        const { file, relativePath } = validItems[idx];
        const isImg = isImageFile(file);
        const mimeType = inferMimeFromFile(file);
        const prefix = validItems.length > 1 ? `(${idx + 1}/${validItems.length}) ` : '';

        const controller = new AbortController();
        uploadAbortRef.current = controller;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort(new DOMException('Tiempo de espera agotado.', 'AbortError'));
        }, ANALYZE_TIMEOUT_MS);

        try {
          let extractedText = '';
          if (!isImg && aiProvider === 'openai-compatible') {
            setUploadStage(`${prefix}Extrayendo texto de ${file.name}...`);
            const { extractTextFromPdfFile } = await import('../lib/pdfExtractor');
            const extracted = await extractTextFromPdfFile(file);
            extractedText = extracted.extractedText.trim();
            if (!extractedText) {
              throw new Error(
                'El PDF no contiene texto seleccionable (puede ser un escaneo). Usa Google AI Studio (Gemini) o sube la página como imagen.'
              );
            }
          }

          if (stopUploadRef.current) {
            failures.push(`Lote detenido por el usuario antes de completar "${file.name}".`);
            break;
          }

          setUploadStage(
            `${prefix}${isImg ? 'Analizando imagen' : 'Analizando PDF'} "${file.name}"...`
          );

          const dataUrl = await readFileAsDataUrlSafe(file, relativePath);
          const commaIdx = dataUrl.indexOf(',');
          const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

          const recordId = `pdf-${batchBaseTs}-${idx}`;

          const res = await authorizedFetch('/api/analyze-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              id: recordId,
              base64Data,
              mimeType,
              extractedText: extractedText || undefined,
              filename: file.name,
              courseHint: selectedCourseName,
              courseId: courseHint,
              fileSizeBytes: file.size,
              saveToDb: dbConnected,
            }),
          });

          const rawBody = await res.text();
          let data: {
            triagedSkipped?: boolean;
            reason?: string;
            triageMeta?: {
              used?: boolean;
              model?: string;
              threshold?: number;
              score?: number;
              confidence?: number;
              forced?: boolean;
            };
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
          } = {};
          try {
            data = JSON.parse(rawBody);
          } catch {
            if (!res.ok) {
              throw new Error(`El servidor respondió HTTP ${res.status}.`);
            }
          }

          if (res.ok && data.triagedSkipped) {
            setSkippedTriageItems((prev) => [
              {
                id: recordId,
                filename: file.name,
                mimeType,
                base64Data,
                extractedText: extractedText || undefined,
                dataUrl,
                fileSizeBytes: file.size,
                isImg,
                courseId: courseHint,
                courseHint: selectedCourseName,
                score: data.triageMeta?.score,
                threshold: data.triageMeta?.threshold ?? 0.35,
                reason:
                  data.reason ||
                  'Relevancia académica baja detectada por Decision 2; análisis omitido.',
              },
              ...prev,
            ]);
            continue;
          }

          if (!res.ok || !data.pdfAnalysis) {
            throw new Error(
              data.error ||
                (isImg
                  ? 'No se pudo analizar la imagen.'
                  : 'No se pudo analizar el documento PDF.')
            );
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
                summary:
                  analysis.summary ||
                  (isImg ? 'Imagen académica procesada.' : 'Documento PDF procesado.'),
                extractedText: analysis.extractedText || extractedText || '',
                keyDeadlines: Array.isArray(analysis.keyDeadlines)
                  ? analysis.keyDeadlines
                  : [],
                keyRequirements: Array.isArray(analysis.keyRequirements)
                  ? analysis.keyRequirements
                  : [],
                discrepancies: Array.isArray(analysis.discrepancies)
                  ? analysis.discrepancies
                  : [],
              };

          await onAddPdf(newRecord);
          savedCount += 1;
        } catch (err) {
          if (stopUploadRef.current && isAbortError(err)) {
            failures.push(`Lote detenido por el usuario antes de completar "${file.name}".`);
            break;
          }
          const msg = timedOut
            ? 'Tiempo de espera agotado al analizar (120 s).'
            : err instanceof Error
              ? err.message
              : 'Error al procesar el archivo.';
          failures.push(`${file.name}: ${msg}`);
        } finally {
          clearTimeout(timer);
          if (uploadAbortRef.current === controller) {
            uploadAbortRef.current = null;
          }
        }
      }

      if (savedCount > 0) {
        const skippedNote =
          skippedCount > 0 ? ` (${skippedCount} archivos de otro tipo omitidos)` : '';
        setNoticeMsg(
          savedCount === 1
            ? `Archivo analizado y guardado correctamente.${skippedNote}`
            : `Se analizaron y guardaron ${savedCount} de ${validItems.length} archivos.${skippedNote}`
        );
      }

      if (failures.length > 0) {
        setErrorMsg(failures.join(' · '));
      }
    } finally {
      uploadAbortRef.current = null;
      setUploading(false);
      setUploadStage('');
    }
  };

  const handleForceAnalyzeSkipped = async (item: SkippedTriageItem) => {
    setErrorMsg('');
    setNoticeMsg('');
    setSkippedTriageItems((prev) =>
      prev.map((s) => (s.id === item.id ? { ...s, retrying: true } : s))
    );
    try {
      const res = await authorizedFetch('/api/analyze-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          base64Data: item.base64Data,
          mimeType: item.mimeType,
          extractedText: item.extractedText,
          filename: item.filename,
          courseHint: item.courseHint,
          courseId: item.courseId,
          fileSizeBytes: item.fileSizeBytes,
          saveToDb: dbConnected,
          forceAnalyze: true,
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
        throw new Error(data.error || 'No se pudo forzar el análisis del archivo.');
      }

      const analysis = data.pdfAnalysis;
      const newRecord: StoredPdfRecord = data.pdfRecord
        ? {
            ...data.pdfRecord,
            pdfDataUrl: data.pdfRecord.gridFsFileId ? undefined : item.dataUrl,
          }
        : {
            id: item.id,
            courseId:
              item.courseId !== 'auto' ? item.courseId : analysis.courseIdGuess || 'general',
            courseName:
              item.courseId !== 'auto'
                ? item.courseHint || 'General'
                : analysis.courseName || 'General',
            filename: item.filename,
            title: analysis.title || item.filename,
            fileSizeBytes: item.fileSizeBytes,
            pdfDataUrl: item.dataUrl,
            uploadedAt: new Date().toISOString(),
            isSeeded: false,
            summary:
              analysis.summary ||
              (item.isImg ? 'Imagen académica procesada.' : 'Documento PDF procesado.'),
            extractedText: analysis.extractedText || item.extractedText || '',
            keyDeadlines: Array.isArray(analysis.keyDeadlines) ? analysis.keyDeadlines : [],
            keyRequirements: Array.isArray(analysis.keyRequirements)
              ? analysis.keyRequirements
              : [],
            discrepancies: Array.isArray(analysis.discrepancies) ? analysis.discrepancies : [],
          };

      await onAddPdf(newRecord);
      setSkippedTriageItems((prev) => prev.filter((s) => s.id !== item.id));
      setNoticeMsg(`"${item.filename}" analizado y guardado tras anulación manual.`);
    } catch (err) {
      setSkippedTriageItems((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, retrying: false } : s))
      );
      setErrorMsg(
        err instanceof Error ? err.message : 'Error al forzar el análisis del archivo.'
      );
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const discovered = collectInputFiles(e.target.files);
      e.target.value = '';
      if (discovered.length === 0) return;
      await processDocumentBatch(discovered);
    } catch (err) {
      e.target.value = '';
      setErrorMsg(describeFileAccessError(err));
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (uploading) return;

    setErrorMsg('');
    setNoticeMsg('');
    try {
      const { files, readErrors } = await collectDroppedFiles(e.dataTransfer);
      if (files.length === 0 && readErrors.length === 0) {
        setErrorMsg(
          'No se pudieron leer archivos desde esa ruta (si es una carpeta oculta con "." en Linux, muévela a una carpeta normal).'
        );
        return;
      }
      await processDocumentBatch(
        files,
        readErrors.map((r) => `${r.relativePath}: ${r.reason}`)
      );
    } catch (err) {
      setErrorMsg(describeFileAccessError(err));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Upload Bar */}
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragCounterRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
          if (dragCounterRef.current === 0) setIsDragging(false);
        }}
        onDrop={(e) => void handleDrop(e)}
        className={`rounded-lg border p-5 transition-colors duration-150 ${
          isDragging
            ? 'border-[#2563EB] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#172554]/40'
            : 'border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]'
        }`}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              <FileText className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>
                {aiProvider === 'openai-compatible'
                  ? 'Texto PDF en navegador + Imágenes con visión (OpenAI-compatible)'
                  : 'Ingesta Multimodal Nativa de PDFs e Imágenes (Gemini)'}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">{pdfs.length} documentos</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              PDFs e Imágenes del Curso y Malla Académica
            </h2>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
              Sube o arrastra uno o varios archivos PDF o imágenes (.png, .jpg, .webp, .gif) con guías, rúbricas, horarios o capturas para extraer fechas, texto y requisitos.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={courseHint}
              onChange={(e) => setCourseHint(e.target.value)}
              disabled={uploading}
              aria-label="Materia asociada al documento o imagen"
              className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
            >
              <option value="auto">Detectar materia automáticamente</option>
              <option value="general">General / Malla UNETI</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <label
              className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white transition-colors ${
                uploading
                  ? 'cursor-not-allowed opacity-75'
                  : 'cursor-pointer hover:bg-[#1D4ED8]'
              }`}
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{uploading ? uploadStage || 'Analizando lote...' : 'Subir PDF(s) o Imágenes'}</span>
              <input
                type="file"
                multiple
                accept=".pdf,application/pdf,image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
                disabled={uploading}
                onChange={(e) => void handlePdfUpload(e)}
                className="hidden"
              />
            </label>

            {uploading && (
              <button
                type="button"
                onClick={() => {
                  stopUploadRef.current = true;
                  uploadAbortRef.current?.abort();
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#FEE2E2] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Detener</span>
              </button>
            )}
          </div>
        </div>

        {noticeMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/60 dark:text-[#86EFAC]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {pendingRegeneration && (
          <div className="mt-4 flex flex-col gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 dark:border-[#1E3A8A] dark:bg-[#172554]/50 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs font-medium text-[#1E40AF] dark:text-[#BFDBFE]">
              Hay cambios recientes en documentos o imágenes. Regenera el reporte para actualizar entregas, materias y matriz de conflictos.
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

      {/* Skipped-by-triage files with one-click override */}
      {skippedTriageItems.length > 0 && (
        <div className="space-y-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 dark:border-[#78350F] dark:bg-[#451A03]/30">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#92400E] dark:text-[#FDE68A]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706] dark:text-[#FBBF24]" />
            <span>
              {skippedTriageItems.length} archivo(s) omitido(s) por baja relevancia (triaje Decision 2)
            </span>
          </div>
          <div className="space-y-2">
            {skippedTriageItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-2.5 rounded-md border border-[#FCD34D]/60 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-[#78350F] dark:bg-[#111827]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="truncate font-mono font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      {item.filename}
                    </span>
                    {typeof item.score === 'number' && (
                      <span className="font-mono text-[11px] text-[#B45309] tabular-nums dark:text-[#FBBF24]">
                        Relevancia: {Math.round(item.score * 100)}% (umbral{' '}
                        {Math.round(item.threshold * 100)}%)
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {item.reason}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(item.retrying)}
                    onClick={() => void handleForceAnalyzeSkipped(item)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {item.retrying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Analizar de todos modos</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(item.retrying)}
                    onClick={() =>
                      setSkippedTriageItems((prev) => prev.filter((s) => s.id !== item.id))
                    }
                    className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8]"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Stored PDF & Image Cards */}
      {pdfs.length === 0 ? (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
          No hay documentos PDF ni imágenes almacenadas. Sube o arrastra uno o varios archivos para comenzar.
        </div>
      ) : (
        <div className="space-y-4">
          {pdfs.map((pdf) => {
            const isExpanded = Boolean(expandedTextIds[pdf.id]);
            const isImg = isRecordImage(pdf);
            const downloadHref = pdf.pdfDataUrl || pdf.pdfUrl || pdf.gridFsFileId;

            return (
              <div
                key={pdf.id}
                className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                        {isImg ? (
                          <ImageIcon className="h-3.5 w-3.5" />
                        ) : (
                          <FileText className="h-3.5 w-3.5" />
                        )}
                        <span>{pdf.courseName}</span>
                      </span>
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

                    {isImg && (
                      <AuthenticatedImagePreview
                        alt={pdf.title || pdf.filename}
                        dataUrl={pdf.pdfDataUrl}
                        fallbackUrl={pdf.pdfUrl}
                        gridFsFileId={pdf.gridFsFileId}
                      />
                    )}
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
                        <span>
                          {downloadingId === pdf.id
                            ? 'Descargando...'
                            : isImg
                              ? 'Descargar imagen'
                              : 'Descargar PDF'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void onDeletePdf(pdf.id)}
                      title="Eliminar documento o imagen"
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
                      <span>Discrepancias o alertas identificadas</span>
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
