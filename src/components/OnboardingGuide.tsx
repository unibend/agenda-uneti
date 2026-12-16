import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FileJson,
  Files,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings,
} from 'lucide-react';

interface OnboardingGuideProps {
  hasAiKeyConfigured: boolean;
  hasAnySources: boolean;
  hasReport: boolean;
  regenerating: boolean;
  onOpenSettings: () => void;
  onGoToChats: () => void;
  onGoToPdfs: () => void;
  onRegenerateReport: () => Promise<void>;
}

export const OnboardingGuide: React.FC<OnboardingGuideProps> = ({
  hasAiKeyConfigured,
  hasAnySources,
  hasReport,
  regenerating,
  onOpenSettings,
  onGoToChats,
  onGoToPdfs,
  onRegenerateReport,
}) => {
  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
      <div className="flex flex-col gap-2 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937] sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            Primeros pasos en tu espacio UNETI V2.0.0
          </h2>
          <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
            Tu cuenta inicia en blanco. Completa estos pasos para generar tu primer reporte académico consolidado.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>Abrir Configuración</span>
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Step 1 */}
        <div className="flex flex-col justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {hasAiKeyConfigured ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A] dark:text-[#4ADE80]" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
              )}
              <span>01. Clave de Inteligencia Artificial</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {hasAiKeyConfigured
                ? 'Proveedor de IA listo para analizar documentos, chats y responder preguntas.'
                : 'Pega tu clave gratuita de Google AI Studio (o un modelo OpenAI-compatible) en Configuración.'}
            </p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{hasAiKeyConfigured ? 'Revisar proveedor' : 'Configurar clave'}</span>
            </button>
          </div>
        </div>

        {/* Step 2 */}
        <div className="flex flex-col justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {hasAnySources ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A] dark:text-[#4ADE80]" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
              )}
              <span>02. Fuentes académicas o respaldo</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Sincroniza tu cuenta UNETI Moodle en Configuración, sube chats JSON, PDFs, imágenes o audios, o importa un respaldo v1.0.
            </p>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onGoToChats}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              <FileJson className="h-3.5 w-3.5" />
              <span>Subir chat</span>
            </button>
            <button
              type="button"
              onClick={onGoToPdfs}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              <Files className="h-3.5 w-3.5" />
              <span>Subir PDF / Imagen</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:underline dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]"
            >
              <span>Moodle / Respaldo</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Step 3 */}
        <div className="flex flex-col justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {hasReport ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A] dark:text-[#4ADE80]" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
              )}
              <span>03. Genera tu primer reporte</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Sintetiza fechas límite, requisitos por materia y conflictos detectados en tu reporte ejecutivo offline.
            </p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              disabled={!hasAnySources || regenerating}
              onClick={() => void onRegenerateReport()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
            >
              {regenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              )}
              <span>{regenerating ? 'Generando...' : 'Generar primer reporte'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
