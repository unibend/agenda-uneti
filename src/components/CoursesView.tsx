import React from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  FileWarning,
  Send,
  ShieldCheck,
  Terminal,
  UserCheck,
  Users,
} from 'lucide-react';
import { CourseDetail, CourseId } from '../types/academic';

interface CoursesViewProps {
  courses: CourseDetail[];
  selectedCourseId: CourseId;
  onSelectCourse: (id: CourseId) => void;
}

export const CoursesView: React.FC<CoursesViewProps> = ({
  courses,
  selectedCourseId,
  onSelectCourse,
}) => {
  const course = courses.find((c) => c.id === selectedCourseId) || courses[0];

  if (!course) {
    return (
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
        No hay materias registradas en el reporte actual.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Course Switcher Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {courses.map((c) => {
          const active = c.id === course.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelectCourse(c.id)}
              className={`whitespace-nowrap shrink-0 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'border-[#2563EB] bg-[#2563EB] text-white'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8] dark:hover:border-[#475569] dark:hover:text-[#F1F5F9]'
              }`}
            >
              <span className="font-mono">{c.code}</span>
              <span className="mx-1.5 opacity-60">·</span>
              <span>{c.name}</span>
            </button>
          );
        })}
      </div>

      {/* Course Header Dossier */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
              <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA]">{course.code}</span>
              <span>·</span>
              <span>Grupo: {course.telegramTitle}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{course.messageCount} mensajes</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{course.dateRange}</span>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              {course.name}
            </h2>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">{course.modality}</p>
          </div>

          <div className="flex flex-col gap-1 border-t border-[#E2E8F0] pt-3 text-xs text-[#475569] dark:border-[#1F2937] dark:text-[#94A3B8] md:items-end md:border-t-0 md:pt-0">
            <div className="flex items-center gap-1.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
              <UserCheck className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>{course.professor}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-[#64748B] dark:text-[#94A3B8]" />
              <span>{course.schedule}</span>
            </div>
            {course.scheduleChangeNote && (
              <div className="max-w-md text-left text-[#64748B] dark:text-[#94A3B8] md:text-right">
                {course.scheduleChangeNote}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main 2-Column Technical & Academic Requirements Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <BookOpen className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <h3>Requisitos de Proyecto y Alcance</h3>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
              {course.projectRequirements.map((req, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB] dark:bg-[#60A5FA]" />
                  <span>{req}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <Terminal className="h-4 w-4 text-[#0F172A] dark:text-[#F1F5F9]" />
              <h3>Entregables Técnicos Detallados</h3>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
              {course.technicalDeliverables.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#475569] dark:bg-[#94A3B8]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <ShieldCheck className="h-4 w-4 text-[#16A34A] dark:text-[#4ADE80]" />
              <h3>Política de Uso de Inteligencia Artificial</h3>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">{course.aiPolicy}</p>
          </section>
        </div>

        <div className="space-y-5">
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <Users className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <h3>Conformación de Equipos y Ponderación</h3>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">{course.teamPolicy}</p>
            <div className="mt-4 border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937]">
              <div className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">Esquema de evaluación</div>
              <div className="mt-2 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#334155]">
                {course.gradingWeights.map((g, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{g.label}</span>
                    <span className="font-mono font-semibold text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                      {g.weight}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              <Send className="h-4 w-4 text-[#0F172A] dark:text-[#F1F5F9]" />
              <h3>Canales Oficiales de Entrega</h3>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
              {course.submissionChannels.map((ch, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0F172A] dark:bg-[#94A3B8]" />
                  <span>{ch}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-5 dark:border-[#78350F] dark:bg-[#451A03]/50">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#92400E] dark:text-[#FDE68A]">
              <AlertCircle className="h-4 w-4 text-[#D97706] dark:text-[#FBBF24]" />
              <h3>Riesgos y Preguntas Abiertas</h3>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#78350F] dark:text-[#FDE68A]/90">
              {course.openQuestionsAndRisks.map((risk, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#D97706] dark:bg-[#FBBF24]" />
                  <span>{risk}</span>
                </li>
              ))}
            </ul>
          </section>

          {course.unexportedReferences.length > 0 && (
            <section className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0F172A]">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                <FileWarning className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
                <h3>Adjuntos Aún No Exportados ({course.exportFile})</h3>
              </div>
              <ul className="mt-2 space-y-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                {course.unexportedReferences.map((ref, idx) => (
                  <li key={idx}>• {ref}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
