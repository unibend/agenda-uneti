import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  HelpCircle,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { REPORT_REFERENCE_DATE } from '../data/academicReportData';
import {
  AcademicReportState,
  CompletionStatus,
  CourseId,
  DeadlineItem,
  DeadlineSeverity,
} from '../types/academic';

interface DeadlinesViewProps {
  reportState: AcademicReportState;
  completionMap: Record<string, CompletionStatus>;
  pendingRegeneration: boolean;
  regenerating: boolean;
  compactMode?: boolean;
  onToggleCompletion: (id: string) => void;
  onSelectCourse: (courseId: CourseId) => void;
  onRegenerateReport: () => Promise<void>;
}

const SEVERITY_LABEL: Record<DeadlineSeverity, string> = {
  critical: 'Crítico',
  upcoming: 'Próximo',
  unconfirmed: 'Sin confirmar',
  postponed: 'Pospuesto',
  ongoing: 'En curso / abierto',
};

const SEVERITY_TEXT_CLASS: Record<DeadlineSeverity, string> = {
  critical: 'text-[#DC2626] dark:text-[#F87171] font-semibold',
  upcoming: 'text-[#D97706] dark:text-[#FBBF24] font-semibold',
  unconfirmed: 'text-[#B45309] dark:text-[#FCD34D] font-medium',
  postponed: 'text-[#2563EB] dark:text-[#60A5FA] font-medium',
  ongoing: 'text-[#475569] dark:text-[#94A3B8] font-medium',
};

const STATUS_DISPLAY: Record<
  CompletionStatus,
  { label: string; colorClass: string; Icon: typeof Clock }
> = {
  pending: {
    label: 'Pendiente',
    colorClass: 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]',
    Icon: Clock,
  },
  submitted: {
    label: 'Entregado',
    colorClass: 'text-[#16A34A] dark:text-[#4ADE80] font-medium',
    Icon: CheckCircle2,
  },
  clarification: {
    label: 'Por aclarar',
    colorClass: 'text-[#D97706] dark:text-[#FBBF24] font-medium',
    Icon: HelpCircle,
  },
};

export const DeadlinesView: React.FC<DeadlinesViewProps> = ({
  reportState,
  completionMap,
  pendingRegeneration,
  regenerating,
  compactMode = false,
  onToggleCompletion,
  onSelectCourse,
  onRegenerateReport,
}) => {
  const thPad = compactMode ? 'px-3 py-2' : 'px-3 py-3';
  const tdPad = compactMode ? 'px-3 py-2 align-top' : 'px-3 py-3.5 align-top';
  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const { deadlines, courses, discrepancies, auditStats } = reportState;

  const filteredDeadlines = useMemo(() => {
    return deadlines.filter((item) => {
      if (courseFilter !== 'all' && item.courseId !== courseFilter) return false;
      if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const haystack = [
          item.title,
          item.courseName,
          item.submissionChannel,
          item.displayDate,
          ...item.requirements,
          item.discrepancyNote || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [deadlines, courseFilter, severityFilter, searchQuery]);

  const metrics = useMemo(() => {
    const imminent = deadlines.filter(
      (d) => d.severity === 'critical' || d.severity === 'upcoming'
    ).length;
    const completed = deadlines.filter((d) => completionMap[d.id] === 'submitted').length;
    return {
      imminent,
      completed,
      total: deadlines.length,
      conflicts: discrepancies.length,
      messages: auditStats.totalMessagesProcessed,
      audios: auditStats.totalVoiceFilesAvailable,
      pdfs: auditStats.totalPdfDocuments,
    };
  }, [deadlines, discrepancies, auditStats, completionMap]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderSeverityIcon = (severity: DeadlineSeverity) => {
    if (severity === 'critical' || severity === 'unconfirmed') {
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0" />;
    }
    return <Clock className="h-3.5 w-3.5 shrink-0" />;
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
          <div className="text-xs font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Entregas Inminentes
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-[#DC2626] tabular-nums dark:text-[#F87171]">
              {metrics.imminent}
            </span>
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">tareas prioritarias</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
          <div className="text-xs font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Avance de Checklist
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
              {metrics.completed}/{metrics.total}
            </span>
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">entregadas</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
          <div className="text-xs font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Conflictos Detectados
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-[#D97706] tabular-nums dark:text-[#FBBF24]">
              {metrics.conflicts}
            </span>
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">discrepancias activas</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
          <div className="text-xs font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Corpus Integrado
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
              {metrics.messages.toLocaleString()}
            </span>
            <span className="text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
              msgs · {metrics.audios} audios · {metrics.pdfs} PDFs
            </span>
          </div>
        </div>
      </div>

      {/* Pending Regeneration Banner */}
      {pendingRegeneration && (
        <div className="flex flex-col gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-4 dark:border-[#1E3A8A] dark:bg-[#172554]/50 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-[#1E40AF] dark:text-[#93C5FD]">
              Fuentes actualizadas sin regenerar
            </div>
            <p className="mt-0.5 text-xs text-[#1E3A8A] dark:text-[#BFDBFE]">
              Hay chats, audios, PDFs o datos de UNETI Moodle recientes que aún no se han sintetizado en esta tabla.
            </p>
          </div>
          <button
            type="button"
            disabled={regenerating}
            onClick={() => void onRegenerateReport()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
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

      {/* Imminent Action Alert Band */}
      {metrics.imminent > 0 && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 dark:border-[#7F1D1D] dark:bg-[#450A0A]/60">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
            <div>
              <h2 className="text-sm font-semibold text-[#991B1B] dark:text-[#FCA5A5]">
                Ventana prioritaria activa (corte {REPORT_REFERENCE_DATE} · v{reportState.version})
              </h2>
              <p className="mt-0.5 text-xs text-[#7F1D1D] dark:text-[#FECACA]">
                Tienes {metrics.imminent} entrega(s) marcada(s) como crítica o próxima en el cronograma consolidado. Revisa canales de envío y conflictos antes del cierre.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-3 dark:border-[#1F2937] dark:bg-[#111827] lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por tarea, materia, canal o requisito..."
            className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B] dark:focus:bg-[#0F172A]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            <Filter className="h-3.5 w-3.5" />
            <span>Filtrar:</span>
          </div>
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Filtrar por materia"
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="all">Todas las materias ({courses.length})</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="Filtrar por prioridad"
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="all">Todas las prioridades</option>
            <option value="critical">Crítico</option>
            <option value="upcoming">Próximo</option>
            <option value="unconfirmed">Sin confirmar</option>
            <option value="postponed">Pospuesto</option>
            <option value="ongoing">En curso / abierto</option>
          </select>
        </div>
      </div>

      {/* Master Deadlines Table */}
      <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:border-[#1F2937] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                <th className={`w-8 ${thPad}`} />
                <th className={thPad}>Materia &amp; Entrega</th>
                <th className={`whitespace-nowrap ${thPad}`}>Fecha Límite</th>
                <th className={`whitespace-nowrap ${thPad}`}>Prioridad</th>
                <th className={thPad}>Canal de Entrega</th>
                <th className={`whitespace-nowrap text-right ${thPad}`}>Estado Personal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
              {filteredDeadlines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
                    {deadlines.length === 0
                      ? 'Aún no hay entregas cargadas. Agrega fuentes académicas o sincroniza Moodle y regenera el reporte para construir tu cronograma.'
                      : 'No hay entregas que coincidan con el filtro aplicado.'}
                  </td>
                </tr>
              ) : (
                filteredDeadlines.map((item: DeadlineItem) => {
                  const isExpanded = Boolean(expandedIds[item.id]);
                  const userStatus = completionMap[item.id] || 'pending';
                  const statusCfg = STATUS_DISPLAY[userStatus];
                  const StatusIcon = statusCfg.Icon;
                  const sevClass = SEVERITY_TEXT_CLASS[item.severity] || SEVERITY_TEXT_CLASS.ongoing;
                  const sevLabel = SEVERITY_LABEL[item.severity] || 'En curso';

                  return (
                    <React.Fragment key={item.id}>
                      <tr className="transition-colors hover:bg-[#F8FAFC]/80 dark:hover:bg-[#1E293B]/40">
                        <td className={tdPad}>
                          <button
                            type="button"
                            onClick={() => toggleExpand(item.id)}
                            aria-label={isExpanded ? 'Contraer detalles' : 'Expandir detalles'}
                            className="rounded p-1 text-[#64748B] hover:bg-[#E2E8F0]/60 hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#334155] dark:hover:text-[#F1F5F9]"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className={tdPad}>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                            <button
                              type="button"
                              onClick={() => onSelectCourse(item.courseId)}
                              className="font-mono font-semibold text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                            >
                              {item.courseCode}
                            </button>
                            <span>·</span>
                            <span>{item.courseName}</span>
                            {item.weight && (
                              <>
                                <span>·</span>
                                <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                                  {item.weight}
                                </span>
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleExpand(item.id)}
                            className="mt-1 text-left font-medium text-[#0F172A] hover:text-[#2563EB] dark:text-[#F1F5F9] dark:hover:text-[#60A5FA]"
                          >
                            {item.title}
                          </button>
                          {item.discrepancyNote && (
                            <div className="mt-1 flex items-center gap-1.5 text-xs text-[#B45309] dark:text-[#FCD34D]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Requiere verificación por conflicto en fuentes</span>
                            </div>
                          )}
                        </td>
                        <td className={`whitespace-nowrap font-mono text-xs font-medium text-[#0F172A] tabular-nums dark:text-[#F1F5F9] ${tdPad}`}>
                          {item.displayDate}
                        </td>
                        <td className={`whitespace-nowrap ${tdPad}`}>
                          <span className={`inline-flex items-center gap-1.5 text-xs ${sevClass}`}>
                            {renderSeverityIcon(item.severity)}
                            <span>{sevLabel}</span>
                          </span>
                        </td>
                        <td className={`text-xs text-[#475569] dark:text-[#CBD5E1] ${tdPad}`}>
                          <div>{item.submissionChannel}</div>
                          <div className="mt-0.5 text-[#64748B] dark:text-[#94A3B8]">{item.modality}</div>
                        </td>
                        <td className={`whitespace-nowrap text-right ${tdPad}`}>
                          <button
                            type="button"
                            onClick={() => onToggleCompletion(item.id)}
                            title="Haz clic para alternar estado (Pendiente / Entregado / Por aclarar)"
                            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs transition-colors hover:border-[#CBD5E1] dark:border-[#334155] dark:bg-[#1E293B] dark:hover:border-[#475569] ${statusCfg.colorClass}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                            <span>{statusCfg.label}</span>
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F8FAFC] dark:bg-[#0F172A]/70">
                          <td colSpan={6} className="px-6 py-4">
                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                              <div className="lg:col-span-2">
                                <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                                  Requisitos Extraídos
                                </div>
                                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                                  {item.requirements.map((req, idx) => (
                                    <li key={idx} className="flex items-start gap-2">
                                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#64748B] dark:bg-[#94A3B8]" />
                                      <span>{req}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>

                              <div className="space-y-3 border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937] lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                                <div>
                                  <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                                    Trazabilidad
                                  </div>
                                  <div className="mt-1 font-mono text-xs text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                                    Fuentes: {item.sourceMessages}
                                  </div>
                                </div>

                                {item.discrepancyNote && (
                                  <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/60 dark:text-[#FDE68A]">
                                    <div className="font-semibold">Nota de conflicto / prórroga</div>
                                    <p className="mt-1 leading-relaxed">{item.discrepancyNote}</p>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
