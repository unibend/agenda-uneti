import { registerSW } from 'virtual:pwa-register';
import { APP_BUILD_ID, APP_VERSION } from './appVersion';

export interface AppUpdateState {
  updateAvailable: boolean;
  updateSource: 'sw' | 'build-id' | null;
  serverBuildId: string | null;
  checkingUpdate: boolean;
  applyingUpdate: boolean;
  lastCheckedAt: string | null;
}

type UpdateListener = (state: AppUpdateState) => void;

const SYNC_CHANNEL_NAME = 'uneti_app_sync';
const PERIODIC_UPDATE_CHECK_MS = 60 * 60 * 1000; // Hourly SW check

let state: AppUpdateState = {
  updateAvailable: false,
  updateSource: null,
  serverBuildId: null,
  checkingUpdate: false,
  applyingUpdate: false,
  lastCheckedAt: null,
};

let initialized = false;
let reloading = false;
let swRegistration: ServiceWorkerRegistration | null = null;
let updateServiceWorkerFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let broadcastChannel: BroadcastChannel | null = null;

const listeners = new Set<UpdateListener>();

function emit(): void {
  const snapshot = { ...state };
  listeners.forEach((listener) => listener(snapshot));
}

function patchState(partial: Partial<AppUpdateState>): void {
  state = { ...state, ...partial };
  emit();
}

function isRealBuildMismatch(incomingBuildId: string | undefined): boolean {
  const clean = (incomingBuildId || '').trim();
  if (!clean || clean === 'dev-local' || APP_BUILD_ID === 'dev-local') {
    return false;
  }
  return clean !== APP_BUILD_ID;
}

export function getAppUpdateState(): AppUpdateState {
  return { ...state };
}

export function subscribeAppUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function notifyServerBuildId(buildId: string | undefined): void {
  if (!buildId) return;
  const clean = buildId.trim();
  if (!clean) return;
  const mismatch = isRealBuildMismatch(clean);
  if (mismatch) {
    patchState({
      updateAvailable: true,
      updateSource: state.updateSource || 'build-id',
      serverBuildId: clean,
    });
  } else if (state.serverBuildId !== clean) {
    patchState({ serverBuildId: clean });
  }
}

export function initAppUpdater(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      broadcastChannel.addEventListener('message', (event) => {
        const msg = event.data as { type?: string; serverBuildId?: string } | null;
        if (msg?.type === 'update-available') {
          patchState({
            updateAvailable: true,
            updateSource: state.updateSource || 'sw',
            serverBuildId: msg.serverBuildId || state.serverBuildId,
          });
        }
      });
    } catch {
      broadcastChannel = null;
    }
  }

  if ('serviceWorker' in navigator) {
    try {
      updateServiceWorkerFn = registerSW({
        immediate: true,
        onNeedRefresh() {
          patchState({
            updateAvailable: true,
            updateSource: 'sw',
          });
          broadcastChannel?.postMessage({ type: 'update-available' });
        },
        onRegisteredSW(_swUrl, registration) {
          swRegistration = registration || null;
          if (registration) {
            // Check right away for any stale waiting worker
            if (registration.waiting) {
              patchState({
                updateAvailable: true,
                updateSource: 'sw',
              });
            }
            if (periodicTimer) clearInterval(periodicTimer);
            periodicTimer = setInterval(() => {
              if (typeof document !== 'undefined' && document.hidden) return;
              if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
              void checkForAppUpdate();
            }, PERIODIC_UPDATE_CHECK_MS);
          }
        },
        onRegisterError(err) {
          console.warn('Service Worker registration skipped:', err);
        },
      });
    } catch (err) {
      console.warn('Service Worker initialization error:', err);
    }

    // Once-per-reload guard on controllerchange when user explicitly applies an update
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!state.applyingUpdate || reloading) return;
      reloading = true;
      window.location.reload();
    });
  }
}

export async function checkForAppUpdate(): Promise<{
  updateAvailable: boolean;
  serverBuildId: string | null;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  patchState({ checkingUpdate: true });

  try {
    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
      if (swRegistration.waiting) {
        patchState({
          updateAvailable: true,
          updateSource: 'sw',
        });
      }
    }

    // Check production build fingerprint bypassing HTTP/SW caches
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(`/build-meta.json?ts=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.ok) {
          const meta = (await res.json()) as {
            buildId?: string;
            version?: string;
          };
          if (meta?.buildId) {
            notifyServerBuildId(meta.buildId);
            if (isRealBuildMismatch(meta.buildId)) {
              broadcastChannel?.postMessage({
                type: 'update-available',
                serverBuildId: meta.buildId,
              });
            }
          }
        }
      } catch {
        // Offline or running dev server where build-meta.json is not emitted
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    patchState({
      checkingUpdate: false,
      lastCheckedAt: checkedAt,
    });
  }

  return {
    updateAvailable: state.updateAvailable,
    serverBuildId: state.serverBuildId,
    checkedAt,
  };
}

export async function applyAppUpdate(): Promise<void> {
  if (typeof window === 'undefined' || state.applyingUpdate) return;
  patchState({ applyingUpdate: true });

  try {
    // Clear runtime/workbox caches so the next load cannot pull stale chunks.
    // IndexedDB (user corpus + pending outbox) is NEVER touched.
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => []);
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    }

    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
    }

    if (updateServiceWorkerFn && state.updateSource === 'sw') {
      await updateServiceWorkerFn(true).catch(() => undefined);
      // Fallback reload if controllerchange doesn't fire promptly
      setTimeout(() => {
        if (!reloading) {
          reloading = true;
          window.location.reload();
        }
      }, 1800);
      return;
    }

    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => {
        if (!reloading) {
          reloading = true;
          window.location.reload();
        }
      }, 1800);
      return;
    }

    reloading = true;
    const url = new URL(window.location.href);
    url.searchParams.set('v', `${APP_VERSION}-${state.serverBuildId || Date.now()}`);
    window.location.replace(url.toString());
  } catch {
    reloading = true;
    window.location.reload();
  }
}
