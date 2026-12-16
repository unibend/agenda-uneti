import { GoogleGenAI, type Schema } from '@google/genai';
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
}

export async function resolveUserAiRuntime(uid: string): Promise<ResolvedAiRuntime> {
  const { config, geminiKey, openAiKey } = await getDecryptedUserSecrets(uid);
  const provider: AiProviderKind = config.aiProvider || 'gemini';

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
    };
  }

  const resolvedGeminiKey = resolveGeminiKeyWithPolicy(geminiKey);
  return {
    provider: 'gemini',
    model: config.geminiModel || 'gemini-4-hydrogen',
    geminiKey: resolvedGeminiKey,
    openAiKey,
    openAiBaseUrl: config.openAiBaseUrl || '',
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
}): Promise<{ data: T; model: string; provider: AiProviderKind }> {
  const runtime = await resolveUserAiRuntime(params.uid);
  const inlineMedia =
    params.inlineMedia ||
    (params.pdfInlineBase64
      ? { mimeType: 'application/pdf', data: params.pdfInlineBase64 }
      : undefined);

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

    const response = await ai.models.generateContent({
      model: runtime.model,
      contents,
      config: {
        ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
        responseMimeType: 'application/json',
        responseSchema: params.geminiSchema,
      },
    });

    const parsed = JSON.parse(extractJsonObjectString(response.text || '{}')) as T;
    return {
      data: parsed,
      model: runtime.model,
      provider: 'gemini',
    };
  }

  // OpenAI-compatible path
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
  const callOpenAi = async (withResponseFormat: boolean) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runtime.openAiKey}`,
      },
      body: JSON.stringify({
        model: runtime.model,
        messages,
        temperature: 0.2,
        ...(withResponseFormat ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    return res;
  };

  let response = await callOpenAi(true);
  if (response.status === 400) {
    // Some OpenAI-compatible hosts reject response_format
    response = await callOpenAi(false);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `El proveedor OpenAI-compatible respondió ${response.status}: ${errText.slice(0, 260) || response.statusText}`
    );
  }

  const jsonBody = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = jsonBody.choices?.[0]?.message?.content || '{}';
  const parsed = JSON.parse(extractJsonObjectString(content)) as T;

  return {
    data: parsed,
    model: runtime.model,
    provider: 'openai-compatible',
  };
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

  // Default: Gemini STT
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

  let usedModel = preferredSttModel;
  let transcript = '';

  try {
    const transcribeAi = createGeminiClient(resolvedGeminiKey, 'v1beta');
    const response = await transcribeAi.models.generateContent({
      model: preferredSttModel,
      contents: { parts: [audioPart, { text: prompt }] },
    });
    transcript = response.text?.trim() || '';
  } catch (primaryErr) {
    const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const isNotFound =
      errMsg.includes('404') || errMsg.includes('NOT_FOUND') || errMsg.includes('not found');
    if (!isNotFound) {
      throw primaryErr;
    }
    usedModel = config.geminiModel || 'gemini-4-hydrogen';
    const fallbackAi = createGeminiClient(resolvedGeminiKey);
    const fallbackResp = await fallbackAi.models.generateContent({
      model: usedModel,
      contents: { parts: [audioPart, { text: prompt }] },
    });
    transcript = fallbackResp.text?.trim() || '';
  }

  if (!transcript) {
    throw new Error('La transcripción no devolvió texto.');
  }

  return { transcript, model: usedModel, provider: 'gemini' };
}
