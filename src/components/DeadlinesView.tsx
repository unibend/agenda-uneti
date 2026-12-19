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
  getCourseDisplayCode,
  getCourseDisplayName,
} from '../lib/courseDisplay';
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
  courseNicknames?: Record<string, string>;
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
  ongoing: 'En curso',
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

type StatusFilter = 'all' | 'pending' | 'submitted' | 'clarification' | 'urgent';

export const DeadlinesView: React.FC<DeadlinesViewProps> = ({
  reportState,
  completionMap,
  courseNicknames,
  pendingRegeneration,
  regenerating,
  compactMode = false,
  onToggleCompletion,
  onSelectCourse,
  onRegenerateReport,
}) => {
  const thPad = compactMode ? 'px-3 py-2' : 'px-3 py-2.5';
  const tdPad = compactMode ? 'px-3 py-2 align-top' : 'px-3 py-3 align-top';

  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const { deadlines, courses, discrepancies, auditStats } = reportState;

  const courseById = useMemo(() => {
    const map = new Map<string, (typeof courses)[number]>();
    for (const c of courses) map.set(c.id, c);
    return map;
  }, [courses]);

  const metrics = useMemo(() => {
    let submitted = 0;
    let clarification = 0;
    let pending = 0;
    let activeUrgent = 0;

    for (const d of deadlines) {
      const st = completionMap[d.id] || 'pending';
      if (st === 'submitted') {
        submitted += 1;
      } else if (st === 'clarification') {
        clarification += 1;
        if (d.severity === 'critical' || d.severity === 'upcoming') {
          activeUrgent += 1;
        }
      } else {
        pending += 1;
        if (d.severity === 'critical' || d.severity === 'upcoming') {
          activeUrgent += 1;
        }
      }
    }

    const total = deadlines.length;
    const progressPct = total > 0 ? Math.round((submitted / total) * 100) : 0;

    return {
      activeUrgent,
      pending,
      submitted,
      clarification,
      total,
      progressPct,
      conflicts: discrepancies.length,
      messages: auditStats.totalMessagesProcessed,
      audios: auditStats.totalVoiceFilesAvailable,
      pdfs: auditStats.totalPdfDocuments,
    };
  }, [deadlines, discrepancies, auditStats, completionMap]);

  const filteredDeadlines = useMemo(() => {
    return deadlines.filter((item) => {
      if (courseFilter !== 'all' && item.courseId !== courseFilter) return false;
      if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
      const userStatus = completionMap[item.id] || 'pending';
      if (statusFilter === 'pending' && userStatus !== 'pending') return false;
      if (statusFilter === 'submitted' && userStatus !== 'submitted') return false;
      if (statusFilter === 'clarification' && userStatus !== 'clarification') return false;
      if (
        statusFilter === 'urgent' &&
        !(
          userStatus !== 'submitted' &&
          (item.severity === 'critical' || item.severity === 'upcoming')
        )
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const cObj = courseById.get(item.courseId);
        const nick = getCourseDisplayName(
          cObj || { id: item.courseId, code: item.courseCode, name: item.courseName },
          courseNicknames
        );
        const haystack = [
          item.title,
          item.courseName,
          nick,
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
  }, [
    deadlines,
    courseFilter,
    severityFilter,
    statusFilter,
    searchQuery,
    completionMap,
    courseById,
    courseNicknames,
  ]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleStatusCard = (next: StatusFilter) => {
    setStatusFilter((prev) => (prev === next ? 'all' : next));
  };

  const renderSeverityIcon = (severity: DeadlineSeverity) => {
    if (severity === 'critical' || severity === 'unconfirmed') {
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0" />;
    }
    return <Clock className="h-3.5 w-3.5 shrink-0" />;
  };

  return (
    <div className="space-y-5">
      {/* Live Interactive Status KPI Strip */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => toggleStatusCard('urgent')}
            className={`rounded-lg border p-3.5 text-left transition-colors ${
              statusFilter === 'urgent'
                ? 'border-[#DC2626] bg-[#FEF2F2] dark:border-[#F87171] dark:bg-[#450A0A]/50'
                : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:border-[#334155]'
            }`}
          >
            <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Urgentes activas
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-bold text-[#DC2626] tabular-nums dark:text-[#F87171]">
                {metrics.activeUrgent}
              </span>
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">sin entregar</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleStatusCard('pending')}
            className={`rounded-lg border p-3.5 text-left transition-colors ${
              statusFilter === 'pending'
                ? 'border-[#2563EB] bg-[#EFF6FF] dark:border-[#60A5FA] dark:bg-[#172554]/50'
                : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:border-[#334155]'
            }`}
          >
            <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Pendientes
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-bold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                {metrics.pending}
              </span>
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">por hacer</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleStatusCard('submitted')}
            className={`rounded-lg border p-3.5 text-left transition-colors ${
              statusFilter === 'submitted'
                ? 'border-[#16A34A] bg-[#F0FDF4] dark:border-[#4ADE80] dark:bg-[#052E16]/50'
                : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:border-[#334155]'
            }`}
          >
            <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Entregadas
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-bold text-[#16A34A] tabular-nums dark:text-[#4ADE80]">
                {metrics.submitted}
              </span>
              <span className="text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                de {metrics.total}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleStatusCard('clarification')}
            className={`rounded-lg border p-3.5 text-left transition-colors ${
              statusFilter === 'clarification'
                ? 'border-[#D97706] bg-[#FFFBEB] dark:border-[#FBBF24] dark:bg-[#451A03]/50'
                : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:border-[#334155]'
            }`}
          >
            <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Por aclarar
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-bold text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                {metrics.clarification}
              </span>
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">dudas</span>
            </div>
          </button>

          <div className="col-span-2 rounded-lg border border-[#E2E8F0] bg-white p-3.5 sm:col-span-1 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Conflictos / Corpus
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-bold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                {metrics.conflicts}
              </span>
              <span className="truncate text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                · {metrics.messages.toLocaleString()} msgs
              </span>
            </div>
          </div>
        </div>

        {/* Inline Progress Bar */}
        {metrics.total > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs dark:border-[#1F2937] dark:bg-[#111827]">
            <span className="shrink-0 font-medium text-[#475569] dark:text-[#CBD5E1]">
              Progreso de entregas
            </span>
            <div className="h-2 min-w-[120px] flex-1 overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
              <div
                className="h-full rounded-full bg-[#16A34A] transition-all duration-300 dark:bg-[#4ADE80]"
                style={{ width: `${metrics.progressPct}%` }}
              />
            </div>
            <span className="shrink-0 font-mono font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
              {metrics.progressPct}%
            </span>
            <span className="hidden text-[#64748B] tabular-nums sm:inline dark:text-[#94A3B8]">
              {metrics.audios} audios · {metrics.pdfs} PDFs · v{reportState.version}
            </span>
          </div>
        )}
      </div>

      {/* Pending Regeneration Banner */}
      {pendingRegeneration && (
        <div className="flex flex-col gap-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 dark:border-[#1E3A8A] dark:bg-[#172554]/50 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-[#1E40AF] dark:text-[#93C5FD]">
              Fuentes actualizadas sin regenerar
            </div>
            <p className="mt-0.5 text-xs text-[#1E3A8A] dark:text-[#BFDBFE]">
              Regenera el reporte para integrar los últimos chats, audios, PDFs o cambios de Moodle.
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

      {/* Compact Active Priority Alert */}
      {metrics.activeUrgent > 0 && statusFilter !== 'submitted' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs dark:border-[#7F1D1D] dark:bg-[#450A0A]/50">
          <div className="flex items-center gap-2 text-[#991B1B] dark:text-[#FCA5A5]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
            <span>
              <strong>{metrics.activeUrgent}</strong> entrega{metrics.activeUrgent === 1 ? '' : 's'} urgente{metrics.activeUrgent === 1 ? '' : 's'} sin completar (corte {REPORT_REFERENCE_DATE}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => toggleStatusCard('urgent')}
            className="whitespace-nowrap font-medium text-[#DC2626] hover:underline dark:text-[#F87171]"
          >
            {statusFilter === 'urgent' ? 'Mostrar todas' : 'Ver urgentes'}
          </button>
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
            placeholder="Buscar tarea, materia, canal o fecha..."
            className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:placeholder:text-[#64748B]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            <Filter className="h-3.5 w-3.5" />
          </div>
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Filtrar por materia"
            className="max-w-[200px] rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="all">Todas ({courses.length})</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {getCourseDisplayName(c, courseNicknames)}
              </option>
            ))}
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="Filtrar por prioridad"
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="all">Prioridad: todas</option>
            <option value="critical">Crítico</option>
            <option value="upcoming">Próximo</option>
            <option value="unconfirmed">Sin confirmar</option>
            <option value="postponed">Pospuesto</option>
            <option value="ongoing">En curso</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="Filtrar por estado personal"
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9]"
          >
            <option value="all">Estado: todos</option>
            <option value="urgent">Urgentes activas</option>
            <option value="pending">Pendientes</option>
            <option value="submitted">Entregadas</option>
            <option value="clarification">Por aclarar</option>
          </select>
        </div>
      </div>

      {/* Master Deadlines Table */}
      <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#64748B] dark:border-[#1F2937] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                <th className={`w-9 ${thPad}`} />
                <th className={thPad}>Materia y entrega</th>
                <th className={`whitespace-nowrap ${thPad}`}>Fecha límite</th>
                <th className={`whitespace-nowrap ${thPad}`}>Prioridad</th>
                <th className={thPad}>Canal</th>
                <th className={`whitespace-nowrap text-right ${thPad}`}>Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
              {filteredDeadlines.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-10 text-center text-sm text-[#64748B] dark:text-[#94A3B8]"
                  >
                    {deadlines.length === 0
                      ? 'Aún no hay entregas cargadas. Agrega fuentes académicas o sincroniza Moodle y regenera el reporte.'
                      : 'No hay entregas que coincidan con el filtro aplicado.'}
                  </td>
                </tr>
              ) : (
                filteredDeadlines.map((item: DeadlineItem) => {
                  const isExpanded = Boolean(expandedIds[item.id]);
                  const userStatus = completionMap[item.id] || 'pending';
                  const statusCfg = STATUS_DISPLAY[userStatus];
                  const StatusIcon = statusCfg.Icon;
                  const sevClass =
                    SEVERITY_TEXT_CLASS[item.severity] || SEVERITY_TEXT_CLASS.ongoing;
                  const sevLabel = SEVERITY_LABEL[item.severity] || 'En curso';
                  const courseObj = courseById.get(item.courseId);
                  const shortName = getCourseDisplayName(
                    courseObj || {
                      id: item.courseId,
                      code: item.courseCode,
                      name: item.courseName,
                    },
                    courseNicknames
                  );
                  const shortCode = getCourseDisplayCode(
                    courseObj || {
                      id: item.courseId,
                      code: item.courseCode,
                      name: item.courseName,
                    }
                  );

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
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                            <button
                              type="button"
                              title={courseObj?.name || item.courseName}
                              onClick={() => onSelectCourse(item.courseId)}
                              className="font-semibold text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                            >
                              {shortName}
                            </button>
                            <span className="font-mono text-[11px] opacity-70">({shortCode})</span>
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
                            className={`mt-1 block text-left text-sm font-medium hover:text-[#2563EB] dark:hover:text-[#60A5FA] ${
                              userStatus === 'submitted'
                                ? 'text-[#64748B] line-through dark:text-[#94A3B8]'
                                : 'text-[#0F172A] dark:text-[#F1F5F9]'
                            }`}
                          >
                            {item.title}
                          </button>
                          {item.discrepancyNote && (
                            <div className="mt-1 flex items-center gap-1.5 text-xs text-[#B45309] dark:text-[#FCD34D]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Conflicto en fuentes — clic para revisar</span>
                            </div>
                          )}
                        </td>
                        <td
                          className={`whitespace-nowrap font-mono text-xs font-medium text-[#0F172A] tabular-nums dark:text-[#F1F5F9] ${tdPad}`}
                        >
                          {item.displayDate}
                        </td>
                        <td className={`whitespace-nowrap ${tdPad}`}>
                          <span className={`inline-flex items-center gap-1.5 text-xs ${sevClass}`}>
                            {renderSeverityIcon(item.severity)}
                            <span>{sevLabel}</span>
                          </span>
                        </td>
                        <td className={`max-w-[180px] text-xs text-[#475569] dark:text-[#CBD5E1] ${tdPad}`}>
                          <div className="truncate" title={item.submissionChannel}>
                            {item.submissionChannel}
                          </div>
                          <div className="mt-0.5 truncate text-[#64748B] dark:text-[#94A3B8]" title={item.modality}>
                            {item.modality}
                          </div>
                        </td>
                        <td className={`whitespace-nowrap text-right ${tdPad}`}>
                          <button
                            type="button"
                            onClick={() => onToggleCompletion(item.id)}
                            title="Alternar: Pendiente / Entregado / Por aclarar"
                            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs transition-colors hover:border-[#CBD5E1] dark:border-[#334155] dark:bg-[#1E293B] dark:hover:border-[#475569] ${statusCfg.colorClass}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                            <span>{statusCfg.label}</span>
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F8FAFC] dark:bg-[#0F172A]/70">
                          <td colSpan={6} className="px-5 py-4">
                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                              <div className="lg:col-span-2">
                                <div className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                                  Requisitos ({item.requirements.length})
                                </div>
                                {item.requirements.length === 0 ? (
                                  <p className="mt-1.5 text-xs text-[#94A3B8] dark:text-[#64748B]">
                                    Sin detalles adicionales registrados.
                                  </p>
                                ) : (
                                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                                    {item.requirements.map((req, idx) => (
                                      <li key={idx} className="flex items-start gap-2">
                                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#64748B] dark:bg-[#94A3B8]" />
                                        <span>{req}</span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              <div className="space-y-3 border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937] lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                                <div>
                                  <div className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                                    Trazabilidad
                                  </div>
                                  <div className="mt-1 break-words font-mono text-xs text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                                    {item.sourceMessages}
                                  </div>
                                </div>

                                {item.discrepancyNote && (
                                  <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/60 dark:text-[#FDE68A]">
                                    <div className="font-semibold">Conflicto / prórroga</div>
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
