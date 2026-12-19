import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { REPORT_REFERENCE_DATE } from '../data/academicReportData';
import { getCourseDisplayName } from '../lib/courseDisplay';
import {
  AcademicReportState,
  CompletionStatus,
  StoredPdfRecord,
  VoiceNoteItem,
} from '../types/academic';

interface ExecutiveReportViewProps {
  reportState: AcademicReportState;
  audios: VoiceNoteItem[];
  pdfs: StoredPdfRecord[];
  completionMap: Record<string, CompletionStatus>;
  courseNicknames?: Record<string, string>;
  pendingRegeneration: boolean;
  regenerating: boolean;
  compactMode?: boolean;
  onRegenerateReport: () => Promise<void>;
}

export function buildMarkdownReport(
  reportState: AcademicReportState,
  audios: VoiceNoteItem[],
  pdfs: StoredPdfRecord[],
  completionMap: Record<string, CompletionStatus>
): string {
  const lines: string[] = [];
  lines.push('# Reporte Ejecutivo de Entregas y Requisitos Académicos — UNETI (PNF Informática)');
  lines.push(`- **Versión del reporte:** v${reportState.version} (${reportState.generatedAt.slice(0, 16).replace('T', ' ')})`);
  lines.push(`- **Fecha de corte del análisis:** ${REPORT_REFERENCE_DATE}`);
  lines.push(
    `- **Cobertura del corpus:** ${reportState.auditStats.totalChatsAnalyzed} chats de Telegram (${reportState.auditStats.totalMessagesProcessed} mensajes), ${audios.length} audios y ${pdfs.length} documentos PDF`
  );
  lines.push('');
  lines.push('## Resumen Ejecutivo');
  lines.push(reportState.executiveSummary);
  lines.push('');

  lines.push('## 1. Cronograma Priorizado de Fechas Límite');
  lines.push('');
  lines.push('| Materia | Entrega | Fecha Límite | Prioridad | Canal | Estado Usuario |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const d of reportState.deadlines) {
    const st = completionMap[d.id] || 'pending';
    const stLabel = st === 'submitted' ? 'Entregado' : st === 'clarification' ? 'Por aclarar' : 'Pendiente';
    lines.push(
      `| ${d.courseName} | ${d.title} | ${d.displayDate} | ${d.severity.toUpperCase()} | ${d.submissionChannel} | ${stLabel} |`
    );
  }
  lines.push('');

  lines.push('## 2. Riesgos, Conflictos de Fechas y Puntos por Confirmar');
  lines.push('');
  for (const risk of reportState.discrepancies) {
    lines.push(`### ${risk.courseName} — ${risk.title}`);
    lines.push(`- **Severidad:** ${risk.severity.toUpperCase()}`);
    lines.push(`- **Detalle:** ${risk.conflictDetail}`);
    lines.push(`- **Fuentes:** ${risk.evidenceMessages}`);
    lines.push(`- **Acción recomendada:** ${risk.recommendedAction}`);
    lines.push('');
  }

  lines.push('## 3. Requisitos Técnicos, Equipos y Políticas por Materia');
  lines.push('');
  for (const c of reportState.courses) {
    lines.push(`### ${c.name} (${c.code}) — ${c.professor}`);
    lines.push(`- **Horario:** ${c.schedule}${c.scheduleChangeNote ? ` (${c.scheduleChangeNote})` : ''}`);
    lines.push(`- **Equipos:** ${c.teamPolicy}`);
    lines.push(`- **Canales:** ${c.submissionChannels.join('; ')}`);
    lines.push(`- **Política IA:** ${c.aiPolicy}`);
    lines.push('- **Requisitos de Proyecto:**');
    c.projectRequirements.forEach((r) => lines.push(`  - ${r}`));
    lines.push('- **Entregables Técnicos:**');
    c.technicalDeliverables.forEach((t) => lines.push(`  - ${t}`));
    lines.push('');
  }

  lines.push(`## 4. Documentos PDF Incorporados (${pdfs.length})`);
  lines.push('');
  for (const p of pdfs) {
    lines.push(`- **${p.title}** (${p.filename} · ${p.courseName}): ${p.summary}`);
  }
  lines.push('');

  lines.push(`## 5. Auditoría de Notas de Voz Analizadas (${audios.length})`);
  lines.push('');
  for (const v of audios) {
    lines.push(
      `- **${v.courseName}** (${v.recordedAt}, ${v.speaker}, ${v.isCustom ? 'Subido' : v.telegramMsgId}): ${v.verifiedSummary}`
    );
  }
  lines.push('');

  lines.push('## 6. Artefactos Pendientes No Incluidos en la Exportación');
  lines.push('');
  for (const m of reportState.missingArtifacts) {
    lines.push(`- **${m.courseName}** [${m.artifactType}] — *${m.artifactName}* (${m.sourceMessage}): ${m.context}`);
  }

  return lines.join('\n');
}

export const ExecutiveReportView: React.FC<ExecutiveReportViewProps> = ({
  reportState,
  audios,
  pdfs,
  completionMap,
  courseNicknames,
  pendingRegeneration,
  regenerating,
  compactMode = false,
  onRegenerateReport,
}) => {
  const cellPad = compactMode ? 'px-3 py-2 align-top' : 'px-3 py-3 align-top';
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    discrepancies: true,
    policies: false,
    sources: false,
    missing: false,
  });
  const toggleSection = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownReport(reportState, audios, pdfs, completionMap);
    triggerDownload(
      md,
      `reporte-academico-uneti-v${reportState.version}.md`,
      'text/markdown;charset=utf-8'
    );
  };

  const handleDownloadJson = () => {
    const payload = {
      ...reportState,
      deadlines: reportState.deadlines.map((d) => ({
        ...d,
        userStatus: completionMap[d.id] || 'pending',
      })),
      audios,
      pdfs: pdfs.map(({ pdfDataUrl: _omit, ...rest }) => rest),
    };
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `reporte-academico-uneti-v${reportState.version}.json`,
      'application/json;charset=utf-8'
    );
  };

  return (
    <div className="space-y-6">
      {/* Export & Regenerate Toolbar */}
      <div className="no-print flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827] lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <span className="font-mono font-semibold text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
              Versión v{reportState.version}
            </span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              Actualizado: {reportState.generatedAt.slice(0, 16).replace('T', ' ')}
            </span>
            {pendingRegeneration && (
              <>
                <span>·</span>
                <span className="font-medium text-[#D97706] dark:text-[#FBBF24]">Cambios pendientes de regenerar</span>
              </>
            )}
          </div>
          <h2 className="mt-0.5 font-display text-base font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            Informe Ejecutivo Consolidado
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={regenerating}
            onClick={() => void onRegenerateReport()}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
              pendingRegeneration
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] dark:border-[#3B82F6] dark:bg-[#172554]/60 dark:text-[#93C5FD] dark:hover:bg-[#1E3A8A]/70'
                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]'
            }`}
          >
            {regenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{regenerating ? 'Regenerando en 2.º plano...' : 'Regenerar Reporte'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
          >
            <Download className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
            <span>Descargar .md</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
          >
            <FileCode2 className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
            <span>Exportar JSON</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Imprimir / PDF</span>
          </button>
        </div>
      </div>

      {/* Printable Report Document Surface */}
      <article className="space-y-8 rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827] md:p-8">
        <header className="border-b border-[#E2E8F0] pb-6 dark:border-[#1F2937]">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
            <FileText className="h-4 w-4" />
            <span>Auditoría Académica UNETI · PNF en Informática</span>
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            Informe de Fechas Límite, Requisitos y Riesgos de Entrega
          </h1>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <span>
              Corte: <strong className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">{REPORT_REFERENCE_DATE}</strong>
            </span>
            <span>·</span>
            <span>
              Chats: <strong className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">{reportState.auditStats.totalChatsAnalyzed}</strong>
            </span>
            <span>·</span>
            <span>
              Mensajes: <strong className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">{reportState.auditStats.totalMessagesProcessed.toLocaleString()}</strong>
            </span>
            <span>·</span>
            <span>
              Audios: <strong className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">{audios.length}</strong>
            </span>
            <span>·</span>
            <span>
              PDFs: <strong className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">{pdfs.length}</strong>
            </span>
          </div>
        </header>

        {/* Section 1: Executive Summary */}
        <section className="print-break-inside-avoid space-y-3">
          <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            1. Síntesis Ejecutiva Regenerada
          </h2>
          <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
            {reportState.executiveSummary}
          </p>
        </section>

        {/* Section 2: Discrepancies & Risk Matrix */}
        <section className="print-break-inside-avoid space-y-3">
          <button
            type="button"
            onClick={() => toggleSection('discrepancies')}
            className="no-print flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#D97706] dark:text-[#FBBF24]" />
              <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                2. Riesgos y discrepancias ({reportState.discrepancies.length})
              </h2>
            </div>
            {openSections.discrepancies ? (
              <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            )}
          </button>
          <h2 className="hidden font-display text-lg font-bold text-[#0F172A] print:block">
            2. Riesgos y discrepancias ({reportState.discrepancies.length})
          </h2>
          {openSections.discrepancies && (
            <div className="overflow-x-auto rounded-md border border-[#E2E8F0] dark:border-[#334155]">
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#64748B] dark:border-[#1F2937] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                    <th className="px-3 py-2.5">Materia</th>
                    <th className="px-3 py-2.5">Conflicto / riesgo</th>
                    <th className="px-3 py-2.5">Evidencia</th>
                    <th className="px-3 py-2.5">Acción recomendada</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                  {reportState.discrepancies.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-[#64748B] dark:text-[#94A3B8]">
                        No se detectaron conflictos activos entre fuentes.
                      </td>
                    </tr>
                  ) : (
                    reportState.discrepancies.map((risk) => (
                      <tr key={risk.id}>
                        <td className={`${cellPad} font-medium text-[#0F172A] dark:text-[#F1F5F9]`}>
                          <span title={risk.courseName}>
                            {getCourseDisplayName(
                              { id: risk.courseId, name: risk.courseName },
                              courseNicknames
                            )}
                          </span>
                          <div
                            className={`mt-0.5 font-mono text-[11px] ${
                              risk.severity === 'high'
                                ? 'text-[#DC2626] dark:text-[#F87171]'
                                : risk.severity === 'medium'
                                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                                  : 'text-[#64748B] dark:text-[#94A3B8]'
                            }`}
                          >
                            Riesgo {risk.severity === 'high' ? 'alto' : risk.severity === 'medium' ? 'medio' : 'bajo'}
                          </div>
                        </td>
                        <td className={`${cellPad} text-[#334155] dark:text-[#CBD5E1]`}>
                          <div className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">{risk.title}</div>
                          <p className="mt-0.5 leading-relaxed">{risk.conflictDetail}</p>
                        </td>
                        <td className={`max-w-[180px] break-words font-mono text-[#475569] tabular-nums dark:text-[#94A3B8] ${cellPad}`}>
                          {risk.evidenceMessages}
                        </td>
                        <td className={`${cellPad} leading-relaxed text-[#334155] dark:text-[#CBD5E1]`}>
                          {risk.recommendedAction}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Section 3: Team Rules & Submission Channels Matrix */}
        <section className="print-break-inside-avoid space-y-3">
          <button
            type="button"
            onClick={() => toggleSection('policies')}
            className="no-print flex w-full items-center justify-between gap-2 text-left"
          >
            <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              3. Reglas de equipos y canales ({reportState.courses.length})
            </h2>
            {openSections.policies ? (
              <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            )}
          </button>
          <h2 className="hidden font-display text-lg font-bold text-[#0F172A] print:block">
            3. Reglas de equipos y canales ({reportState.courses.length})
          </h2>
          {openSections.policies && (
            <div className="overflow-x-auto rounded-md border border-[#E2E8F0] dark:border-[#334155]">
              <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#64748B] dark:border-[#1F2937] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                    <th className="px-3 py-2.5">Materia y docente</th>
                    <th className="px-3 py-2.5">Horario</th>
                    <th className="px-3 py-2.5">Equipos</th>
                    <th className="px-3 py-2.5">Canal principal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                  {reportState.courses.map((c) => (
                    <tr key={c.id}>
                      <td className={cellPad}>
                        <div className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]" title={c.name}>
                          {getCourseDisplayName(c, courseNicknames)}
                        </div>
                        <div className="mt-0.5 text-[#64748B] dark:text-[#94A3B8]">{c.professor}</div>
                      </td>
                      <td className={`${cellPad} text-[#334155] dark:text-[#CBD5E1]`}>{c.schedule}</td>
                      <td className={`${cellPad} text-[#334155] dark:text-[#CBD5E1]`}>{c.teamPolicy}</td>
                      <td className={`${cellPad} text-[#334155] dark:text-[#CBD5E1]`}>
                        {c.submissionChannels[0] || 'No especificado'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Section 4: Incorporated PDFs & Audios */}
        <section className="print-break-inside-avoid space-y-3">
          <button
            type="button"
            onClick={() => toggleSection('sources')}
            className="no-print flex w-full items-center justify-between gap-2 text-left"
          >
            <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              4. Documentos y audios ({pdfs.length} PDFs · {audios.length} audios)
            </h2>
            {openSections.sources ? (
              <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
            )}
          </button>
          <h2 className="hidden font-display text-lg font-bold text-[#0F172A] print:block">
            4. Documentos y audios ({pdfs.length} PDFs · {audios.length} audios)
          </h2>
          {openSections.sources && (
            <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#334155]">
              {pdfs.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No hay documentos PDF incorporados todavía.
                </div>
              ) : (
                pdfs.map((p) => (
                  <div key={p.id} className="px-4 py-3 text-xs">
                    <div className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      {p.title}{' '}
                      <span className="font-mono font-normal text-[#64748B] dark:text-[#94A3B8]">
                        ({p.filename})
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[#475569] dark:text-[#94A3B8]">
                      {p.summary}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Section 5: Missing / Unexported Files Audit */}
        {reportState.missingArtifacts.length > 0 && (
          <section className="print-break-inside-avoid space-y-3">
            <button
              type="button"
              onClick={() => toggleSection('missing')}
              className="no-print flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
                <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  5. Artefactos faltantes ({reportState.missingArtifacts.length})
                </h2>
              </div>
              {openSections.missing ? (
                <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              )}
            </button>
            <h2 className="hidden font-display text-lg font-bold text-[#0F172A] print:block">
              5. Artefactos faltantes ({reportState.missingArtifacts.length})
            </h2>
            {openSections.missing && (
              <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#334155]">
                {reportState.missingArtifacts.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-1 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {item.artifactName}
                      </span>
                      <span className="mx-1.5 text-[#94A3B8] dark:text-[#64748B]">·</span>
                      <span className="text-[#475569] dark:text-[#CBD5E1]" title={item.courseName}>
                        {getCourseDisplayName({ name: item.courseName }, courseNicknames)}
                      </span>
                      <div className="mt-0.5 text-[#64748B] dark:text-[#94A3B8]">{item.context}</div>
                    </div>
                    <div className="shrink-0 font-mono text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                      {item.artifactType} · {item.sourceMessage}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </article>
    </div>
  );
};
