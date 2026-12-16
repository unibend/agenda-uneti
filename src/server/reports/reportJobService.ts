import { Type, type Schema } from '@google/genai';
import crypto from 'node:crypto';
import type {
  AcademicReportState,
  CourseDetail,
  ReportJobSummary,
  StoredChatRecord,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../../types/academic.ts';
import { createEmptyReportState } from '../../data/academicReportData.ts';
import {
  computeExecutionPlanModels,
  formatFriendlyAiError,
  generateStructuredJson,
  resolveUserAiRuntime,
} from '../ai/aiProviderService.ts';
import { isDbConnected } from '../db/mongo.ts';
import {
  getLatestReportJobForUser,
  loadUserCorpusForAi,
  saveUserReportState,
  upsertReportJob,
} from '../db/repository.ts';

export interface RegenerateReportInputBody {
  chats?: StoredChatRecord[];
  audios?: VoiceNoteItem[];
  pdfs?: StoredPdfRecord[];
  currentCourses?: Array<Record<string, unknown>>;
  referenceDate?: string;
}

interface RegeneratedPayload {
  executiveSummary?: string;
  deadlines?: AcademicReportState['deadlines'];
  courses?: AcademicReportState['courses'];
  discrepancies?: AcademicReportState['discrepancies'];
  missingArtifacts?: AcademicReportState['missingArtifacts'];
}

interface MemoryJobEntry {
  job: ReportJobSummary;
  reportState?: AcademicReportState;
  regenerated?: RegeneratedPayload;
}

const memoryJobsByUser = new Map<string, MemoryJobEntry>();
const memoryJobsById = new Map<string, MemoryJobEntry>();
const activeJobPromises = new Map<string, Promise<void>>();

const REPORT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    executiveSummary: { type: Type.STRING },
    deadlines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          courseId: { type: Type.STRING },
          courseCode: { type: Type.STRING },
          courseName: { type: Type.STRING },
          title: { type: Type.STRING },
          dueDate: { type: Type.STRING },
          displayDate: { type: Type.STRING },
          severity: { type: Type.STRING },
          submissionChannel: { type: Type.STRING },
          modality: { type: Type.STRING },
          weight: { type: Type.STRING },
          requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
          discrepancyNote: { type: Type.STRING },
          sourceMessages: { type: Type.STRING },
        },
        required: [
          'id',
          'courseId',
          'courseCode',
          'courseName',
          'title',
          'dueDate',
          'displayDate',
          'severity',
          'submissionChannel',
          'modality',
          'requirements',
          'sourceMessages',
        ],
      },
    },
    courses: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          code: { type: Type.STRING },
          name: { type: Type.STRING },
          telegramTitle: { type: Type.STRING },
          exportFile: { type: Type.STRING },
          messageCount: { type: Type.INTEGER },
          dateRange: { type: Type.STRING },
          professor: { type: Type.STRING },
          schedule: { type: Type.STRING },
          scheduleChangeNote: { type: Type.STRING },
          modality: { type: Type.STRING },
          gradingWeights: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                weight: { type: Type.STRING },
              },
              required: ['label', 'weight'],
            },
          },
          teamPolicy: { type: Type.STRING },
          submissionChannels: { type: Type.ARRAY, items: { type: Type.STRING } },
          aiPolicy: { type: Type.STRING },
          projectRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
          technicalDeliverables: { type: Type.ARRAY, items: { type: Type.STRING } },
          openQuestionsAndRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
          unexportedReferences: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'id',
          'code',
          'name',
          'telegramTitle',
          'exportFile',
          'messageCount',
          'dateRange',
          'professor',
          'schedule',
          'modality',
          'gradingWeights',
          'teamPolicy',
          'submissionChannels',
          'aiPolicy',
          'projectRequirements',
          'technicalDeliverables',
          'openQuestionsAndRisks',
          'unexportedReferences',
        ],
      },
    },
    discrepancies: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          courseId: { type: Type.STRING },
          courseName: { type: Type.STRING },
          severity: { type: Type.STRING },
          title: { type: Type.STRING },
          conflictDetail: { type: Type.STRING },
          evidenceMessages: { type: Type.STRING },
          recommendedAction: { type: Type.STRING },
        },
        required: [
          'id',
          'courseId',
          'courseName',
          'severity',
          'title',
          'conflictDetail',
          'evidenceMessages',
          'recommendedAction',
        ],
      },
    },
    missingArtifacts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          courseName: { type: Type.STRING },
          artifactName: { type: Type.STRING },
          artifactType: { type: Type.STRING },
          context: { type: Type.STRING },
          sourceMessage: { type: Type.STRING },
        },
        required: [
          'courseName',
          'artifactName',
          'artifactType',
          'context',
          'sourceMessage',
        ],
      },
    },
  },
  required: [
    'executiveSummary',
    'deadlines',
    'courses',
    'discrepancies',
    'missingArtifacts',
  ],
};

async function persistJobState(
  uid: string,
  job: ReportJobSummary,
  extra?: { reportState?: AcademicReportState; regenerated?: RegeneratedPayload }
) {
  const entry: MemoryJobEntry = {
    job,
    reportState: extra?.reportState ?? memoryJobsById.get(job.jobId)?.reportState,
    regenerated: extra?.regenerated ?? memoryJobsById.get(job.jobId)?.regenerated,
  };
  memoryJobsByUser.set(uid, entry);
  memoryJobsById.set(job.jobId, entry);

  if (isDbConnected()) {
    await upsertReportJob(uid, job).catch((err) => {
      console.warn('[report_jobs] No se pudo guardar estado del job en MongoDB:', err);
    });
  }
}

async function resolveCorpusAndGenerate(params: {
  uid: string;
  body: RegenerateReportInputBody;
  onProgress?: (info: {
    attempt: number;
    maxAttempts: number;
    model: string;
    provider: 'gemini' | 'openai-compatible';
    stage: string;
  }) => void | Promise<void>;
}): Promise<{
  regenerated: RegeneratedPayload;
  nextReportState: AcademicReportState;
  model: string;
  provider: 'gemini' | 'openai-compatible';
  generatedAt: string;
}> {
  const { uid, body } = params;
  const dbData = isDbConnected() ? await loadUserCorpusForAi(uid) : null;
  const chats = dbData && dbData.chats.length > 0 ? dbData.chats : body.chats || [];
  const audios = dbData && dbData.audios.length > 0 ? dbData.audios : body.audios || [];
  const pdfs = dbData && dbData.pdfs.length > 0 ? dbData.pdfs : body.pdfs || [];
  const moodle = dbData?.moodle;
  const hasMoodle = Boolean(
    moodle &&
      (moodle.courses.length > 0 || moodle.events.length > 0 || moodle.grades.length > 0)
  );

  if (chats.length === 0 && audios.length === 0 && pdfs.length === 0 && !hasMoodle) {
    throw new Error(
      'Agrega al menos un chat, audio, PDF/imagen o sincroniza UNETI Moodle antes de regenerar el reporte.'
    );
  }

  const referenceDate = body.referenceDate || new Date().toISOString().slice(0, 10);

  // Bound total prompt budget to prevent 503 timeouts on large multi-chat workspaces
  const perChatRawLimit = Math.max(7000, Math.min(20000, Math.floor(72000 / Math.max(1, chats.length))));
  const chatDigest = chats
    .map((c) => {
      const analysisBlock = c.analysis
        ? [
            `Resumen previo: ${c.analysis.summary || 'N/A'}`,
            c.analysis.professor ? `Docente: ${c.analysis.professor}` : '',
            c.analysis.schedule ? `Horario: ${c.analysis.schedule}` : '',
            c.analysis.deadlines?.length
              ? `Entregas detectadas: ${c.analysis.deadlines
                  .map((d) => `${d.title} (${d.dueDate} · ${d.status} · ${d.submissionChannel})`)
                  .join('; ')}`
              : '',
            c.analysis.projectRequirements?.length
              ? `Requisitos: ${c.analysis.projectRequirements.slice(0, 8).join('; ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : '';

      const tail = (c.formattedCorpus || '').slice(-perChatRawLimit);
      return [
        `=== CHAT: ${c.courseName} (id=${c.courseId}, code=${c.courseCode}, archivo=${c.filename}, msgs=${c.messageCount}, rango=${c.dateRange}) ===`,
        analysisBlock,
        tail,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');

  const perAudioLimit = Math.max(1500, Math.min(4000, Math.floor(20000 / Math.max(1, audios.length))));
  const audioDigest = audios
    .map(
      (a) =>
        `- [${a.courseName} | ${a.speaker} | ${a.recordedAt} | ${a.filename}]: Resumen: ${a.verifiedSummary}. Puntos: ${(a.extractedPoints || []).join('; ')}.${a.transcript ? ` Transcripción: ${a.transcript.slice(0, perAudioLimit)}` : ''}`
    )
    .join('\n');

  const perPdfLimit = Math.max(2000, Math.min(5500, Math.floor(28000 / Math.max(1, pdfs.length))));
  const pdfDigest = pdfs
    .map(
      (p) =>
        `=== DOCUMENTO/IMAGEN: ${p.title} (${p.filename}, materia=${p.courseName}, courseId=${p.courseId}) ===\nResumen: ${p.summary}\nFechas clave: ${(p.keyDeadlines || []).join(' | ')}\nRequisitos: ${(p.keyRequirements || []).join(' | ')}\nDiscrepancias: ${(p.discrepancies || []).join(' | ')}\nContenido: ${(p.extractedText || '').slice(0, perPdfLimit)}`
    )
    .join('\n\n');

  const moodleDigest = hasMoodle
    ? [
        '=== DATOS OFICIALES DE UNETI MOODLE ===',
        `Cursos inscritos (${moodle!.courses.length}): ${moodle!.courses
          .map(
            (c) =>
              `${c.fullname} [${c.shortname}]${c.channelUrl ? ` (Canal ${c.channelPlatform}: ${c.channelUrl})` : ''}`
          )
          .join(' | ')}`,
        `Eventos y tareas (${moodle!.events.length}):\n${moodle!.events
          .map(
            (ev) =>
              `- [${ev.courseName}] ${ev.title} | Tipo=${ev.eventType} | Estado=${ev.status}/${ev.submissionStatus} | Fecha=${ev.dueAt ? new Date(ev.dueAt * 1000).toISOString().slice(0, 16) : 'Sin fecha'}`
          )
          .join('\n')}`,
        `Calificaciones (${moodle!.grades.length}):\n${moodle!.grades
          .map(
            (g) =>
              `- [${g.courseName}] ${g.assignmentName}: ${g.grade !== null ? `${g.grade}/${g.maxGrade ?? 20}` : 'Sin calificar'}`
          )
          .join('\n')}`,
      ].join('\n\n')
    : '';

  const currentCourses =
    dbData && dbData.reportState.courses.length > 0
      ? dbData.reportState.courses
      : (body.currentCourses as unknown as CourseDetail[] | undefined) || [];

  const courseSkeleton = JSON.stringify(
    currentCourses.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      telegramTitle: c.telegramTitle,
      exportFile: c.exportFile,
      messageCount: c.messageCount,
      dateRange: c.dateRange,
    }))
  );

  const prompt = `Eres un auditor académico de precisión para UNETI. Fecha de corte actual: ${referenceDate}.
Debes REGENERAR por completo el modelo consolidado del dashboard y el informe ejecutivo sintetizando TODAS las fuentes vigentes entregadas abajo:
1. Chats de Telegram almacenados.
2. Notas de voz y sus transcripciones.
3. Documentos PDF e imágenes cargadas.
4. Datos oficiales sincronizados desde UNETI Moodle (cursos, calificaciones y entregas).

Reglas críticas:
- Usa los courseId exactos existentes cuando aplique (${courseSkeleton}) o crea ids consistentes tipo slug para nuevas materias detectadas.
- Detecta explícitamente conflictos entre plataformas (Moodle vs Telegram vs PDFs/imágenes).
- Mantén "severity" de deadlines estrictamente en uno de: "critical", "upcoming", "postponed", "ongoing", "unconfirmed".
- Mantén "severity" de discrepancies estrictamente en uno de: "high", "medium", "low".
- Responde íntegramente en español claro y profesional.

FUENTES DE CHATS:
${chatDigest || '(Sin chats)'}

NOTAS DE VOZ Y TRANSCRIPCIONES (${audios.length} totales):
${audioDigest || '(Sin audios)'}

DOCUMENTOS PDF E IMÁGENES ANALIZADAS (${pdfs.length} totales):
${pdfDigest || '(Sin documentos)'}

${moodleDigest}`;

  const aiResponse = await generateStructuredJson<RegeneratedPayload>({
    uid,
    prompt,
    geminiSchema: REPORT_SCHEMA,
    thinkingDepth: 'medium',
    attemptTimeoutMs: 85_000,
    onProgress: params.onProgress,
    jsonShapeHint:
      '{"executiveSummary": string, "deadlines": [...], "courses": [...], "discrepancies": [...], "missingArtifacts": [...]}',
  });

  const regenerated = aiResponse.data;
  const generatedAt = new Date().toISOString();

  const prevReport = dbData?.reportState || createEmptyReportState();
  const nextMissing = Array.isArray(regenerated.missingArtifacts)
    ? regenerated.missingArtifacts
    : prevReport.missingArtifacts;
  const totalMessages = chats.reduce((acc, c) => acc + (c.messageCount || 0), 0);
  const totalVoiceRefs = chats.reduce((acc, c) => acc + (c.voiceRefsCount || 0), 0);
  const seededAudioCount = audios.filter((a) => !a.isCustom).length;

  const nextReportState: AcademicReportState = {
    version: (prevReport.version || 1) + 1,
    generatedAt,
    generatedBy: 'gemini-regenerated',
    executiveSummary: regenerated.executiveSummary || prevReport.executiveSummary,
    auditStats: {
      totalChatsAnalyzed: chats.length,
      totalMessagesProcessed: totalMessages,
      totalVoiceFilesAvailable: audios.length,
      totalPdfDocuments: pdfs.length,
      unexportedVoiceNotesCount: Math.max(0, totalVoiceRefs - seededAudioCount),
      unexportedPdfCount: nextMissing.filter((item) => item.artifactType === 'PDF').length,
      dateWindow: referenceDate,
    },
    deadlines:
      Array.isArray(regenerated.deadlines) && regenerated.deadlines.length > 0
        ? regenerated.deadlines
        : prevReport.deadlines,
    courses:
      Array.isArray(regenerated.courses) && regenerated.courses.length > 0
        ? regenerated.courses
        : prevReport.courses,
    discrepancies: Array.isArray(regenerated.discrepancies)
      ? regenerated.discrepancies
      : prevReport.discrepancies,
    missingArtifacts: nextMissing,
  };

  if (dbData) {
    await saveUserReportState(uid, nextReportState, false);
  }

  return {
    regenerated,
    nextReportState,
    model: aiResponse.model,
    provider: aiResponse.provider,
    generatedAt,
  };
}

export async function startBackgroundReportJob(params: {
  uid: string;
  body: RegenerateReportInputBody;
}): Promise<{ job: ReportJobSummary; alreadyRunning: boolean }> {
  const { uid, body } = params;

  // Return existing active job if already running for this user
  if (activeJobPromises.has(uid)) {
    const existingMem = memoryJobsByUser.get(uid)?.job;
    if (existingMem && (existingMem.status === 'queued' || existingMem.status === 'running')) {
      return { job: existingMem, alreadyRunning: true };
    }
  }

  if (isDbConnected()) {
    const existingDbJob = await getLatestReportJobForUser(uid).catch(() => null);
    if (
      existingDbJob &&
      (existingDbJob.status === 'queued' || existingDbJob.status === 'running')
    ) {
      const ageMs = Date.now() - Date.parse(existingDbJob.updatedAt || existingDbJob.startedAt);
      if (!Number.isNaN(ageMs) && ageMs < 6 * 60 * 1000 && activeJobPromises.has(uid)) {
        return { job: existingDbJob, alreadyRunning: true };
      }
    }
  }

  // Validate AI configuration & sources synchronously before queuing
  const runtime = await resolveUserAiRuntime(uid);
  const dbData = isDbConnected() ? await loadUserCorpusForAi(uid) : null;
  const chats = dbData && dbData.chats.length > 0 ? dbData.chats : body.chats || [];
  const audios = dbData && dbData.audios.length > 0 ? dbData.audios : body.audios || [];
  const pdfs = dbData && dbData.pdfs.length > 0 ? dbData.pdfs : body.pdfs || [];
  const moodle = dbData?.moodle;
  const hasMoodle = Boolean(
    moodle &&
      (moodle.courses.length > 0 || moodle.events.length > 0 || moodle.grades.length > 0)
  );

  if (chats.length === 0 && audios.length === 0 && pdfs.length === 0 && !hasMoodle) {
    const err = new Error(
      'Agrega al menos un chat, audio, PDF/imagen o sincroniza UNETI Moodle antes de regenerar el reporte.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const referenceDate = body.referenceDate || now.slice(0, 10);
  const executionPlan = computeExecutionPlanModels(runtime);
  const usedFallback = executionPlan.some((m) => m !== runtime.model);
  const job: ReportJobSummary = {
    jobId: `repjob-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    status: 'queued',
    stage: 'Preparando fuentes en el servidor...',
    attempt: 0,
    maxAttempts: executionPlan.length,
    activeModel: runtime.model,
    provider: runtime.provider,
    referenceDate,
    startedAt: now,
    updatedAt: now,
  };

  await persistJobState(uid, job);

  const runPromise = (async () => {
    let currentJob: ReportJobSummary = {
      ...job,
      status: 'running',
      updatedAt: new Date().toISOString(),
    };
    await persistJobState(uid, currentJob);

    try {
      const result = await resolveCorpusAndGenerate({
        uid,
        body,
        onProgress: async (progress) => {
          currentJob = {
            ...currentJob,
            status: 'running',
            stage: progress.stage,
            attempt: progress.attempt,
            maxAttempts: progress.maxAttempts,
            activeModel: progress.model,
            provider: progress.provider,
            updatedAt: new Date().toISOString(),
          };
          await persistJobState(uid, currentJob);
        },
      });

      const finishedAt = new Date().toISOString();
      currentJob = {
        ...currentJob,
        status: 'completed',
        stage: `Reporte v${result.nextReportState.version} completado con ${result.model}`,
        activeModel: result.model,
        provider: result.provider,
        updatedAt: finishedAt,
        completedAt: finishedAt,
        resultVersion: result.nextReportState.version,
        error: undefined,
      };
      await persistJobState(uid, currentJob, {
        reportState: result.nextReportState,
        regenerated: result.regenerated,
      });
    } catch (err) {
      const failedAt = new Date().toISOString();
      const friendly = formatFriendlyAiError(err, { usedFallback });
      currentJob = {
        ...currentJob,
        status: 'failed',
        stage: 'Error al generar el reporte',
        error: friendly,
        updatedAt: failedAt,
        completedAt: failedAt,
      };
      await persistJobState(uid, currentJob);
    } finally {
      activeJobPromises.delete(uid);
    }
  })();

  activeJobPromises.set(uid, runPromise);

  return { job, alreadyRunning: false };
}

export async function getReportJobStatus(
  uid: string,
  jobId?: string
): Promise<{
  job: ReportJobSummary | null;
  reportState?: AcademicReportState;
  regenerated?: RegeneratedPayload;
  pendingRegeneration?: boolean;
}> {
  const memEntry = jobId ? memoryJobsById.get(jobId) : memoryJobsByUser.get(uid);
  let job: ReportJobSummary | null = memEntry?.job || null;

  if (isDbConnected()) {
    const dbJob = await getLatestReportJobForUser(uid, jobId).catch(() => null);
    if (dbJob) {
      if (!job || dbJob.updatedAt >= job.updatedAt) {
        job = dbJob;
      }
    }
  }

  if (!job) {
    return { job: null };
  }

  if (job.status === 'completed') {
    if (isDbConnected()) {
      const corpus = await loadUserCorpusForAi(uid).catch(() => null);
      if (corpus) {
        return {
          job,
          reportState: corpus.reportState,
          pendingRegeneration: false,
        };
      }
    }
    return {
      job,
      reportState: memEntry?.reportState,
      regenerated: memEntry?.regenerated,
      pendingRegeneration: false,
    };
  }

  return { job };
}

export async function runReportGenerationSync(params: {
  uid: string;
  body: RegenerateReportInputBody;
}) {
  return resolveCorpusAndGenerate(params);
}
