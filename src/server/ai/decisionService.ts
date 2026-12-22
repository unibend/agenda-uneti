import { GoogleGenAI } from '@google/genai';
import type { CanonicalTelegramMessage } from '../../lib/telegramNormalizer.ts';
import {
  getDecryptedUserSecrets,
  isHostGeminiFallbackEnabled,
} from '../db/repository.ts';

export type DecisionModelId = 'gemini-decision-2' | 'gemini-decision-1';

export const DEFAULT_DECISION_MODEL: DecisionModelId = 'gemini-decision-2';
export const DEFAULT_DECISION_THRESHOLD = 0.35;
export const MIN_DECISION_THRESHOLD = 0.1;
export const MAX_DECISION_THRESHOLD = 0.9;

const DECISION_MAX_QUESTIONS_PER_CALL = 400;
const DECISION_WINDOW_MESSAGES = 650;
const DECISION_CONTEXT_OVERLAP = 20;
const DECISION_MAX_WINDOW_CHARS = 220_000;
const DECISION_MAX_CORPUS_CHARS = 280_000;
const DECISION_TIMEOUT_MS = 35_000;
const DECISION_MAX_INLINE_BYTES = 45 * 1024 * 1024;

export function clampDecisionThreshold(value: unknown, fallback = DEFAULT_DECISION_THRESHOLD): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(MAX_DECISION_THRESHOLD, Math.max(MIN_DECISION_THRESHOLD, value));
  return Math.round(clamped * 100) / 100;
}

export function normalizeDecisionModel(value: unknown): DecisionModelId | '' {
  if (value === 'gemini-decision-1') return 'gemini-decision-1';
  if (value === 'gemini-decision-2') return 'gemini-decision-2';
  if (value === '') return '';
  return DEFAULT_DECISION_MODEL;
}

function createDecisionsClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: DECISION_TIMEOUT_MS,
    },
  });
}

function formatDecisionApiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Error desconocido');
  const lower = raw.toLowerCase();
  if (
    lower.includes('safety') ||
    lower.includes('prohibited_content') ||
    lower.includes('blocklist') ||
    lower.includes('image_safety') ||
    lower.includes('content_blocked')
  ) {
    return 'Bloqueo de seguridad de Decision API; se usó el filtro clásico.';
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api key')) {
    return 'Clave de Gemini inválida o sin permiso para Decision API.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Cuota de Decision API agotada temporalmente; se usó el filtro clásico.';
  }
  if (lower.includes('404')) {
    return 'Modelo de Decision API no disponible en esta cuenta; se usó el filtro clásico.';
  }
  if (lower.includes('timeout') || lower.includes('abort')) {
    return 'Decision API tardó demasiado en responder; se usó el filtro clásico.';
  }
  return 'Decision API no respondió correctamente; se usó el filtro clásico.';
}

export interface DecisionRuntimeConfig {
  enabled: boolean;
  model: DecisionModelId | '';
  threshold: number;
  apiKey?: string;
  fallbackReason?: string;
}

export async function resolveDecisionRuntime(uid: string): Promise<DecisionRuntimeConfig> {
  try {
    const { config, geminiKey } = await getDecryptedUserSecrets(uid);
    const enabledFlag = config.decisionEnabled !== false;
    const model =
      config.decisionModel === undefined
        ? DEFAULT_DECISION_MODEL
        : normalizeDecisionModel(config.decisionModel);
    const threshold = clampDecisionThreshold(config.decisionThreshold, DEFAULT_DECISION_THRESHOLD);

    if (!enabledFlag) {
      return {
        enabled: false,
        model,
        threshold,
        fallbackReason: 'Decision desactivado en Configuración.',
      };
    }

    if (!model) {
      return {
        enabled: false,
        model: '',
        threshold,
        fallbackReason: 'Sin modelo Decision seleccionado.',
      };
    }

    if (config.aiProvider === 'openai-compatible') {
      return {
        enabled: false,
        model,
        threshold,
        fallbackReason: 'Proveedor activo OpenAI-compatible (Decision requiere Gemini).',
      };
    }

    const hostKey = isHostGeminiFallbackEnabled() ? process.env.GEMINI_API_KEY?.trim() || '' : '';
    const apiKey = geminiKey.trim() || hostKey;

    if (!apiKey) {
      return {
        enabled: false,
        model,
        threshold,
        fallbackReason: 'Sin clave de Gemini configurada para Decision.',
      };
    }

    return {
      enabled: true,
      model,
      threshold,
      apiKey,
    };
  } catch {
    return {
      enabled: false,
      model: DEFAULT_DECISION_MODEL,
      threshold: DEFAULT_DECISION_THRESHOLD,
      fallbackReason: 'No se pudo leer la configuración de Decision.',
    };
  }
}

interface DecisionNoulAnswer {
  type?: string;
  noul?: number;
  confidence?: number;
}

interface DecisionCreateResponse {
  answers?: Record<string, DecisionNoulAnswer | undefined>;
  prompt_feedback?: { block_reason?: string };
}

function compactMsgLine(m: CanonicalTelegramMessage): string {
  const dateStr = (m.date || '').replace('T', ' ').slice(0, 16);
  const replyTag = m.replyToId !== undefined ? ` (resp.#${String(m.replyToId)})` : '';
  const body = (m.text || (m.file ? `[Archivo: ${m.file}]` : '')).replace(/\s+/g, ' ').trim();
  const clipped = body.length > 520 ? `${body.slice(0, 520)}…` : body;
  return `#${String(m.id)} [${dateStr}] ${m.from}${replyTag}: ${clipped}`;
}

export interface ChatDecisionResult {
  used: boolean;
  model?: DecisionModelId;
  threshold: number;
  scores: Record<string, number>;
  scoredCount: number;
  promotedCount: number;
  fallbackReason?: string;
}

export async function scoreChatMessagesWithDecision(params: {
  uid: string;
  chatTitle: string;
  messages: CanonicalTelegramMessage[];
  candidateIndices: number[];
}): Promise<ChatDecisionResult> {
  const runtime = await resolveDecisionRuntime(params.uid);
  if (!runtime.enabled || !runtime.apiKey || !runtime.model) {
    return {
      used: false,
      threshold: runtime.threshold,
      scores: {},
      scoredCount: 0,
      promotedCount: 0,
      fallbackReason: runtime.fallbackReason,
    };
  }

  const candidateList = Array.from(new Set(params.candidateIndices))
    .filter((idx) => idx >= 0 && idx < params.messages.length)
    .sort((a, b) => a - b);

  if (candidateList.length === 0) {
    return {
      used: true,
      model: runtime.model,
      threshold: runtime.threshold,
      scores: {},
      scoredCount: 0,
      promotedCount: 0,
    };
  }

  const client = createDecisionsClient(runtime.apiKey);
  const byId = new Map<string, number>();
  params.messages.forEach((m, idx) => {
    if (m.id !== undefined && m.id !== null && String(m.id) !== '') {
      byId.set(String(m.id), idx);
    }
  });

  // Partition candidates into safe windows well under 262,144 tokens
  const windows: number[][] = [];
  let currentWindow: number[] = [];
  for (const idx of candidateList) {
    const startIdx = currentWindow[0];
    if (
      currentWindow.length >= DECISION_MAX_QUESTIONS_PER_CALL ||
      (startIdx !== undefined && idx - startIdx > DECISION_WINDOW_MESSAGES)
    ) {
      windows.push(currentWindow);
      currentWindow = [idx];
    } else {
      currentWindow.push(idx);
    }
  }
  if (currentWindow.length > 0) windows.push(currentWindow);

  const scores: Record<string, number> = {};
  let scoredCount = 0;

  try {
    for (const windowCandidateIndices of windows) {
      const minIdx = Math.max(0, windowCandidateIndices[0] - DECISION_CONTEXT_OVERLAP);
      const maxIdx = Math.min(
        params.messages.length - 1,
        windowCandidateIndices[windowCandidateIndices.length - 1] + 5
      );

      const contextSet = new Set<number>();
      for (let i = minIdx; i <= maxIdx; i += 1) {
        contextSet.add(i);
      }

      // Pull direct reply parents into context so answers to questions stay clear
      for (const idx of windowCandidateIndices) {
        const replyId = params.messages[idx]?.replyToId;
        if (replyId !== undefined && replyId !== null) {
          const parentIdx = byId.get(String(replyId));
          if (parentIdx !== undefined) {
            contextSet.add(parentIdx);
          }
        }
      }

      const sortedContextIndices = Array.from(contextSet).sort((a, b) => a - b);
      const contextLines: string[] = [];
      let totalChars = 0;
      for (const idx of sortedContextIndices) {
        const line = compactMsgLine(params.messages[idx]);
        if (totalChars + line.length + 1 > DECISION_MAX_WINDOW_CHARS) {
          break;
        }
        contextLines.push(line);
        totalChars += line.length + 1;
      }

      const inputText = [
        `Chat académico de Telegram: "${params.chatTitle || 'Curso'}"`,
        'Evalúa la relevancia académica de cada mensaje indicado respecto al contexto del chat:',
        contextLines.join('\n'),
      ].join('\n');

      const questions: Record<string, { type: 'noul'; instructions: string }> = {};
      const keyToMsgId = new Map<string, string>();

      for (const idx of windowCandidateIndices) {
        const msg = params.messages[idx];
        const msgIdStr = String(msg.id ?? idx);
        const snippet = (msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        const qKey = `m_${idx}`;
        keyToMsgId.set(qKey, msgIdStr);
        questions[qKey] = {
          type: 'noul',
          instructions: `¿El mensaje #${msgIdStr} de ${msg.from} ("${snippet}") contiene o responde información académicamente útil (fechas, prórrogas, requisitos, entregas, ponderaciones, notas, horarios, modalidad, reglas de grupo/IA, preguntas importantes sobre tareas o enlaces/archivos), en lugar de ser solo charla informal, saludos, bromas o relleno?`,
        };
      }

      const rawResult = (await (
        client as unknown as {
          decisions: {
            create: (payload: Record<string, unknown>) => Promise<DecisionCreateResponse>;
          };
        }
      ).decisions.create({
        model: runtime.model,
        input: inputText,
        questions,
      })) as DecisionCreateResponse;

      if (!rawResult?.answers || Object.keys(rawResult.answers).length === 0) {
        const blockReason = rawResult?.prompt_feedback?.block_reason;
        throw new Error(
          blockReason
            ? `safety: ${blockReason}`
            : 'Decision API no devolvió respuestas para este lote.'
        );
      }

      for (const [qKey, answer] of Object.entries(rawResult.answers)) {
        const msgId = keyToMsgId.get(qKey);
        if (!msgId || !answer || typeof answer.noul !== 'number' || !Number.isFinite(answer.noul)) {
          continue;
        }
        const bounded = Math.min(1, Math.max(0, Math.round(answer.noul * 1000) / 1000));
        scores[msgId] = bounded;
        scoredCount += 1;
      }
    }

    const promotedCount = Object.values(scores).filter((s) => s >= runtime.threshold).length;
    return {
      used: true,
      model: runtime.model,
      threshold: runtime.threshold,
      scores,
      scoredCount,
      promotedCount,
    };
  } catch (err) {
    console.warn('Decision chat scoring fallback:', err instanceof Error ? err.message : err);
    return {
      used: false,
      threshold: runtime.threshold,
      scores: {},
      scoredCount: 0,
      promotedCount: 0,
      fallbackReason: formatDecisionApiError(err),
    };
  }
}

export interface MediaTriageResult {
  used: boolean;
  model?: DecisionModelId;
  threshold: number;
  score?: number;
  confidence?: number;
  isRelevant: boolean;
  fallbackReason?: string;
}

export async function triageMediaWithDecision(params: {
  uid: string;
  filename: string;
  mimeType: string;
  base64Data?: string;
  extractedText?: string;
  courseHint?: string;
}): Promise<MediaTriageResult> {
  const runtime = await resolveDecisionRuntime(params.uid);
  if (!runtime.enabled || !runtime.apiKey || !runtime.model) {
    return {
      used: false,
      threshold: runtime.threshold,
      isRelevant: true,
      fallbackReason: runtime.fallbackReason,
    };
  }

  const client = createDecisionsClient(runtime.apiKey);
  const isImage = params.mimeType.startsWith('image/');
  const isPdf = params.mimeType === 'application/pdf';
  const cleanText = (params.extractedText || '').trim();
  const base64Bytes = params.base64Data ? Math.floor((params.base64Data.length * 3) / 4) : 0;

  const inputBlocks: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: `Archivo subido: "${params.filename || 'archivo'}"${params.courseHint ? ` · Pista de materia: ${params.courseHint}` : ''}.\n`,
    },
  ];

  if (params.base64Data && base64Bytes > 0 && base64Bytes <= DECISION_MAX_INLINE_BYTES && (isImage || isPdf)) {
    if (isImage) {
      inputBlocks.push({
        type: 'image',
        data: params.base64Data,
        mime_type: params.mimeType,
        resolution: 'low',
      });
    } else {
      inputBlocks.push({
        type: 'document',
        data: params.base64Data,
        mime_type: 'application/pdf',
        resolution: 'low',
      });
    }
  } else if (cleanText) {
    inputBlocks.push({
      type: 'text',
      text: cleanText.slice(0, 45_000),
    });
  } else {
    return {
      used: false,
      threshold: runtime.threshold,
      isRelevant: true,
      fallbackReason: 'El archivo excede el límite de triaje rápido; se envió directo al análisis.',
    };
  }

  try {
    const rawResult = (await (
      client as unknown as {
        decisions: {
          create: (payload: Record<string, unknown>) => Promise<DecisionCreateResponse>;
        };
      }
    ).decisions.create({
      model: runtime.model,
      input: inputBlocks,
      questions: {
        academic_relevance: {
          type: 'noul',
          instructions:
            '¿Este documento o imagen contiene información académica universitaria útil (sílabo, cronograma, rúbrica, guía, enunciado de tarea/proyecto, fechas, calificaciones, horario, foto de pizarra, captura de plataforma o aviso oficial), en lugar de ser ruido irrelevante (meme, sticker, foto personal sin relación, captura vacía o publicidad)?',
        },
      },
    })) as DecisionCreateResponse;

    const answer = rawResult?.answers?.academic_relevance;
    if (!answer || typeof answer.noul !== 'number' || !Number.isFinite(answer.noul)) {
      const blockReason = rawResult?.prompt_feedback?.block_reason;
      throw new Error(blockReason ? `safety: ${blockReason}` : 'Respuesta vacía en triaje.');
    }

    const score = Math.min(1, Math.max(0, Math.round(answer.noul * 1000) / 1000));
    const confidence =
      typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
        ? Math.min(1, Math.max(0, Math.round(answer.confidence * 1000) / 1000))
        : undefined;

    return {
      used: true,
      model: runtime.model,
      threshold: runtime.threshold,
      score,
      confidence,
      isRelevant: score >= runtime.threshold,
    };
  } catch (err) {
    console.warn('Decision media triage fallback:', err instanceof Error ? err.message : err);
    return {
      used: false,
      threshold: runtime.threshold,
      isRelevant: true,
      fallbackReason: formatDecisionApiError(err),
    };
  }
}

export interface CorpusSourceCandidate {
  key: string;
  label: string;
  kind: 'chat' | 'audio' | 'pdf' | 'moodle';
  text: string;
}

export interface CorpusRankingResult {
  used: boolean;
  model?: DecisionModelId;
  threshold: number;
  selectedKeys: string[];
  scoresByKey: Record<string, number>;
  totalSources: number;
  keptSources: number;
  fallbackReason?: string;
}

export async function rankCorpusSourcesWithDecision(params: {
  uid: string;
  question: string;
  sources: CorpusSourceCandidate[];
}): Promise<CorpusRankingResult> {
  const allKeys = params.sources.map((s) => s.key);
  const runtime = await resolveDecisionRuntime(params.uid);

  if (!runtime.enabled || !runtime.apiKey || !runtime.model) {
    return {
      used: false,
      threshold: runtime.threshold,
      selectedKeys: allKeys,
      scoresByKey: {},
      totalSources: params.sources.length,
      keptSources: params.sources.length,
      fallbackReason: runtime.fallbackReason,
    };
  }

  // When there is only 1 source, reranking saves nothing; pass directly
  if (params.sources.length <= 1) {
    return {
      used: false,
      model: runtime.model,
      threshold: runtime.threshold,
      selectedKeys: allKeys,
      scoresByKey: {},
      totalSources: params.sources.length,
      keptSources: params.sources.length,
      fallbackReason: 'Una sola fuente seleccionada (no requiere filtrado previo).',
    };
  }

  const client = createDecisionsClient(runtime.apiKey);
  const perSourceCap = Math.max(
    1800,
    Math.floor(DECISION_MAX_CORPUS_CHARS / Math.max(1, params.sources.length))
  );

  const previewBlocks = params.sources.map((src, i) => {
    const trimmed =
      src.text.length > perSourceCap
        ? `${src.text.slice(0, Math.floor(perSourceCap * 0.65))}\n...\n${src.text.slice(-Math.floor(perSourceCap * 0.35))}`
        : src.text;
    return `[FUENTE #${i + 1} | ${src.kind.toUpperCase()} | ${src.label}]\n${trimmed}`;
  });

  const questions: Record<string, { type: 'noul'; instructions: string }> = {};
  const qKeyToSourceKey = new Map<string, string>();
  params.sources.forEach((src, i) => {
    const qKey = `s_${i}`;
    qKeyToSourceKey.set(qKey, src.key);
    questions[qKey] = {
      type: 'noul',
      instructions: `Para responder la pregunta "${params.question.slice(0, 260)}", ¿es relevante incluir la FUENTE #${i + 1} (${src.label}, tipo ${src.kind}) porque contiene hechos, fechas, requisitos, reglas, respuestas o contexto relacionados?`,
    };
  });

  try {
    const rawResult = (await (
      client as unknown as {
        decisions: {
          create: (payload: Record<string, unknown>) => Promise<DecisionCreateResponse>;
        };
      }
    ).decisions.create({
      model: runtime.model,
      input: `PREGUNTA DEL ESTUDIANTE:\n${params.question}\n\nFUENTES DISPONIBLES:\n${previewBlocks.join('\n\n')}`,
      questions,
    })) as DecisionCreateResponse;

    if (!rawResult?.answers || Object.keys(rawResult.answers).length === 0) {
      const blockReason = rawResult?.prompt_feedback?.block_reason;
      throw new Error(blockReason ? `safety: ${blockReason}` : 'Sin respuestas de ranking.');
    }

    const scoresByKey: Record<string, number> = {};
    for (const [qKey, answer] of Object.entries(rawResult.answers)) {
      const srcKey = qKeyToSourceKey.get(qKey);
      if (!srcKey || !answer || typeof answer.noul !== 'number' || !Number.isFinite(answer.noul)) {
        continue;
      }
      scoresByKey[srcKey] = Math.min(1, Math.max(0, Math.round(answer.noul * 1000) / 1000));
    }

    const sortedKeys = [...allKeys].sort(
      (a, b) => (scoresByKey[b] ?? 0) - (scoresByKey[a] ?? 0)
    );
    const aboveThreshold = sortedKeys.filter((k) => (scoresByKey[k] ?? 0) >= runtime.threshold);

    // High-recall minimum floor: always keep at least top 2 sources so answers never lose context silently
    const minFloor = Math.min(2, sortedKeys.length);
    const selectedKeys =
      aboveThreshold.length >= minFloor ? aboveThreshold : sortedKeys.slice(0, minFloor);

    return {
      used: true,
      model: runtime.model,
      threshold: runtime.threshold,
      selectedKeys,
      scoresByKey,
      totalSources: params.sources.length,
      keptSources: selectedKeys.length,
    };
  } catch (err) {
    console.warn('Decision corpus ranking fallback:', err instanceof Error ? err.message : err);
    return {
      used: false,
      threshold: runtime.threshold,
      selectedKeys: allKeys,
      scoresByKey: {},
      totalSources: params.sources.length,
      keptSources: params.sources.length,
      fallbackReason: formatDecisionApiError(err),
    };
  }
}
