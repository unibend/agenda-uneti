import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface RootErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RootErrorBoundaryState
> {
  state: RootErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown): RootErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Error inesperado al cargar la vista.',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Root render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-6 text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6 text-sm dark:border-[#1F2937] dark:bg-[#111827]">
            <h1 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              No se pudo iniciar UNETI Tracker
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Tu navegador encontró un problema al renderizar la aplicación ({this.state.errorMessage}). Intenta recargar la página o limpiar la caché del sitio.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    registerSW({
      immediate: true,
      onRegisterError(err) {
        console.warn('Service Worker registration skipped:', err);
      },
    });
  } catch (err) {
    console.warn('Service Worker initialization error:', err);
  }
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>
);
