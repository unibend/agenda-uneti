import { Type, type Schema } from '@google/genai';
import crypto from 'node:crypto';
import type {
  AcademicReportState,
  CourseDetail,
  DeadlineItem,
  DeadlineSeverity,
  MoodleUpcomingEvent,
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
import {
  computeCourseNameSimilarity,
  inferCourseCodeFromName,
  isGenericCourseCode,
  matchCourseAlias,
} from '../../lib/courseDisplay.ts';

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

const MERGED_DEADLINE_GROUP_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    candidateIds: { type: Type.ARRAY, items: { type: Type.STRING } },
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
    'candidateIds',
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
};

const REPORT_RECONCILIATION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    executiveSummary: { type: Type.STRING },
    mergedDeadlineGroups: {
      type: Type.ARRAY,
      items: MERGED_DEADLINE_GROUP_SCHEMA,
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
    courseNotes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          courseId: { type: Type.STRING },
          scheduleChangeNote: { type: Type.STRING },
          extraSubmissionChannels: { type: Type.ARRAY, items: { type: Type.STRING } },
          extraOpenRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
          extraUnexportedReferences: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['courseId'],
      },
    },
  },
  required: [
    'executiveSummary',
    'mergedDeadlineGroups',
    'discrepancies',
    'missingArtifacts',
  ],
};

interface DeadlineCandidate {
  candidateId: string;
  sourceType: 'chat' | 'pdf' | 'moodle';
  courseId: string;
  courseCode: string;
  courseName: string;
  title: string;
  rawDate: string;
  isoDate: string | null;
  moodleIsoDate?: string | null;
  displayDate: string;
  severity: DeadlineSeverity;
  submissionChannel: string;
  modality: string;
  requirements: string[];
  sourceRef: string;
  moodleStatus?: string;
  moodleSubmissionStatus?: string;
}

interface MergedDeadlineGroup extends Omit<DeadlineItem, 'id' | 'severity'> {
  candidateIds?: string[];
  severity?: string;
}

interface ReconciliationCourseNote {
  courseId: string;
  scheduleChangeNote?: string;
  extraSubmissionChannels?: string[];
  extraOpenRisks?: string[];
  extraUnexportedReferences?: string[];
}

function normalizeTextKey(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugifyCourseId(input: string): string {
  const slug = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'materia-sin-nombre';
}

function pickRicherText(current: string | undefined, incoming: string | undefined): string {
  const cur = (current || '').trim();
  const inc = (incoming || '').trim();
  const isPlaceholder = (val: string) =>
    !val ||
    /^(n\/a|ninguno|ninguna|sin definir|no especificado|no especificada|por confirmar|desconocido|tbd|-)$/i.test(
      val
    );
  if (isPlaceholder(inc)) return cur;
  if (isPlaceholder(cur)) return inc;
  return inc.length >= cur.length ? inc : cur;
}

function dedupeStrings(items: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = (raw || '').trim();
    if (!cleaned) continue;
    const key = normalizeTextKey(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function dedupeGradingWeights(
  items: Array<{ label: string; weight: string }>
): Array<{ label: string; weight: string }> {
  const byLabel = new Map<string, { label: string; weight: string }>();
  for (const item of items) {
    const label = (item?.label || '').trim();
    const weight = (item?.weight || '').trim();
    if (!label && !weight) continue;
    const key = normalizeTextKey(`${label}:${weight}`);
    if (!byLabel.has(key)) {
      byLabel.set(key, { label: label || 'Evaluación', weight: weight || 'N/A' });
    }
  }
  return Array.from(byLabel.values());
}

function extractIsoDateFromText(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  return match ? match[0] : null;
}

function mapMoodleStatusToSeverity(ev: MoodleUpcomingEvent): DeadlineSeverity {
  if (ev.status === 'overdue' || ev.status === 'due_soon') return 'critical';
  if (ev.status === 'this_week' || ev.status === 'upcoming') return 'upcoming';
  if (ev.status === 'submitted') return 'ongoing';
  return 'unconfirmed';
}

function mapTextStatusToSeverity(status: string | undefined, dueDate: string): DeadlineSeverity {
  const text = normalizeTextKey(`${status || ''} ${dueDate || ''}`);
  if (/pospuest|postpon|reprogram|prorrog/.test(text)) return 'postponed';
  if (/vencid|atrasad|critic|urgente|inmediat|overdue|due soon|hoy/.test(text)) return 'critical';
  if (/sin confirmar|por definir|por confirmar|sin fecha|tbd|unconfirmed|pendiente de fecha/.test(text)) {
    return 'unconfirmed';
  }
  if (/en curso|continu|ongoing|entregad|submitted/.test(text)) return 'ongoing';
  if (extractIsoDateFromText(dueDate)) return 'upcoming';
  return 'unconfirmed';
}

function normalizeDeadlineSeverity(
  raw: string | undefined,
  fallback: DeadlineSeverity
): DeadlineSeverity {
  const cleaned = (raw || '').trim().toLowerCase();
  if (
    cleaned === 'critical' ||
    cleaned === 'upcoming' ||
    cleaned === 'postponed' ||
    cleaned === 'ongoing' ||
    cleaned === 'unconfirmed'
  ) {
    return cleaned;
  }
  return fallback;
}

function formatMoodleDueDate(dueAt: number | null): {
  isoDate: string | null;
  displayDate: string;
} {
  if (!dueAt || !Number.isFinite(dueAt)) {
    return { isoDate: null, displayDate: 'Sin fecha en Moodle' };
  }
  const dateObj = new Date(dueAt * 1000);
  if (Number.isNaN(dateObj.getTime())) {
    return { isoDate: null, displayDate: 'Sin fecha en Moodle' };
  }
  const iso = dateObj.toISOString();
  return {
    isoDate: iso.slice(0, 10),
    displayDate: `${iso.slice(0, 16).replace('T', ' ')} UTC`,
  };
}

function buildStableDeadlineId(params: {
  courseId: string;
  title: string;
  fallbackKey?: string;
}): string {
  const courseSlug = slugifyCourseId(params.courseId || 'general').slice(0, 24);
  const titleNorm = normalizeTextKey(params.title || params.fallbackKey || 'entrega');
  const hash = crypto
    .createHash('sha1')
    .update(`${courseSlug}::${titleNorm}`)
    .digest('hex')
    .slice(0, 10);
  return `dl_${courseSlug}_${hash}`;
}

function findMatchingCourseId(
  map: Map<string, CourseDetail>,
  candidate: { courseId?: string; courseCode?: string; courseName?: string; telegramTitle?: string }
): string | null {
  const id = (candidate.courseId || '').trim();
  if (id && id !== 'general' && map.has(id)) return id;

  const rawCode = (candidate.courseCode || '').trim();
  const targetCode = isGenericCourseCode(rawCode) ? '' : normalizeTextKey(rawCode);
  const targetName = normalizeTextKey(candidate.courseName || '');
  const targetTg = normalizeTextKey(candidate.telegramTitle || '');

  // 1. Exact non-generic code or exact name/telegramTitle match
  for (const [key, course] of map.entries()) {
    const cCode = isGenericCourseCode(course.code) ? '' : normalizeTextKey(course.code || '');
    const cName = normalizeTextKey(course.name || '');
    const cTg = normalizeTextKey(course.telegramTitle || '');
    if (targetCode && targetCode.length >= 2 && cCode && cCode === targetCode) return key;
    if (targetName && (cName === targetName || (cTg && cTg === targetName))) return key;
    if (targetTg && (cTg === targetTg || cName === targetTg)) return key;
  }

  // 2. Canonical UNETI alias match (e.g., PST III <-> Proyecto Sociotecnológico III)
  const candAlias =
    matchCourseAlias(candidate.courseName || '') ||
    matchCourseAlias(candidate.telegramTitle || '') ||
    (targetCode ? matchCourseAlias(rawCode) : null);
  if (candAlias) {
    let bestAliasKey: string | null = null;
    for (const [key, course] of map.entries()) {
      const simName = computeCourseNameSimilarity(
        candidate.courseName || candidate.telegramTitle || rawCode,
        course.name
      );
      const simTg = computeCourseNameSimilarity(
        candidate.courseName || candidate.telegramTitle || rawCode,
        course.telegramTitle
      );
      if (simName === 1 || simTg === 1) {
        bestAliasKey = key;
        break;
      }
    }
    if (bestAliasKey) return bestAliasKey;
  }

  // 3. Safe substring match on meaningful names (>= 6 chars)
  if (targetName && targetName.length >= 6) {
    for (const [key, course] of map.entries()) {
      const cName = normalizeTextKey(course.name || '');
      if (cName && cName.length >= 6 && (cName.includes(targetName) || targetName.includes(cName))) {
        return key;
      }
    }
  }

  // 4. Token-overlap similarity fallback (>= 0.65)
  let bestKey: string | null = null;
  let bestScore = 0.65;
  const queryName = candidate.courseName || candidate.telegramTitle || '';
  if (queryName) {
    for (const [key, course] of map.entries()) {
      const score = Math.max(
        computeCourseNameSimilarity(queryName, course.name),
        computeCourseNameSimilarity(queryName, course.telegramTitle)
      );
      if (score >= bestScore) {
        bestScore = score;
        bestKey = key;
      }
    }
  }

  return bestKey;
}

function createBaselineCourse(seed: {
  id: string;
  code?: string;
  name: string;
  telegramTitle?: string;
  exportFile?: string;
  messageCount?: number;
  dateRange?: string;
}): CourseDetail {
  const cleanCode =
    seed.code && !isGenericCourseCode(seed.code)
      ? seed.code.toUpperCase()
      : inferCourseCodeFromName(seed.name || seed.telegramTitle || '', 'MAT');
  return {
    id: seed.id,
    code: cleanCode,
    name: seed.name,
    telegramTitle: seed.telegramTitle || seed.name,
    exportFile: seed.exportFile || '',
    messageCount: seed.messageCount || 0,
    dateRange: seed.dateRange || '',
    professor: 'No especificado',
    schedule: 'No especificado',
    modality: 'No especificado',
    gradingWeights: [],
    teamPolicy: 'No especificado',
    submissionChannels: [],
    aiPolicy: 'No especificado',
    projectRequirements: [],
    technicalDeliverables: [],
    openQuestionsAndRisks: [],
    unexportedReferences: [],
  };
}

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

  const currentCourses =
    dbData && dbData.reportState.courses.length > 0
      ? dbData.reportState.courses
      : (body.currentCourses as unknown as CourseDetail[] | undefined) || [];
  const previousCourseById = new Map<string, CourseDetail>();
  for (const prev of currentCourses) {
    if (prev?.id) previousCourseById.set(prev.id, prev);
  }

  // 1. Deterministic baseline assembly across ALL active sources (no silent truncation)
  const courseMap = new Map<string, CourseDetail>();

  const ensureCourse = (seed: {
    courseId?: string;
    courseCode?: string;
    courseName: string;
    telegramTitle?: string;
    exportFile?: string;
    messageCount?: number;
    dateRange?: string;
  }): CourseDetail => {
    const matchedId = findMatchingCourseId(courseMap, seed);
    if (matchedId) return courseMap.get(matchedId)!;

    const cleanId =
      seed.courseId && seed.courseId !== 'general'
        ? seed.courseId
        : matchCourseAlias(seed.courseName || seed.telegramTitle || '')?.canonicalKey ||
          slugifyCourseId(seed.courseName || seed.courseCode || 'materia');
    const finalId = courseMap.has(cleanId)
      ? `${cleanId}-${slugifyCourseId(seed.courseName || seed.courseCode || 'ext').slice(0, 12)}`
      : cleanId;
    const prev = previousCourseById.get(finalId);
    const preferredCode =
      seed.courseCode && !isGenericCourseCode(seed.courseCode)
        ? seed.courseCode
        : prev?.code && !isGenericCourseCode(prev.code)
          ? prev.code
          : inferCourseCodeFromName(seed.courseName || seed.telegramTitle || '', 'MAT');

    const created = createBaselineCourse({
      id: finalId,
      code: preferredCode,
      name: seed.courseName || prev?.name || finalId,
      telegramTitle: seed.telegramTitle || prev?.telegramTitle || seed.courseName,
      exportFile: seed.exportFile || prev?.exportFile || '',
      messageCount: 0,
      dateRange: seed.dateRange || prev?.dateRange || '',
    });
    if (prev) {
      created.professor = prev.professor || created.professor;
      created.schedule = prev.schedule || created.schedule;
      created.scheduleChangeNote = prev.scheduleChangeNote;
      created.modality = prev.modality || created.modality;
      created.teamPolicy = prev.teamPolicy || created.teamPolicy;
      created.aiPolicy = prev.aiPolicy || created.aiPolicy;
      created.submissionChannels = [...(prev.submissionChannels || [])];
    }
    courseMap.set(finalId, created);
    return created;
  };

  // Track exact message counts summed across distinct chats assigned to each course
  const courseMessageTotals = new Map<string, number>();

  for (const chat of chats) {
    const target = ensureCourse({
      courseId: chat.courseId,
      courseCode: chat.courseCode,
      courseName: chat.courseName,
      telegramTitle: chat.telegramTitle,
      exportFile: chat.filename,
      messageCount: chat.messageCount,
      dateRange: chat.dateRange,
    });
    target.name = pickRicherText(target.name, chat.courseName) || target.name;
    if (chat.courseCode && !isGenericCourseCode(chat.courseCode)) {
      target.code = chat.courseCode.toUpperCase();
    } else if (isGenericCourseCode(target.code)) {
      target.code = inferCourseCodeFromName(target.name || chat.telegramTitle, 'MAT');
    }
    target.telegramTitle = chat.telegramTitle || target.telegramTitle;
    target.exportFile = target.exportFile || chat.filename || '';
    courseMessageTotals.set(
      target.id,
      (courseMessageTotals.get(target.id) || 0) + (chat.messageCount || 0)
    );
    target.messageCount = courseMessageTotals.get(target.id) || target.messageCount;
    target.dateRange = chat.dateRange || target.dateRange;

    if (chat.analysis) {
      target.professor = pickRicherText(target.professor, chat.analysis.professor) || 'No especificado';
      target.schedule = pickRicherText(target.schedule, chat.analysis.schedule) || 'No especificado';
      target.modality = pickRicherText(target.modality, chat.analysis.modality) || 'No especificado';
      target.teamPolicy = pickRicherText(target.teamPolicy, chat.analysis.teamPolicy) || 'No especificado';
      target.aiPolicy = pickRicherText(target.aiPolicy, chat.analysis.aiPolicy) || 'No especificado';

      target.gradingWeights = dedupeGradingWeights([
        ...target.gradingWeights,
        ...(chat.analysis.gradingWeights || []),
      ]);
      target.submissionChannels = dedupeStrings([
        ...target.submissionChannels,
        ...(chat.analysis.deadlines || []).map((d) => d.submissionChannel),
      ]);
      target.projectRequirements = dedupeStrings([
        ...target.projectRequirements,
        ...(chat.analysis.projectRequirements || []),
      ]);
      target.technicalDeliverables = dedupeStrings([
        ...target.technicalDeliverables,
        ...(chat.analysis.technicalDeliverables || []),
      ]);
      target.openQuestionsAndRisks = dedupeStrings([
        ...target.openQuestionsAndRisks,
        ...(chat.analysis.conflictsOrOpenQuestions || []),
      ]);
      target.unexportedReferences = dedupeStrings([
        ...target.unexportedReferences,
        ...(chat.analysis.unexportedReferences || []),
      ]);
    }
  }

  for (const pdf of pdfs) {
    if (pdf.courseId === 'general' && !findMatchingCourseId(courseMap, pdf)) {
      continue;
    }
    const target = ensureCourse({
      courseId: pdf.courseId,
      courseName: pdf.courseName || pdf.courseId,
    });
    target.projectRequirements = dedupeStrings([
      ...target.projectRequirements,
      ...(pdf.keyRequirements || []),
    ]);
    target.openQuestionsAndRisks = dedupeStrings([
      ...target.openQuestionsAndRisks,
      ...(pdf.discrepancies || []).map((d) => `[${pdf.filename}] ${d}`),
    ]);
  }

  for (const audio of audios) {
    const target = ensureCourse({
      courseId: audio.courseId,
      courseName: audio.courseName || audio.courseId,
    });
    target.projectRequirements = dedupeStrings([
      ...target.projectRequirements,
      ...(audio.extractedPoints || []),
    ]);
  }

  // Enrich ONLY courses already matched to active chats/PDFs/audios.
  // Never spawn empty 0-message courses for unmatched/archived Moodle enrollments.
  if (hasMoodle) {
    for (const mc of moodle!.courses) {
      const matchedId = findMatchingCourseId(courseMap, {
        courseCode: mc.shortname,
        courseName: mc.fullname,
      });
      if (!matchedId) continue;
      const target = courseMap.get(matchedId)!;
      target.submissionChannels = dedupeStrings([
        ...target.submissionChannels,
        'UNETI Moodle',
        mc.channelUrl ? `${mc.channelPlatform || 'Canal'}: ${mc.channelUrl}` : undefined,
      ]);
    }
  }

  // 2. Collect ALL deadline candidates with unique candidateIds (zero truncation)
  const candidates: DeadlineCandidate[] = [];

  chats.forEach((chat, cIdx) => {
    const matchedCourse = courseMap.get(
      findMatchingCourseId(courseMap, chat) || chat.courseId
    );
    const courseId = matchedCourse?.id || chat.courseId;
    const courseCode = matchedCourse?.code || chat.courseCode || courseId.toUpperCase();
    const courseName = matchedCourse?.name || chat.courseName;
    const fallbackModality =
      chat.analysis?.modality || matchedCourse?.modality || 'No especificado';

    (chat.analysis?.deadlines || []).forEach((d, dIdx) => {
      const isoDate = extractIsoDateFromText(d.dueDate);
      const reqText = (d.requirements || '').trim();
      candidates.push({
        candidateId: `dl_chat_${cIdx}_${dIdx}`,
        sourceType: 'chat',
        courseId,
        courseCode,
        courseName,
        title: (d.title || 'Entrega sin título').trim(),
        rawDate: (d.dueDate || 'Sin fecha').trim(),
        isoDate,
        displayDate: (d.dueDate || 'Sin fecha').trim(),
        severity: mapTextStatusToSeverity(d.status, d.dueDate),
        submissionChannel: (d.submissionChannel || 'Telegram / Por confirmar').trim(),
        modality: fallbackModality,
        requirements: reqText ? [reqText] : [],
        sourceRef: `[chat:${chat.filename}] ${d.sourceMessageIds || 'sin ID'}`,
      });
    });
  });

  pdfs.forEach((pdf, pIdx) => {
    const matchedId = findMatchingCourseId(courseMap, pdf);
    const matchedCourse = matchedId ? courseMap.get(matchedId) : undefined;
    const courseId = matchedCourse?.id || pdf.courseId || 'general';
    const courseCode = matchedCourse?.code || (courseId === 'general' ? 'GEN' : courseId.toUpperCase());
    const courseName = matchedCourse?.name || pdf.courseName || 'General';
    const modality = matchedCourse?.modality || 'No especificado';

    (pdf.keyDeadlines || []).forEach((kd, kdIdx) => {
      const cleaned = (kd || '').trim();
      if (!cleaned) return;
      const isoDate = extractIsoDateFromText(cleaned);
      candidates.push({
        candidateId: `dl_pdf_${pIdx}_${kdIdx}`,
        sourceType: 'pdf',
        courseId,
        courseCode,
        courseName,
        title: cleaned,
        rawDate: isoDate || cleaned,
        isoDate,
        displayDate: isoDate || cleaned,
        severity: mapTextStatusToSeverity(cleaned, cleaned),
        submissionChannel: 'Documento / PDF',
        modality,
        requirements: [],
        sourceRef: `[doc:${pdf.filename}]`,
      });
    });
  });

  if (hasMoodle) {
    moodle!.events.forEach((ev, mIdx) => {
      const matchedId = findMatchingCourseId(courseMap, {
        courseName: ev.courseName,
      });
      // Create a course entry for an unmatched Moodle event ONLY if it is active/upcoming
      const isActiveEvent = ev.status !== 'submitted' && ev.status !== 'no_date';
      if (!matchedId && !isActiveEvent) {
        return;
      }
      const target = matchedId
        ? courseMap.get(matchedId)!
        : ensureCourse({ courseName: ev.courseName });
      target.submissionChannels = dedupeStrings([...target.submissionChannels, 'UNETI Moodle']);
      const { isoDate, displayDate } = formatMoodleDueDate(ev.dueAt);
      const desc = (ev.description || '').trim();

      candidates.push({
        candidateId: `dl_moodle_${mIdx}`,
        sourceType: 'moodle',
        courseId: target.id,
        courseCode: target.code,
        courseName: target.name,
        title: ev.title,
        rawDate: isoDate || 'Sin fecha',
        isoDate,
        moodleIsoDate: isoDate,
        displayDate,
        severity: mapMoodleStatusToSeverity(ev),
        submissionChannel: 'UNETI Moodle',
        modality: target.modality || 'Online (Moodle)',
        requirements: desc ? [desc] : [],
        sourceRef: `[moodle:${ev.eventUid}] (${ev.eventType} · ${ev.status}/${ev.submissionStatus})`,
        moodleStatus: ev.status,
        moodleSubmissionStatus: ev.submissionStatus,
      });
    });
  }

  const candidateById = new Map<string, DeadlineCandidate>();
  for (const cand of candidates) {
    candidateById.set(cand.candidateId, cand);
  }

  const baselineCourses = Array.from(courseMap.values());

  // Only include bounded raw excerpts for chats that have NO analysis at all
  const unanalyzedChats = chats.filter(
    (c) =>
      !c.analysis ||
      (!(c.analysis.summary || '').trim() &&
        (!c.analysis.deadlines || c.analysis.deadlines.length === 0) &&
        (!c.analysis.projectRequirements || c.analysis.projectRequirements.length === 0))
  );
  const perUnanalyzedChatLimit = Math.max(
    2500,
    Math.min(7000, Math.floor(18000 / Math.max(1, unanalyzedChats.length)))
  );
  const unanalyzedDigest = unanalyzedChats
    .map(
      (c) =>
        `=== CHAT SIN ANÁLISIS PREVIO: ${c.courseName} (id=${c.courseId}, archivo=${c.filename}) ===\n${(c.formattedCorpus || '').slice(-perUnanalyzedChatLimit)}`
    )
    .join('\n\n');

  const compactCourseOverview = baselineCourses.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    professor: c.professor,
    schedule: c.schedule,
    modality: c.modality,
    unexportedReferencesCount: c.unexportedReferences.length,
    openRisksCount: c.openQuestionsAndRisks.length,
  }));

  const audioDigest = audios
    .map((a) => {
      const hasSummary = Boolean(
        (a.verifiedSummary && a.verifiedSummary.trim()) ||
          (a.extractedPoints && a.extractedPoints.length > 0)
      );
      const fallbackTranscript =
        !hasSummary && a.transcript ? ` Transcripción: ${a.transcript.slice(0, 1200)}` : '';
      return `- [${a.courseName} | ${a.speaker} | ${a.recordedAt} | ${a.filename}]: Resumen: ${a.verifiedSummary || 'Sin resumen'}. Puntos: ${(a.extractedPoints || []).join('; ') || 'Ninguno'}.${fallbackTranscript}`;
    })
    .join('\n');

  const pdfDiscrepancyDigest = pdfs
    .filter((p) => (p.discrepancies || []).length > 0)
    .map((p) => `- ${p.courseName} (${p.filename}): ${p.discrepancies.join(' | ')}`)
    .join('\n');

  const unanalyzedPdfDigest = pdfs
    .filter(
      (p) =>
        !(p.summary || '').trim() &&
        (!p.keyDeadlines || p.keyDeadlines.length === 0) &&
        Boolean((p.extractedText || '').trim())
    )
    .map((p) => `- ${p.courseName} (${p.filename}): ${p.extractedText.slice(0, 1500)}`)
    .join('\n');

  const totalVoiceRefs = chats.reduce((acc, c) => acc + (c.voiceRefsCount || 0), 0);
  const seededAudioCount = audios.filter((a) => !a.isCustom).length;

  const moodleCoursesLine = hasMoodle
    ? `Cursos en Moodle (${moodle!.courses.length}): ${moodle!.courses
        .map(
          (c) =>
            `${c.fullname} [${c.shortname}]${c.channelUrl ? ` (${c.channelPlatform}: ${c.channelUrl})` : ''}`
        )
        .join(' | ')} · Eventos ya incluidos como candidatos: ${moodle!.events.length} · Calificaciones registradas: ${moodle!.grades.length}`
    : '(Moodle no sincronizado)';

  // 3. Single compact AI reconciliation call (low thinking depth)
  const reconciliationPrompt = `Eres un auditor académico de precisión para UNETI. Fecha de corte actual: ${referenceDate}.
Tu tarea es RECONCILIAR en una sola llamada todos los candidatos de fechas de entrega y detectar conflictos y artefactos faltantes.

Reglas estrictas (CERO PÉRDIDA DE INFORMACIÓN):
1. Cada objeto de "CANDIDATOS DE FECHA" tiene un "candidateId" único (dl_chat_*, dl_pdf_*, dl_moodle_*).
2. Agrupa en "mergedDeadlineGroups" los candidatos que se refieran a la MISMA entrega (deduplicando entre Telegram, PDFs y Moodle), listando TODOS sus IDs en "candidateIds".
3. NO omitas ni descartes ningún candidateId. Si una entrega no coincide con ninguna otra, créale su propio grupo con ese único candidateId.
4. Si un candidato de Moodle tiene una fecha distinta a un candidato de Telegram/PDF en el mismo grupo, CONSERVA el conflicto explícito dentro de "discrepancyNote" mencionando AMBAS fechas y fuentes (nunca escondas la diferencia).
5. Mantén "severity" estrictamente en: "critical", "upcoming", "postponed", "ongoing", "unconfirmed".
6. Conserva todos los requisitos relevantes (sin truncar) dentro de "requirements" y las referencias dentro de "sourceMessages".
7. Genera:
   - "executiveSummary": resumen ejecutivo claro (3-5 oraciones en español) sobre prioridades inmediatas, carga académica y riesgos.
   - "discrepancies": conflictos entre Telegram vs Moodle vs PDFs/imágenes/audios ("severity": "high" | "medium" | "low").
   - "missingArtifacts": PDFs, notas de voz (.ogg) o enlaces mencionados y aún no exportados ("artifactType": "PDF" | "Voice (.ogg)" | "External Link"). Nota: se detectaron ${Math.max(0, totalVoiceRefs - seededAudioCount)} referencias a notas de voz potencialmente sin exportar.
   - "courseNotes" (opcional): solo si detectas cambios de horario, canales o riesgos adicionales en chats sin análisis previo o cruces de fuentes.
8. Responde íntegramente en español claro y conciso.

MATERIAS BASE (${baselineCourses.length}):
${JSON.stringify(compactCourseOverview)}

CANDIDATOS DE FECHA (${candidates.length} — incluir TODOS en mergedDeadlineGroups):
${JSON.stringify(candidates)}

NOTAS DE VOZ (${audios.length}):
${audioDigest || '(Sin audios)'}

DISCREPANCIAS EN PDFS/IMÁGENES:
${pdfDiscrepancyDigest || '(Sin discrepancias adicionales en PDFs)'}

${unanalyzedPdfDigest ? `PDFS SIN RESUMEN PREVIO:\n${unanalyzedPdfDigest}\n` : ''}
${moodleCoursesLine}

${unanalyzedDigest ? `CHATS SIN ANÁLISIS PREVIO:\n${unanalyzedDigest}` : ''}`;

  const reconciliationResponse = await generateStructuredJson<{
    executiveSummary?: string;
    mergedDeadlineGroups?: MergedDeadlineGroup[];
    discrepancies?: AcademicReportState['discrepancies'];
    missingArtifacts?: AcademicReportState['missingArtifacts'];
    courseNotes?: ReconciliationCourseNote[];
  }>({
    uid,
    prompt: reconciliationPrompt,
    geminiSchema: REPORT_RECONCILIATION_SCHEMA,
    thinkingDepth: 'low',
    attemptTimeoutMs: 75_000,
    rateLimitCooldownMode: 'background',
    onProgress: (ev) =>
      params.onProgress?.({
        ...ev,
        stage: `Reconciliando fuentes y fechas · ${ev.stage}`,
      }),
    jsonShapeHint:
      '{"executiveSummary": string, "mergedDeadlineGroups": [...], "discrepancies": [...], "missingArtifacts": [...], "courseNotes": [...]}',
  });

  // Merge optional sparse courseNotes into deterministic course baselines
  if (Array.isArray(reconciliationResponse.data.courseNotes)) {
    for (const note of reconciliationResponse.data.courseNotes) {
      const target = note?.courseId ? courseMap.get(note.courseId) : undefined;
      if (!target) continue;
      if (note.scheduleChangeNote?.trim()) {
        target.scheduleChangeNote = pickRicherText(
          target.scheduleChangeNote,
          note.scheduleChangeNote
        );
      }
      if (Array.isArray(note.extraSubmissionChannels)) {
        target.submissionChannels = dedupeStrings([
          ...target.submissionChannels,
          ...note.extraSubmissionChannels,
        ]);
      }
      if (Array.isArray(note.extraOpenRisks)) {
        target.openQuestionsAndRisks = dedupeStrings([
          ...target.openQuestionsAndRisks,
          ...note.extraOpenRisks,
        ]);
      }
      if (Array.isArray(note.extraUnexportedReferences)) {
        target.unexportedReferences = dedupeStrings([
          ...target.unexportedReferences,
          ...note.extraUnexportedReferences,
        ]);
      }
    }
  }

  // 4. Zero-Drop Audit & Moodle vs Chat/PDF Date Conflict Guard (server-side)
  const seenCandidateIds = new Set<string>();
  const finalDeadlines: DeadlineItem[] = [];
  const rawGroups = Array.isArray(reconciliationResponse.data.mergedDeadlineGroups)
    ? reconciliationResponse.data.mergedDeadlineGroups
    : [];

  rawGroups.forEach((group, gIdx) => {
    const validIds = Array.isArray(group.candidateIds)
      ? group.candidateIds.filter((id) => candidateById.has(id))
      : [];
    const referencedCandidates = validIds.map((id) => candidateById.get(id)!);
    for (const id of validIds) seenCandidateIds.add(id);

    const primaryCand = referencedCandidates[0];
    const resolvedCourseId =
      findMatchingCourseId(courseMap, group) ||
      primaryCand?.courseId ||
      group.courseId ||
      'general';
    const matchedCourse = courseMap.get(resolvedCourseId);

    const moodleDates = dedupeStrings(
      referencedCandidates
        .filter((c) => c.sourceType === 'moodle' && c.moodleIsoDate)
        .map((c) => c.moodleIsoDate!)
    );
    const otherDates = dedupeStrings(
      referencedCandidates
        .filter((c) => c.sourceType !== 'moodle' && c.isoDate)
        .map((c) => c.isoDate!)
    );
    const winnerIso = extractIsoDateFromText(group.dueDate);

    let discrepancyNote = (group.discrepancyNote || '').trim();
    const conflictMessages: string[] = [];

    for (const mIso of moodleDates) {
      const differingOther = otherDates.filter((oIso) => oIso !== mIso);
      if (differingOther.length > 0) {
        const msg = `Conflicto de fecha: Moodle indica ${mIso}, mientras Telegram/PDF indica ${differingOther.join(', ')}.`;
        if (!discrepancyNote.includes(mIso) || differingOther.some((d) => !discrepancyNote.includes(d))) {
          conflictMessages.push(msg);
        }
      } else if (winnerIso && winnerIso !== mIso) {
        const msg = `Conflicto de fecha: Moodle indica ${mIso}, mientras la fecha consolidada quedó en ${winnerIso}.`;
        if (!discrepancyNote.includes(mIso) || !discrepancyNote.includes(winnerIso)) {
          conflictMessages.push(msg);
        }
      }
    }

    if (conflictMessages.length > 0) {
      discrepancyNote = [discrepancyNote, ...conflictMessages].filter(Boolean).join(' ');
    }

    const mergedReqs = dedupeStrings(
      Array.isArray(group.requirements) && group.requirements.length > 0
        ? group.requirements
        : referencedCandidates.flatMap((c) => c.requirements)
    );
    const sourceRefs = (group.sourceMessages || '').trim()
      ? group.sourceMessages.trim()
      : dedupeStrings(referencedCandidates.map((c) => c.sourceRef)).join(' | ');

    const resolvedTitle = (group.title || primaryCand?.title || 'Entrega académica').trim();
    const resolvedCourseIdFinal = matchedCourse?.id || resolvedCourseId;
    const baseStableId = buildStableDeadlineId({
      courseId: resolvedCourseIdFinal,
      title: resolvedTitle,
      fallbackKey: validIds[0] || `group_${gIdx}`,
    });
    const finalId = finalDeadlines.some((d) => d.id === baseStableId)
      ? `${baseStableId}_${gIdx}`
      : baseStableId;

    finalDeadlines.push({
      id: finalId,
      courseId: resolvedCourseIdFinal,
      courseCode:
        (group.courseCode && !isGenericCourseCode(group.courseCode) ? group.courseCode : '') ||
        matchedCourse?.code ||
        primaryCand?.courseCode ||
        inferCourseCodeFromName(group.courseName || matchedCourse?.name || '', 'GEN'),
      courseName: matchedCourse?.name || group.courseName || primaryCand?.courseName || 'General',
      title: resolvedTitle,
      dueDate: (group.dueDate || primaryCand?.isoDate || primaryCand?.rawDate || 'Sin fecha').trim(),
      displayDate: (group.displayDate || primaryCand?.displayDate || group.dueDate || 'Sin fecha').trim(),
      severity: normalizeDeadlineSeverity(
        group.severity,
        primaryCand?.severity || mapTextStatusToSeverity(undefined, group.dueDate || '')
      ),
      submissionChannel:
        (group.submissionChannel || primaryCand?.submissionChannel || 'Por confirmar').trim(),
      modality:
        (group.modality || matchedCourse?.modality || primaryCand?.modality || 'No especificado').trim(),
      weight: group.weight?.trim() || undefined,
      requirements: mergedReqs,
      discrepancyNote: discrepancyNote || undefined,
      sourceMessages: sourceRefs || 'Sin referencia',
    });
  });

  // Automatically restore any candidate dropped by the AI (Zero-Drop Guarantee)
  for (const cand of candidates) {
    if (seenCandidateIds.has(cand.candidateId)) continue;
    const baseStableId = buildStableDeadlineId({
      courseId: cand.courseId,
      title: cand.title,
      fallbackKey: cand.candidateId,
    });
    const finalId = finalDeadlines.some((d) => d.id === baseStableId)
      ? `${baseStableId}_${cand.candidateId}`
      : baseStableId;
    finalDeadlines.push({
      id: finalId,
      courseId: cand.courseId,
      courseCode: isGenericCourseCode(cand.courseCode)
        ? inferCourseCodeFromName(cand.courseName, 'GEN')
        : cand.courseCode,
      courseName: cand.courseName,
      title: cand.title,
      dueDate: cand.isoDate || cand.rawDate,
      displayDate: cand.displayDate,
      severity: cand.severity,
      submissionChannel: cand.submissionChannel,
      modality: cand.modality,
      requirements: cand.requirements,
      sourceMessages: cand.sourceRef,
    });
  }

  const consolidatedCourses = Array.from(courseMap.values());
  const consolidatedDeadlines = finalDeadlines;

  const regenerated: RegeneratedPayload = {
    executiveSummary: reconciliationResponse.data.executiveSummary,
    deadlines: consolidatedDeadlines,
    courses: consolidatedCourses,
    discrepancies: reconciliationResponse.data.discrepancies,
    missingArtifacts: reconciliationResponse.data.missingArtifacts,
  };
  const generatedAt = new Date().toISOString();

  const prevReport = dbData?.reportState || createEmptyReportState();
  const nextMissing = Array.isArray(regenerated.missingArtifacts)
    ? regenerated.missingArtifacts
    : prevReport.missingArtifacts;
  const totalMessages = chats.reduce((acc, c) => acc + (c.messageCount || 0), 0);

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
      consolidatedDeadlines.length > 0 ? consolidatedDeadlines : prevReport.deadlines,
    courses:
      consolidatedCourses.length > 0 ? consolidatedCourses : prevReport.courses,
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
    model: reconciliationResponse.model,
    provider: reconciliationResponse.provider,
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
    stage: 'Ensamblando fuentes y candidatos en el servidor...',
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
