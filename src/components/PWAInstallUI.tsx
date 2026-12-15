import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return (
      <span className="text-xs font-medium text-[#16A34A]">
        Aplicación instalada en modo independiente
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8]"
      >
        <Download className="h-3.5 w-3.5" />
        <span>Instalar aplicación (PWA)</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
        >
          <Smartphone className="h-3.5 w-3.5 text-[#2563EB]" />
          <span>Instalar en iPhone / iPad</span>
        </button>

        {showIOSGuide && (
          <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
        )}
      </>
    );
  }

  return (
    <span className="text-xs text-[#64748B]">
      Instalable desde el menú del navegador (Añadir a pantalla de inicio) cuando esté disponible.
    </span>
  );
};

interface PWAInstallBannerProps {
  dismissed: boolean;
  onDismiss: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({
  dismissed,
  onDismiss,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (dismissed || isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  return (
    <>
      <div className="no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[#1E3A8A]">
            <Smartphone className="h-4 w-4 shrink-0 text-[#2563EB]" />
            <span>
              Instala <strong>UNETI Tracker V2</strong> para consultar tu último reporte guardado sin conexión.
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isInstallable ? (
              <button
                type="button"
                onClick={() => void install()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Instalar app</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Cómo instalar en iOS</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDismiss}
              aria-label="Ocultar aviso de instalación"
              className="rounded p-1 text-[#1E40AF] hover:bg-white/70"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {showIOSGuide && (
        <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
      )}
    </>
  );
};

const IOSInstallModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4">
    <div className="w-full max-w-sm rounded-lg border border-[#E2E8F0] bg-white p-5">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-base font-bold text-[#0F172A]">
          Instalar en iPhone / iPad
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar guía"
          className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#475569]">
        <li>1. Toca el botón <strong>Compartir</strong> en la barra inferior de Safari.</li>
        <li>2. Desliza hacia abajo y selecciona <strong>Agregar a inicio</strong>.</li>
        <li>3. Confirma con <strong>Agregar</strong> para abrirla en modo aplicación.</li>
      </ol>
      <button
        type="button"
        onClick={onClose}
        className="mt-4 w-full rounded-md bg-[#2563EB] py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
      >
        Entendido
      </button>
    </div>
  </div>
);

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]">
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
      <span>Modo sin conexión — Usando datos guardados localmente</span>
    </div>
  );
};
