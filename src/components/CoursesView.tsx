import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FileWarning,
  Pencil,
  RotateCcw,
  Send,
  ShieldCheck,
  Terminal,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  autoShortenCourseName,
  getCourseDisplayCode,
  getCourseDisplayName,
} from '../lib/courseDisplay';
import { CourseDetail, CourseId } from '../types/academic';

interface CoursesViewProps {
  courses: CourseDetail[];
  selectedCourseId: CourseId;
  courseNicknames?: Record<string, string>;
  onSelectCourse: (id: CourseId) => void;
  onRenameCourse?: (courseId: string, nextNickname: string | null) => Promise<void>;
}

interface CollapsibleListCardProps {
  title: string;
  count: number;
  icon: React.ReactNode;
  items: string[];
  emptyText: string;
  expanded: boolean;
  onToggle: () => void;
  tone?: 'default' | 'warning' | 'muted';
  dotClass?: string;
}

const PREVIEW_COUNT = 2;

const CollapsibleListCard: React.FC<CollapsibleListCardProps> = ({
  title,
  count,
  icon,
  items,
  emptyText,
  expanded,
  onToggle,
  tone = 'default',
  dotClass = 'bg-[#2563EB] dark:bg-[#60A5FA]',
}) => {
  const hasItems = items.length > 0;
  const visibleItems = expanded ? items : items.slice(0, PREVIEW_COUNT);
  const hiddenCount = Math.max(0, items.length - PREVIEW_COUNT);

  const surfaceClass =
    tone === 'warning'
      ? 'border-[#FDE68A] bg-[#FFFBEB] dark:border-[#78350F] dark:bg-[#451A03]/45'
      : tone === 'muted'
        ? 'border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#0F172A]'
        : 'border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]';

  const headingClass =
    tone === 'warning'
      ? 'text-[#92400E] dark:text-[#FDE68A]'
      : 'text-[#0F172A] dark:text-[#F1F5F9]';

  const bodyClass =
    tone === 'warning'
      ? 'text-[#78350F] dark:text-[#FDE68A]/90'
      : 'text-[#334155] dark:text-[#CBD5E1]';

  return (
    <section className={`rounded-lg border p-4 ${surfaceClass}`}>
      <button
        type="button"
        onClick={onToggle}
        disabled={!hasItems}
        className="flex w-full items-center justify-between gap-3 text-left disabled:cursor-default"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0">{icon}</span>
          <h3 className={`truncate text-sm font-semibold ${headingClass}`}>{title}</h3>
          <span className="shrink-0 font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
            {count}
          </span>
        </div>
        {hasItems && (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            {expanded ? (
              <>
                <span className="hidden sm:inline">Contraer</span>
                <ChevronDown className="h-4 w-4" />
              </>
            ) : (
              <>
                {hiddenCount > 0 && <span className="hidden sm:inline">+{hiddenCount} más</span>}
                <ChevronRight className="h-4 w-4" />
              </>
            )}
          </span>
        )}
      </button>

      {!hasItems ? (
        <p className="mt-2 text-xs text-[#94A3B8] dark:text-[#64748B]">{emptyText}</p>
      ) : (
        <div className="mt-3 space-y-2">
          <ul className={`space-y-2 text-xs leading-relaxed sm:text-sm ${bodyClass}`}>
            {visibleItems.map((entry, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                <span className={expanded ? '' : 'line-clamp-2'}>{entry}</span>
              </li>
            ))}
          </ul>
          {!expanded && hiddenCount > 0 && (
            <button
              type="button"
              onClick={onToggle}
              className="text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              Ver {hiddenCount} elemento{hiddenCount === 1 ? '' : 's'} restante
              {hiddenCount === 1 ? '' : 's'}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

export const CoursesView: React.FC<CoursesViewProps> = ({
  courses,
  selectedCourseId,
  courseNicknames,
  onSelectCourse,
  onRenameCourse,
}) => {
  const course = courses.find((c) => c.id === selectedCourseId) || courses[0];

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    requirements: true,
    deliverables: false,
    grading: false,
    channels: false,
    aiPolicy: false,
    risks: false,
    unexported: false,
  });

  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  // Snap selection if course list changes after regeneration or bulk delete
  useEffect(() => {
    if (courses.length > 0 && !courses.some((c) => c.id === selectedCourseId)) {
      onSelectCourse(courses[0].id);
    }
  }, [courses, selectedCourseId, onSelectCourse]);

  useEffect(() => {
    setEditingNickname(false);
    setNicknameDraft('');
  }, [course?.id]);

  if (!course) {
    return (
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
        No hay materias registradas en el reporte actual. Importa chats, PDFs o audios y regenera el reporte.
      </div>
    );
  }

  const displayName = getCourseDisplayName(course, courseNicknames);
  const autoName = autoShortenCourseName(course.name);
  const displayCode = getCourseDisplayCode(course);
  const hasCustomNickname = Boolean(courseNicknames?.[course.id]?.trim());
  const allExpanded = Object.values(openSections).every(Boolean);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleAllSections = () => {
    const next = !allExpanded;
    setOpenSections({
      requirements: next,
      deliverables: next,
      grading: next,
      channels: next,
      aiPolicy: next,
      risks: next,
      unexported: next,
    });
  };

  const handleStartRename = () => {
    setNicknameDraft(displayName);
    setEditingNickname(true);
  };

  const handleSaveRename = async () => {
    if (!onRenameCourse) return;
    const trimmed = nicknameDraft.trim();
    setSavingNickname(true);
    try {
      await onRenameCourse(course.id, trimmed || null);
      setEditingNickname(false);
    } finally {
      setSavingNickname(false);
    }
  };

  const handleResetNickname = async () => {
    if (!onRenameCourse) return;
    setSavingNickname(true);
    try {
      await onRenameCourse(course.id, null);
      setEditingNickname(false);
    } finally {
      setSavingNickname(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Wrapped Course Switcher (zero horizontal overflow) */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-3 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-center gap-2">
          {courses.map((c) => {
            const active = c.id === course.id;
            const label = getCourseDisplayName(c, courseNicknames);
            return (
              <button
                key={c.id}
                type="button"
                title={c.name}
                onClick={() => onSelectCourse(c.id)}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#2563EB] bg-[#2563EB] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:border-[#CBD5E1] hover:bg-white hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#CBD5E1] dark:hover:border-[#475569] dark:hover:text-[#F1F5F9]'
                }`}
              >
                <span className="truncate">{label}</span>
                <span
                  className={`shrink-0 font-mono text-[11px] tabular-nums ${
                    active ? 'text-white/80' : 'text-[#64748B] dark:text-[#94A3B8]'
                  }`}
                >
                  {c.messageCount}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Course Header Dossier */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
              <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                {displayCode}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">{course.messageCount} msgs</span>
              {course.dateRange && (
                <>
                  <span>·</span>
                  <span className="font-mono tabular-nums">{course.dateRange}</span>
                </>
              )}
              {course.telegramTitle && course.telegramTitle !== displayName && (
                <>
                  <span>·</span>
                  <span className="max-w-[260px] truncate" title={course.telegramTitle}>
                    Grupo: {course.telegramTitle}
                  </span>
                </>
              )}
            </div>

            {editingNickname ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={nicknameDraft}
                  onChange={(e) => setNicknameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveRename();
                    if (e.key === 'Escape') setEditingNickname(false);
                  }}
                  maxLength={48}
                  placeholder={autoName}
                  autoFocus
                  className="w-full max-w-xs rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm font-semibold text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#475569] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                />
                <button
                  type="button"
                  disabled={savingNickname}
                  onClick={() => void handleSaveRename()}
                  className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Guardar</span>
                </button>
                {hasCustomNickname && (
                  <button
                    type="button"
                    disabled={savingNickname}
                    onClick={() => void handleResetNickname()}
                    title="Restaurar nombre corto automático"
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Auto</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingNickname(false)}
                  className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
                  aria-label="Cancelar renombrar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {displayName}
                </h2>
                {onRenameCourse && (
                  <button
                    type="button"
                    onClick={handleStartRename}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] px-2 py-1 text-xs font-medium text-[#475569] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] dark:border-[#334155] dark:text-[#94A3B8] dark:hover:border-[#475569] dark:hover:text-[#F1F5F9]"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Renombrar</span>
                  </button>
                )}
              </div>
            )}

            {course.name && course.name !== displayName && (
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">{course.name}</p>
            )}
            <p className="mt-1 text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
              {course.modality}
            </p>
          </div>

          <div className="flex flex-col gap-1.5 border-t border-[#E2E8F0] pt-3 text-xs text-[#475569] dark:border-[#1F2937] dark:text-[#94A3B8] lg:items-end lg:border-t-0 lg:pt-0 lg:text-right">
            <div className="flex items-center gap-1.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
              <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>{course.professor || 'No especificado'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
              <span>{course.schedule || 'No especificado'}</span>
            </div>
            {course.scheduleChangeNote && (
              <div className="max-w-sm text-[#64748B] dark:text-[#94A3B8]">
                {course.scheduleChangeNote}
              </div>
            )}
            <button
              type="button"
              onClick={toggleAllSections}
              className="mt-1 inline-flex w-fit items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              <span>{allExpanded ? 'Contraer secciones' : 'Expandir todas las secciones'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible 2-Column Dossier */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <CollapsibleListCard
            title="Requisitos y alcance"
            count={course.projectRequirements.length}
            icon={<BookOpen className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />}
            items={course.projectRequirements}
            emptyText="Sin requisitos registrados todavía."
            expanded={Boolean(openSections.requirements)}
            onToggle={() => toggleSection('requirements')}
          />

          <CollapsibleListCard
            title="Entregables técnicos"
            count={course.technicalDeliverables.length}
            icon={<Terminal className="h-4 w-4 text-[#0F172A] dark:text-[#F1F5F9]" />}
            items={course.technicalDeliverables}
            emptyText="Sin entregables técnicos detallados."
            expanded={Boolean(openSections.deliverables)}
            onToggle={() => toggleSection('deliverables')}
            dotClass="bg-[#475569] dark:bg-[#94A3B8]"
          />

          <section className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => toggleSection('aiPolicy')}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#16A34A] dark:text-[#4ADE80]" />
                <h3 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Política de uso de IA
                </h3>
              </div>
              {openSections.aiPolicy ? (
                <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              )}
            </button>
            <p
              className={`mt-2 text-xs leading-relaxed text-[#334155] sm:text-sm dark:text-[#CBD5E1] ${
                openSections.aiPolicy ? '' : 'line-clamp-2'
              }`}
            >
              {course.aiPolicy || 'No especificado.'}
            </p>
          </section>
        </div>

        <div className="space-y-4">
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-4 dark:border-[#1F2937] dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => toggleSection('grading')}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <h3 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Equipos y ponderación
                </h3>
                <span className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {course.gradingWeights.length}
                </span>
              </div>
              {openSections.grading ? (
                <ChevronDown className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
              )}
            </button>

            <p
              className={`mt-2 text-xs leading-relaxed text-[#334155] sm:text-sm dark:text-[#CBD5E1] ${
                openSections.grading ? '' : 'line-clamp-2'
              }`}
            >
              {course.teamPolicy || 'No especificado.'}
            </p>

            {course.gradingWeights.length > 0 && (
              <div className="mt-3 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#334155]">
                {(openSections.grading
                  ? course.gradingWeights
                  : course.gradingWeights.slice(0, 3)
                ).map((g, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="truncate font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                      {g.label}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                      {g.weight}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {!openSections.grading && course.gradingWeights.length > 3 && (
              <button
                type="button"
                onClick={() => toggleSection('grading')}
                className="mt-2 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
              >
                Ver {course.gradingWeights.length - 3} evaluaciones más
              </button>
            )}
          </section>

          <CollapsibleListCard
            title="Canales oficiales de entrega"
            count={course.submissionChannels.length}
            icon={<Send className="h-4 w-4 text-[#0F172A] dark:text-[#F1F5F9]" />}
            items={course.submissionChannels}
            emptyText="Sin canales registrados."
            expanded={Boolean(openSections.channels)}
            onToggle={() => toggleSection('channels')}
            dotClass="bg-[#0F172A] dark:bg-[#94A3B8]"
          />

          <CollapsibleListCard
            title="Riesgos y preguntas abiertas"
            count={course.openQuestionsAndRisks.length}
            icon={<AlertCircle className="h-4 w-4 text-[#D97706] dark:text-[#FBBF24]" />}
            items={course.openQuestionsAndRisks}
            emptyText="Sin riesgos ni preguntas abiertas registradas."
            expanded={Boolean(openSections.risks)}
            onToggle={() => toggleSection('risks')}
            tone={course.openQuestionsAndRisks.length > 0 ? 'warning' : 'default'}
            dotClass="bg-[#D97706] dark:bg-[#FBBF24]"
          />

          {course.unexportedReferences.length > 0 && (
            <CollapsibleListCard
              title="Adjuntos no exportados"
              count={course.unexportedReferences.length}
              icon={<FileWarning className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />}
              items={course.unexportedReferences}
              emptyText=""
              expanded={Boolean(openSections.unexported)}
              onToggle={() => toggleSection('unexported')}
              tone="muted"
              dotClass="bg-[#64748B] dark:bg-[#94A3B8]"
            />
          )}
        </div>
      </div>
    </div>
  );
};
