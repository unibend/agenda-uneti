import {
  AcademicReportState,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';

export function getCurrentReferenceDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export const REPORT_REFERENCE_DATE = getCurrentReferenceDate();

export function createEmptyReportState(referenceDate = getCurrentReferenceDate()): AcademicReportState {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    generatedBy: 'blank-slate',
    executiveSummary:
      'Espacio académico inicializado en blanco. Sincroniza tu aula de UNETI o importa archivos en Configuración para generar tu reporte consolidado.',
    auditStats: {
      totalChatsAnalyzed: 0,
      totalMessagesProcessed: 0,
      totalVoiceFilesAvailable: 0,
      totalPdfDocuments: 0,
      unexportedVoiceNotesCount: 0,
      unexportedPdfCount: 0,
      dateWindow: referenceDate,
    },
    deadlines: [],
    courses: [],
    discrepancies: [],
    missingArtifacts: [],
  };
}

export const INITIAL_REPORT_STATE: AcademicReportState = createEmptyReportState();

export const VOICE_NOTES: VoiceNoteItem[] = [];

export const SEEDED_PDFS: StoredPdfRecord[] = [];
