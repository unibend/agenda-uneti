export type CourseId =
  | 'base-de-datos-2'
  | 'sistemas-operativos'
  | 'pst-3'
  | 'sociocritica-3'
  | 'programacion-3'
  | string;

export type DeadlineSeverity = 'critical' | 'upcoming' | 'postponed' | 'ongoing' | 'unconfirmed';

export type CompletionStatus = 'pending' | 'submitted' | 'clarification';

export interface DeadlineItem {
  id: string;
  courseId: CourseId;
  courseCode: string;
  courseName: string;
  title: string;
  dueDate: string; // ISO YYYY-MM-DD or descriptive key
  displayDate: string;
  severity: DeadlineSeverity;
  submissionChannel: string;
  modality: string;
  weight?: string;
  requirements: string[];
  discrepancyNote?: string;
  sourceMessages: string;
}

export interface CourseDetail {
  id: CourseId;
  code: string;
  name: string;
  telegramTitle: string;
  exportFile: string;
  messageCount: number;
  dateRange: string;
  professor: string;
  schedule: string;
  scheduleChangeNote?: string;
  modality: string;
  gradingWeights: Array<{ label: string; weight: string }>;
  teamPolicy: string;
  submissionChannels: string[];
  aiPolicy: string;
  projectRequirements: string[];
  technicalDeliverables: string[];
  openQuestionsAndRisks: string[];
  unexportedReferences: string[];
}

export interface VoiceNoteItem {
  id: string;
  courseId: CourseId;
  courseName: string;
  speaker: string;
  recordedAt: string;
  durationSec: number;
  filename: string;
  audioUrl: string;
  telegramMsgId: string;
  verifiedSummary: string;
  extractedPoints: string[];
  isCustom?: boolean;
  audioDataUrl?: string;
  archiveAudioPath?: string;
  gridFsFileId?: string;
  transcript?: string;
  transcriptModel?: string;
  transcribedAt?: string;
}

export interface DiscrepancyItem {
  id: string;
  courseId: CourseId;
  courseName: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  conflictDetail: string;
  evidenceMessages: string;
  recommendedAction: string;
}

export interface MissingArtifactItem {
  courseName: string;
  artifactName: string;
  artifactType: 'PDF' | 'Voice (.ogg)' | 'External Link';
  context: string;
  sourceMessage: string;
}

export interface CustomAnalysisResult {
  courseName: string;
  professor: string;
  schedule: string;
  modality?: string;
  gradingWeights?: Array<{ label: string; weight: string }>;
  teamPolicy?: string;
  aiPolicy?: string;
  summary: string;
  deadlines: Array<{
    title: string;
    dueDate: string;
    status: string;
    submissionChannel: string;
    requirements: string;
    sourceMessageIds?: string;
  }>;
  projectRequirements: string[];
  technicalDeliverables?: string[];
  conflictsOrOpenQuestions: string[];
  unexportedReferences?: string[];
}

export interface CorpusCitation {
  courseName: string;
  messageRef: string;
  excerpt: string;
}

export interface ChatDecisionMeta {
  used: boolean;
  model?: string;
  threshold: number;
  scoredCount: number;
  promotedCount: number;
  fallbackReason?: string;
}

export interface AskDecisionMeta {
  used: boolean;
  model?: string;
  threshold: number;
  totalSources: number;
  keptSources: number;
  fallbackReason?: string;
}

export interface AskCorpusResponse {
  answer: string;
  groundedStatus: 'grounded' | 'partial' | 'not_found';
  citations: CorpusCitation[];
  model: string;
  searchedCourses: string[];
  decisionMeta?: AskDecisionMeta;
}

export interface StoredChatRecord {
  id: string;
  courseId: CourseId;
  courseCode: string;
  courseName: string;
  telegramTitle: string;
  filename: string;
  messageCount: number;
  voiceRefsCount: number;
  dateRange: string;
  formattedCorpus: string;
  updatedAt: string;
  isReplaced?: boolean;
  detectedAdmins?: string[];
  manualAdminNames?: string[];
  decisionScores?: Record<string, number>;
  decisionMeta?: ChatDecisionMeta;
  analysis?: CustomAnalysisResult;
}

export interface StoredPdfRecord {
  id: string;
  courseId: CourseId | 'general';
  courseName: string;
  filename: string;
  title: string;
  fileSizeBytes: number;
  pdfUrl?: string;
  pdfDataUrl?: string;
  archivePdfPath?: string;
  gridFsFileId?: string;
  uploadedAt: string;
  isSeeded?: boolean;
  summary: string;
  extractedText: string;
  keyDeadlines: string[];
  keyRequirements: string[];
  discrepancies: string[];
}

export interface AuditStats {
  totalChatsAnalyzed: number;
  totalMessagesProcessed: number;
  totalVoiceFilesAvailable: number;
  totalPdfDocuments: number;
  unexportedVoiceNotesCount: number;
  unexportedPdfCount: number;
  dateWindow: string;
}

export interface AcademicReportState {
  version: number;
  generatedAt: string;
  generatedBy: 'blank-slate' | 'pre-regenerated-baseline' | 'gemini-regenerated';
  executiveSummary: string;
  auditStats: AuditStats;
  deadlines: DeadlineItem[];
  courses: CourseDetail[];
  discrepancies: DiscrepancyItem[];
  missingArtifacts: MissingArtifactItem[];
}

export interface ChatExchange {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  groundedStatus?: 'grounded' | 'partial' | 'not_found';
  citations?: CorpusCitation[];
  searchedCourses?: string[];
  decisionMeta?: AskDecisionMeta;
  error?: string;
  createdAt: string;
}

export interface AskChatThread {
  id: string;
  title: string;
  courseScope: string;
  selectedCourseIds?: string[];
  createdAt: string;
  updatedAt: string;
  messages: ChatExchange[];
}

export type MoodleEventBucket =
  | 'overdue'
  | 'due_soon'
  | 'this_week'
  | 'upcoming'
  | 'submitted'
  | 'no_date';

export type MoodleSubmissionStatus = 'pending' | 'submitted' | 'draft' | 'unknown';

export type MoodleChangeCategory =
  | 'course_added'
  | 'course_removed'
  | 'course_link_added'
  | 'course_link_updated'
  | 'course_link_removed'
  | 'grade_new'
  | 'grade_updated'
  | 'event_new'
  | 'event_removed'
  | 'event_deadline_changed'
  | 'event_status_changed'
  | 'event_updated';

export interface MoodleCourse {
  courseId: number;
  fullname: string;
  shortname: string;
  lastSynced: string;
  channelUrl: string;
  channelTitle: string;
  channelPlatform: string;
}

export interface MoodleGradeItem {
  courseName: string;
  assignmentName: string;
  grade: number | null;
  maxGrade: number | null;
  percentage: string;
  gradeDate: string;
  courseId: number | null;
  itemId: number | null;
}

export interface MoodleUpcomingEvent {
  eventUid: string;
  courseId: number;
  courseName: string;
  title: string;
  eventType: 'assign' | 'quiz' | 'glossary' | 'forum' | 'workshop' | 'lesson' | 'calendar';
  dueAt: number | null;
  cutoffAt: number | null;
  allowFromAt: number | null;
  status: MoodleEventBucket;
  submissionStatus: MoodleSubmissionStatus;
  url: string;
  description: string;
  lastModified: number;
}

export interface MoodleChangeEvent {
  category: MoodleChangeCategory;
  courseName: string;
  title: string;
  previousValue: string;
  newValue: string;
  detectedAt: string;
  summaryText: string;
}

export interface MoodleCourseGradeSummary {
  courseName: string;
  courseId: number | null;
  totalAchieved: number;
  totalPossible: number;
  percentage: number;
  gradedCount: number;
  totalCount: number;
  items: MoodleGradeItem[];
}

export interface MoodleRawApiDump {
  wsfunction: string;
  transportMode: string;
  status: string;
  latencyMs: number;
  payloadJson: string;
  isError: boolean;
  capturedAt: string;
}

export interface MoodleSnapshotPayload {
  connected: boolean;
  useMock: boolean;
  username: string;
  baseUrl: string;
  lastSyncedAt: string;
  isInitialSync: boolean;
  courses: MoodleCourse[];
  grades: MoodleGradeItem[];
  gradeSummaries: MoodleCourseGradeSummary[];
  events: MoodleUpcomingEvent[];
  recentChanges: MoodleChangeEvent[];
}

export interface DatabaseBackupPayload {
  schemaVersion: number;
  appVersion?: string;
  includesFullCorpus?: boolean;
  includesMediaArchive?: boolean;
  exportedAt: string;
  chats: StoredChatRecord[];
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  reportState: AcademicReportState;
  completionMap: Record<string, CompletionStatus>;
  chatThreads: AskChatThread[];
  pendingRegeneration: boolean;
}

export type ReportJobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface ReportJobSummary {
  jobId: string;
  status: ReportJobStatus;
  stage: string;
  attempt: number;
  maxAttempts: number;
  activeModel?: string;
  provider?: 'gemini' | 'openai-compatible';
  referenceDate: string;
  error?: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  resultVersion?: number;
}

