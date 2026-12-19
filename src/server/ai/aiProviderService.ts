import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  getDecryptedUserSecrets,
  isHostGeminiFallbackEnabled,
  type AiProviderKind,
  type SttProviderKind,
} from '../db/repository.ts';

export class AiConfigurationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigurationError';
  }
}

export class SsrfBlockedError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export class AiFriendlyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiFriendlyError';
  }
}

export interface AiProgressEvent {
  attempt: number;
  maxAttempts: number;
  model: string;
  provider: AiProviderKind;
  stage: string;
}

interface ParsedAiError {
  status?: number;
  apiStatus?: string;
  rawMessage: string;
  isTransient: boolean;
  isRateLimit: boolean;
  retryAfterMs?: number;
  isTimeout: boolean;
  isAuthError: boolean;
  isInvalidArg: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterHeader(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(90_000, Math.max(2_000, Math.ceil(seconds * 1000)));
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isNaN(targetMs)) {
    const diff = targetMs - Date.now();
    if (diff > 0) {
      return Math.min(90_000, Math.max(2_000, diff));
    }
  }
  return undefined;
}

function parseRetryDelaySecondsFromText(text: string): number | undefined {
  const match =
    /(?:retry(?:\s+after|\s+in|Delay["']?\s*:\s*["']?)|try again in)\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|second|seconds)?/i.exec(
      text
    );
  if (!match) return undefined;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = (match[2] || 's').toLowerCase();
  const ms = unit === 'ms' ? val : val * 1000;
  return Math.min(90_000, Math.max(2_000, Math.ceil(ms)));
}

function parseAiError(err: unknown): ParsedAiError {
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  let status: number | undefined;
  let apiStatus: string | undefined;
  let nestedMessage = rawMessage;
  let retryAfterMs: number | undefined;

  if (err && typeof err === 'object') {
    const anyErr = err as {
      status?: number;
      code?: number;
      statusCode?: number;
      retryAfterMs?: number;
    };
    if (typeof anyErr.status === 'number') status = anyErr.status;
    else if (typeof anyErr.statusCode === 'number') status = anyErr.statusCode;
    else if (typeof anyErr.code === 'number') status = anyErr.code;
    if (typeof anyErr.retryAfterMs === 'number' && Number.isFinite(anyErr.retryAfterMs)) {
      retryAfterMs = anyErr.retryAfterMs;
    }
  }

  // Extract JSON payload embedded inside SDK error messages if present
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string; details?: unknown };
        code?: number;
        message?: string;
        status?: string;
      };
      const inner = parsed.error || parsed;
      if (typeof inner.code === 'number') status = inner.code;
      if (typeof inner.status === 'string') apiStatus = inner.status;
      if (typeof inner.message === 'string' && inner.message) {
        nestedMessage = inner.message;
      }
      if (!retryAfterMs && 'details' in inner && inner.details) {
        retryAfterMs = parseRetryDelaySecondsFromText(JSON.stringify(inner.details));
      }
    } catch {
      // Ignore partial JSON
    }
  }

  if (!retryAfterMs) {
    retryAfterMs = parseRetryDelaySecondsFromText(`${rawMessage} ${nestedMessage}`);
  }

  const lower = `${rawMessage} ${nestedMessage}`.toLowerCase();
  if (!status) {
    if (/\b503\b/.test(lower) || lower.includes('unavailable')) status = 503;
    else if (/\b429\b/.test(lower) || lower.includes('resource_exhausted')) status = 429;
    else if (/\b504\b/.test(lower)) status = 504;
    else if (/\b502\b/.test(lower)) status = 502;
    else if (/\b500\b/.test(lower)) status = 500;
    else if (/\b403\b/.test(lower)) status = 403;
    else if (/\b401\b/.test(lower)) status = 401;
    else if (/\b400\b/.test(lower)) status = 400;
  }

  const isTimeout =
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('tiempo de espera') ||
    lower.includes('etimedout');

  const isAuthError =
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid');

  const isInvalidArg = status === 400 && !isTimeout;

  const isRateLimit =
    status === 429 ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    lower.includes('rate limit') ||
    lower.includes('quota exceeded') ||
    lower.includes('too many requests');

  const isTransient =
    isTimeout ||
    isRateLimit ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    apiStatus === 'UNAVAILABLE' ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    apiStatus === 'INTERNAL' ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('fetch failed') ||
    lower.includes('socket hang up');

  return {
    status,
    apiStatus,
    rawMessage: nestedMessage || rawMessage,
    isTransient,
    isRateLimit,
    retryAfterMs,
    isTimeout,
    isAuthError,
    isInvalidArg,
  };
}

export function formatFriendlyAiError(
  err: unknown,
  opts?: { usedFallback?: boolean }
): string {
  if (err instanceof AiFriendlyError) {
    return err.message;
  }
  const info = parseAiError(err);
  if (info.isAuthError) {
    return 'La API key de IA fue rechazada o no tiene permisos suficientes. Verifica tu clave en Configuración → Conexiones y Datos.';
  }
  if (info.status === 503 || info.apiStatus === 'UNAVAILABLE') {
    return opts?.usedFallback
      ? 'El modelo de IA está saturado temporalmente (error 503 / alta demanda). Se reintentó con el modelo principal y el modelo de respaldo configurado sin éxito; intenta de nuevo en unos minutos o cambia de proveedor en Configuración.'
      : 'El modelo de IA está saturado temporalmente (error 503 / alta demanda). Se agotaron los reintentos con el mismo modelo seleccionado; intenta de nuevo en unos minutos o activa un modelo de respaldo opcional en Configuración.';
  }
  if (info.status === 429 || info.apiStatus === 'RESOURCE_EXHAUSTED') {
    return opts?.usedFallback
      ? 'Se alcanzó el límite de solicitudes o cuota (error 429) tanto en el modelo principal como en el respaldo. Espera unos momentos o cambia de proveedor en Configuración.'
      : 'Se alcanzó el límite de solicitudes o cuota (error 429) tras los reintentos en el mismo modelo. Espera unos momentos, activa un modelo de respaldo en Configuración o cambia de proveedor.';
  }
  if (info.isTimeout) {
    return opts?.usedFallback
      ? 'La solicitud a la IA tardó demasiado y agotó el tiempo de espera tanto en el modelo principal como en el respaldo. Intenta nuevamente en unos momentos.'
      : 'La solicitud a la IA tardó demasiado y agotó el tiempo de espera tras los reintentos en el mismo modelo. Intenta nuevamente en unos momentos.';
  }
  return info.rawMessage || 'Error inesperado al consultar el modelo de IA.';
}

function clampRetries(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(5, Math.max(0, Math.round(value)));
}

export function computeExecutionPlanModels(runtime: {
  model: string;
  sameModelRetries: number;
  fallbackEnabled: boolean;
  fallbackModel: string;
  fallbackRetries: number;
}): string[] {
  const cleanPrimary = (runtime.model || '').trim();
  const primaryAttempts = 1 + clampRetries(runtime.sameModelRetries, 2);
  const plan: string[] = [];

  for (let i = 0; i < primaryAttempts; i++) {
    plan.push(cleanPrimary);
  }

  const cleanFallback = (runtime.fallbackModel || '').trim();
  if (runtime.fallbackEnabled && cleanFallback && cleanFallback !== cleanPrimary) {
    const fallbackAttempts = 1 + clampRetries(runtime.fallbackRetries, 1);
    for (let i = 0; i < fallbackAttempts; i++) {
      plan.push(cleanFallback);
    }
  }

  return plan;
}

async function waitBeforeRetry(params: {
  parsedErr: ParsedAiError;
  attemptIndex: number;
  switchingModel: boolean;
  currentModel: string;
  currentAttempt: number;
  maxAttempts: number;
  provider: AiProviderKind;
  cooldownMode: 'background' | 'interactive';
  onProgress?: (event: AiProgressEvent) => void | Promise<void>;
}): Promise<void> {
  const {
    parsedErr,
    attemptIndex,
    switchingModel,
    currentModel,
    currentAttempt,
    maxAttempts,
    provider,
    cooldownMode,
    onProgress,
  } = params;

  if (parsedErr.isRateLimit && !switchingModel) {
    const waitMs =
      cooldownMode === 'background'
        ? parsedErr.retryAfterMs
          ? Math.min(75_000, Math.max(20_000, parsedErr.retryAfterMs + 1_500))
          : Math.min(60_000, 25_000 + attemptIndex * 15_000)
        : Math.min(12_000, parsedErr.retryAfterMs ?? 6_000);

    let remainingMs = waitMs;
    while (remainingMs > 0) {
      const remainingSec = Math.ceil(remainingMs / 1000);
      await onProgress?.({
        attempt: currentAttempt,
        maxAttempts,
        model: currentModel,
        provider,
        stage: `Límite de cuota (429) en ${currentModel}. Esperando ${remainingSec}s para reiniciar ventana antes del siguiente intento...`,
      });
      const stepMs = Math.min(remainingMs, 5_000);
      await sleep(stepMs);
      remainingMs -= stepMs;
    }
    return;
  }

  const baseDelay = switchingModel ? 1200 : 2500 * Math.pow(1.5, Math.min(attemptIndex, 3));
  const jitter = Math.floor(Math.random() * 600);
  await sleep(baseDelay + jitter);
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
      return true;
    }
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(clean.slice(7));
    }
    return false;
  }

  return true;
}

export async function assertSafeOutboundUrl(rawUrl: string): Promise<string> {
  const clean = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) {
    throw new SsrfBlockedError('Debes configurar la URL base del proveedor OpenAI-compatible.');
  }

  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new SsrfBlockedError('La URL del proveedor OpenAI-compatible no es válida.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SsrfBlockedError('El proveedor OpenAI-compatible debe usar http:// o https://.');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(
      'En producción, la URL del proveedor OpenAI-compatible debe usar https://.'
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new SsrfBlockedError('Host privado o interno bloqueado por seguridad.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new SsrfBlockedError('Dirección IP privada o reservada bloqueada por seguridad.');
    }
    return clean;
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length || resolved.some((entry) => isPrivateOrBlockedIp(entry.address))) {
      throw new SsrfBlockedError(
        'El dominio del proveedor resuelve a una dirección privada o reservada.'
      );
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    // If DNS lookup transiently fails, let outbound fetch raise clear network error
  }

  return clean;
}

function createGeminiClient(apiKey: string, apiVersion?: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonObjectString(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '{}';

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function resolveGeminiKeyWithPolicy(userGeminiKey: string): string {
  if (userGeminiKey.trim()) {
    return userGeminiKey.trim();
  }
  if (isHostGeminiFallbackEnabled()) {
    return process.env.GEMINI_API_KEY!.trim();
  }
  throw new AiConfigurationError(
    'No tienes una clave de Google AI Studio configurada. Abre Configuración → Conexiones y Datos para pegar tu clave gratuita.'
  );
}

export interface ResolvedAiRuntime {
  provider: AiProviderKind;
  model: string;
  geminiKey: string;
  openAiKey: string;
  openAiBaseUrl: string;
  sameModelRetries: number;
  fallbackEnabled: boolean;
  fallbackModel: string;
  fallbackRetries: number;
}

export async function resolveUserAiRuntime(uid: string): Promise<ResolvedAiRuntime> {
  const { config, geminiKey, openAiKey } = await getDecryptedUserSecrets(uid);
  const provider: AiProviderKind = config.aiProvider || 'gemini';
  const sameModelRetries = clampRetries(config.aiSameModelRetries, 2);
  const fallbackEnabled = Boolean(config.aiFallbackEnabled);
  const fallbackRetries = clampRetries(config.aiFallbackRetries, 1);

  if (provider === 'openai-compatible') {
    if (!openAiKey) {
      throw new AiConfigurationError(
        'Seleccionaste un modelo OpenAI-compatible, pero no has guardado su API key en Configuración → Conexiones y Datos.'
      );
    }
    const baseUrl = await assertSafeOutboundUrl(config.openAiBaseUrl);
    const model = (config.openAiModel || '').trim();
    if (!model) {
      throw new AiConfigurationError(
        'Falta especificar el nombre del modelo OpenAI-compatible en Configuración → Conexiones y Datos.'
      );
    }
    return {
      provider: 'openai-compatible',
      model,
      geminiKey,
      openAiKey,
      openAiBaseUrl: baseUrl,
      sameModelRetries,
      fallbackEnabled,
      fallbackModel: (config.aiFallbackModel || '').trim(),
      fallbackRetries,
    };
  }

  const resolvedGeminiKey = resolveGeminiKeyWithPolicy(geminiKey);
  return {
    provider: 'gemini',
    model: config.geminiModel || 'gemini-helium',
    geminiKey: resolvedGeminiKey,
    openAiKey,
    openAiBaseUrl: config.openAiBaseUrl || '',
    sameModelRetries,
    fallbackEnabled,
    fallbackModel: (config.aiFallbackModel || 'gemini-3.5-flash-lite').trim(),
    fallbackRetries,
  };
}

export async function generateStructuredJson<T>(params: {
  uid: string;
  prompt: string;
  systemInstruction?: string;
  geminiSchema: Schema;
  pdfInlineBase64?: string;
  inlineMedia?: { mimeType: string; data: string };
  jsonShapeHint?: string;
  thinkingDepth?: 'low' | 'medium';
  attemptTimeoutMs?: number;
  rateLimitCooldownMode?: 'background' | 'interactive';
  onProgress?: (event: AiProgressEvent) => void | Promise<void>;
}): Promise<{ data: T; model: string; provider: AiProviderKind }> {
  const runtime = await resolveUserAiRuntime(params.uid);
  const inlineMedia =
    params.inlineMedia ||
    (params.pdfInlineBase64
      ? { mimeType: 'application/pdf', data: params.pdfInlineBase64 }
      : undefined);

  const timeoutMs = params.attemptTimeoutMs ?? 90_000;
  const cooldownMode = params.rateLimitCooldownMode ?? 'interactive';

  if (runtime.provider === 'gemini') {
    const ai = createGeminiClient(runtime.geminiKey);
    const contents = inlineMedia
      ? {
          parts: [
            {
              inlineData: {
                mimeType: inlineMedia.mimeType,
                data: inlineMedia.data,
              },
            },
            { text: params.prompt },
          ],
        }
      : params.prompt;

    const plan = computeExecutionPlanModels(runtime);
    const usedFallback = plan.some((m) => m !== runtime.model);

    let lastError: unknown;

    for (let idx = 0; idx < plan.length; idx++) {
      const modelName = plan[idx];
      const attemptNum = idx + 1;
      const isFallback = modelName !== runtime.model;

      await params.onProgress?.({
        attempt: attemptNum,
        maxAttempts: plan.length,
        model: modelName,
        provider: 'gemini',
        stage: isFallback
          ? `Modelo principal saturado; reintentando con respaldo ${modelName} (intento ${attemptNum}/${plan.length})...`
          : attemptNum > 1
            ? `Reintentando con ${modelName} (intento ${attemptNum}/${plan.length})...`
            : `Consultando ${modelName}...`,
      });

      const useThinkingConfig =
        params.thinkingDepth && modelName !== 'gemini-3.5-flash-lite';
      const thinkingLevelValue =
        params.thinkingDepth === 'low' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM;

      const runAttempt = async (allowThinking: boolean) => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
          controller.abort(new DOMException('Tiempo de espera agotado.', 'AbortError'));
        }, timeoutMs);

        try {
          return await ai.models.generateContent({
            model: modelName,
            contents,
            config: {
              ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
              ...(allowThinking && useThinkingConfig
                ? { thinkingConfig: { thinkingLevel: thinkingLevelValue } }
                : {}),
              responseMimeType: 'application/json',
              responseSchema: params.geminiSchema,
              abortSignal: controller.signal,
            },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        let response;
        try {
          response = await runAttempt(true);
        } catch (firstErr) {
          const parsedFirst = parseAiError(firstErr);
          // If thinkingConfig isn't accepted by a model/version, retry cleanly without it
          if (useThinkingConfig && parsedFirst.isInvalidArg) {
            response = await runAttempt(false);
          } else {
            throw firstErr;
          }
        }

        const parsed = JSON.parse(extractJsonObjectString(response.text || '{}')) as T;
        return {
          data: parsed,
          model: modelName,
          provider: 'gemini',
        };
      } catch (err) {
        lastError = err;
        const parsedErr = parseAiError(err);
        if (parsedErr.isAuthError || !parsedErr.isTransient) {
          // If 404/NOT_FOUND on a specific model and user enabled a different fallback model, allow moving to it
          const isModelNotFound =
            parsedErr.status === 404 ||
            parsedErr.rawMessage.toLowerCase().includes('not found');
          const hasDifferentModelAhead = plan.slice(idx + 1).some((m) => m !== modelName);
          if (!isModelNotFound || !hasDifferentModelAhead) {
            throw new AiFriendlyError(formatFriendlyAiError(err, { usedFallback }));
          }
        }

        if (idx < plan.length - 1) {
          const nextModel = plan[idx + 1];
          await waitBeforeRetry({
            parsedErr,
            attemptIndex: idx,
            switchingModel: nextModel !== modelName,
            currentModel: modelName,
            currentAttempt: attemptNum,
            maxAttempts: plan.length,
            provider: 'gemini',
            cooldownMode,
            onProgress: params.onProgress,
          });
        }
      }
    }

    throw new AiFriendlyError(formatFriendlyAiError(lastError, { usedFallback }));
  }

  // OpenAI-compatible path with retry + timeout
  type OpenAiUserContent =
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      >;
  const messages: Array<{ role: 'system' | 'user'; content: OpenAiUserContent }> = [];
  const jsonDiscipline = [
    params.systemInstruction || '',
    'Devuelve ÚNICAMENTE un objeto JSON válido, sin texto adicional ni explicaciones fuera del JSON.',
    params.jsonShapeHint ? `Estructura JSON esperada:\n${params.jsonShapeHint}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  messages.push({ role: 'system', content: jsonDiscipline });
  if (inlineMedia && inlineMedia.mimeType.startsWith('image/')) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: params.prompt },
        {
          type: 'image_url',
          image_url: { url: `data:${inlineMedia.mimeType};base64,${inlineMedia.data}` },
        },
      ],
    });
  } else {
    messages.push({ role: 'user', content: params.prompt });
  }

  const endpoint = `${runtime.openAiBaseUrl}/chat/completions`;
  const callOpenAi = async (withResponseFormat: boolean, modelName: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException('Tiempo de espera agotado.', 'AbortError'));
    }, timeoutMs);

    try {
      return await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${runtime.openAiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages,
          temperature: 0.2,
          ...(withResponseFormat ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const openAiPlan = computeExecutionPlanModels(runtime);
  const usedOpenAiFallback = openAiPlan.some((m) => m !== runtime.model);
  let lastOpenAiError: unknown;

  for (let idx = 0; idx < openAiPlan.length; idx++) {
    const modelName = openAiPlan[idx];
    const attempt = idx + 1;
    const isFallback = modelName !== runtime.model;

    await params.onProgress?.({
      attempt,
      maxAttempts: openAiPlan.length,
      model: modelName,
      provider: 'openai-compatible',
      stage: isFallback
        ? `Modelo principal saturado; reintentando con respaldo ${modelName} (intento ${attempt}/${openAiPlan.length})...`
        : attempt > 1
          ? `Reintentando con ${modelName} (intento ${attempt}/${openAiPlan.length})...`
          : `Consultando ${modelName}...`,
    });

    try {
      let response = await callOpenAi(true, modelName);
      if (response.status === 400) {
        // Some OpenAI-compatible hosts reject response_format
        response = await callOpenAi(false, modelName);
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const err = new Error(
          `El proveedor OpenAI-compatible respondió ${response.status}: ${errText.slice(0, 260) || response.statusText}`
        ) as Error & { status?: number; retryAfterMs?: number };
        err.status = response.status;
        err.retryAfterMs = parseRetryAfterHeader(response.headers.get('retry-after'));
        throw err;
      }

      const jsonBody = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = jsonBody.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(extractJsonObjectString(content)) as T;

      return {
        data: parsed,
        model: modelName,
        provider: 'openai-compatible',
      };
    } catch (err) {
      lastOpenAiError = err;
      const parsedErr = parseAiError(err);
      const isModelNotFound =
        parsedErr.status === 404 || parsedErr.rawMessage.toLowerCase().includes('not found');
      const hasDifferentModelAhead = openAiPlan.slice(idx + 1).some((m) => m !== modelName);

      if (parsedErr.isAuthError || (!parsedErr.isTransient && !(isModelNotFound && hasDifferentModelAhead))) {
        throw new AiFriendlyError(formatFriendlyAiError(err, { usedFallback: usedOpenAiFallback }));
      }
      if (idx < openAiPlan.length - 1) {
        const nextModel = openAiPlan[idx + 1];
        await waitBeforeRetry({
          parsedErr,
          attemptIndex: idx,
          switchingModel: nextModel !== modelName,
          currentModel: modelName,
          currentAttempt: attempt,
          maxAttempts: openAiPlan.length,
          provider: 'openai-compatible',
          cooldownMode,
          onProgress: params.onProgress,
        });
      }
    }
  }

  throw new AiFriendlyError(
    formatFriendlyAiError(lastOpenAiError, { usedFallback: usedOpenAiFallback })
  );
}

function normalizeAudioMimeType(filePathOrMime: string): string {
  const lower = filePathOrMime.toLowerCase();
  if (lower.endsWith('.mp3') || lower.includes('mpeg')) return 'audio/mp3';
  if (lower.endsWith('.ogg') || lower.includes('ogg')) return 'audio/ogg';
  if (lower.endsWith('.wav') || lower.includes('wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.includes('mp4') || lower.includes('aac')) return 'audio/aac';
  if (lower.endsWith('.flac') || lower.includes('flac')) return 'audio/flac';
  if (lower.endsWith('.webm') || lower.includes('webm')) return 'audio/webm';
  return 'audio/mp3';
}

function inferAudioFilename(mimeType: string, rawFilename?: string): string {
  if (rawFilename && rawFilename.includes('.')) return rawFilename;
  if (mimeType.includes('ogg')) return 'audio.ogg';
  if (mimeType.includes('wav')) return 'audio.wav';
  if (mimeType.includes('webm')) return 'audio.webm';
  if (mimeType.includes('aac') || mimeType.includes('mp4')) return 'audio.m4a';
  if (mimeType.includes('flac')) return 'audio.flac';
  return 'audio.mp3';
}

export async function transcribeAudioWithUserProvider(params: {
  uid: string;
  audioBuffer: Buffer;
  mimeType: string;
  filename?: string;
  courseName?: string;
  speakerHint?: string;
}): Promise<{ transcript: string; model: string; provider: SttProviderKind }> {
  const { config, geminiKey, groqKey, openAiKey } = await getDecryptedUserSecrets(params.uid);
  const sttProvider: SttProviderKind = config.sttProvider || 'gemini';

  const contextNotes = [
    params.courseName ? `Curso universitario: ${params.courseName}.` : '',
    params.speakerHint ? `Posible hablante: ${params.speakerHint}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (sttProvider === 'groq') {
    if (!groqKey) {
      throw new AiConfigurationError(
        'Seleccionaste Groq STT para transcripción, pero falta tu API key de Groq en Configuración → Conexiones y Datos.'
      );
    }
    const model = (config.sttModel || 'whisper-large-v3-turbo').trim();
    const resolvedMime = normalizeAudioMimeType(params.mimeType || params.filename || 'audio/mp3');
    const filename = inferAudioFilename(resolvedMime, params.filename);

    const form = new FormData();
    const fileBlob = new Blob([new Uint8Array(params.audioBuffer)], { type: resolvedMime });
    form.append('file', fileBlob, filename);
    form.append('model', model);
    form.append('language', 'es');
    if (contextNotes) {
      form.append('prompt', `Vocabulario académico UNETI, Moodle, PST. ${contextNotes}`);
    }

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
      },
      body: form,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Groq STT respondió ${res.status}: ${errText.slice(0, 260) || res.statusText}`
      );
    }

    const data = (await res.json()) as { text?: string };
    const transcript = (data.text || '').trim();
    if (!transcript) {
      throw new Error('Groq STT no devolvió texto de transcripción.');
    }
    return { transcript, model, provider: 'groq' };
  }

  if (sttProvider === 'openai-compatible') {
    if (!openAiKey) {
      throw new AiConfigurationError(
        'Seleccionaste transcripción OpenAI-compatible, pero falta tu API key en Configuración → Conexiones y Datos.'
      );
    }
    const baseUrl = await assertSafeOutboundUrl(config.openAiBaseUrl);
    const model = (config.sttModel || 'whisper-1').trim();
    const resolvedMime = normalizeAudioMimeType(params.mimeType || params.filename || 'audio/mp3');
    const filename = inferAudioFilename(resolvedMime, params.filename);

    const form = new FormData();
    const fileBlob = new Blob([new Uint8Array(params.audioBuffer)], { type: resolvedMime });
    form.append('file', fileBlob, filename);
    form.append('model', model);
    form.append('language', 'es');

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openAiKey}`,
      },
      body: form,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `El endpoint STT respondió ${res.status}: ${errText.slice(0, 260) || res.statusText}`
      );
    }

    const data = (await res.json()) as { text?: string };
    const transcript = (data.text || '').trim();
    if (!transcript) {
      throw new Error('El endpoint de transcripción no devolvió texto.');
    }
    return { transcript, model, provider: 'openai-compatible' };
  }

  // Default: Gemini STT honoring user retry & optional fallback preferences
  const resolvedGeminiKey = resolveGeminiKeyWithPolicy(geminiKey);
  const resolvedMime = normalizeAudioMimeType(params.mimeType || params.filename || 'audio/mp3');
  const base64Data = params.audioBuffer.toString('base64');
  const prompt = `Transcribe este mensaje de voz académico en español de forma fiel, clara y con puntuación correcta. ${contextNotes} Si se mencionan fechas, entregas, requisitos de proyectos o herramientas (por ejemplo: UNETI, PST, Moodle, portafolio), consérvalos con exactitud. Devuelve únicamente la transcripción.`;

  const audioPart = {
    inlineData: {
      mimeType: resolvedMime,
      data: base64Data,
    },
  };

  const preferredSttModel =
    config.sttModel && config.sttModel.startsWith('gemini')
      ? config.sttModel
      : 'gemini-3.5-transcribe';

  const sttPlan = computeExecutionPlanModels({
    model: preferredSttModel,
    sameModelRetries: clampRetries(config.aiSameModelRetries, 2),
    fallbackEnabled: Boolean(config.aiFallbackEnabled),
    fallbackModel:
      config.aiFallbackModel && config.aiFallbackModel.startsWith('gemini')
        ? config.aiFallbackModel
        : 'gemini-3.5-flash-lite',
    fallbackRetries: clampRetries(config.aiFallbackRetries, 1),
  });
  const usedSttFallback = sttPlan.some((m) => m !== preferredSttModel);

  let lastSttErr: unknown;
  for (let idx = 0; idx < sttPlan.length; idx++) {
    const candidateModel = sttPlan[idx];
    const isTranscribeModel = candidateModel === 'gemini-3.5-transcribe';
    const client = createGeminiClient(
      resolvedGeminiKey,
      isTranscribeModel ? 'v1beta' : undefined
    );

    try {
      const response = await client.models.generateContent({
        model: candidateModel,
        contents: { parts: [audioPart, { text: prompt }] },
      });
      const transcript = response.text?.trim() || '';
      if (!transcript) {
        throw new Error('La transcripción no devolvió texto.');
      }
      return { transcript, model: candidateModel, provider: 'gemini' };
    } catch (err) {
      lastSttErr = err;
      const parsed = parseAiError(err);
      const isNotFound =
        parsed.status === 404 || parsed.rawMessage.toLowerCase().includes('not found');
      const hasDifferentModelAhead = sttPlan.slice(idx + 1).some((m) => m !== candidateModel);

      if (parsed.isAuthError || (!parsed.isTransient && !(isNotFound && hasDifferentModelAhead))) {
        throw new AiFriendlyError(formatFriendlyAiError(err, { usedFallback: usedSttFallback }));
      }
      if (idx < sttPlan.length - 1) {
        await sleep(1800);
      }
    }
  }

  throw new AiFriendlyError(formatFriendlyAiError(lastSttErr, { usedFallback: usedSttFallback }));
}
