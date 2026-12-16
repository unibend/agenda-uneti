export type TelegramExportSource = 'desktop' | 'telethon' | 'canonical';

export interface CanonicalTelegramMessage {
  id: number | string;
  date: string;
  from: string;
  text: string;
  file?: string;
  topic?: string;
  replyToId?: number | string;
  isVoice: boolean;
  isService: boolean;
}

export interface CanonicalTelegramExport {
  canonicalVersion: 1;
  sourceFormat: TelegramExportSource;
  name: string;
  messages: CanonicalTelegramMessage[];
  serviceEventsCount: number;
  voiceRefsCount: number;
  dateRange: string;
}

export interface NormalizeSuccess {
  ok: true;
  chat: CanonicalTelegramExport;
}

export interface NormalizeFailure {
  ok: false;
  reason: string;
}

export type NormalizeResult = NormalizeSuccess | NormalizeFailure;

const INVISIBLE_CHARS_RE = /[\u200B-\u200D\uFEFF]/g;

function cleanInvisible(value: unknown): string {
  return String(value ?? '')
    .replace(INVISIBLE_CHARS_RE, '')
    .trim();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeDateString(rawDate: unknown): string {
  const s = String(rawDate ?? '').trim();
  if (!s) return '';
  // Telethon exports timestamps like "2026-12-12 22:55:49+00:00"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    return s.replace(' ', 'T');
  }
  return s;
}

function parseSortableTimestamp(dateStr: string): number {
  if (!dateStr) return 0;
  const ms = Date.parse(dateStr);
  return Number.isNaN(ms) ? 0 : ms;
}

function parseNumericId(id: number | string): number {
  if (typeof id === 'number' && Number.isFinite(id)) return id;
  const parsed = Number(id);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractDesktopText(rawText: unknown): string {
  if (typeof rawText === 'string') return rawText.trim();
  if (Array.isArray(rawText)) {
    return rawText
      .map((part) => {
        if (typeof part === 'string') return part;
        if (isPlainObject(part)) return String(part.text ?? '');
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

function describeDesktopServiceEvent(msg: Record<string, unknown>): string {
  const action = String(msg.action ?? '').trim();
  const title = cleanInvisible(msg.title);
  const members = Array.isArray(msg.members)
    ? msg.members.map((m) => cleanInvisible(m)).filter(Boolean)
    : [];

  switch (action) {
    case 'pin_message':
      return `[Evento: Fijó el mensaje${msg.message_id ? ` #${String(msg.message_id)}` : ''}]`;
    case 'create_group':
    case 'create_channel':
      return `[Evento: Creó el grupo${title ? ` "${title}"` : ''}]`;
    case 'edit_group_title':
      return `[Evento: Cambió el título del grupo${title ? ` a "${title}"` : ''}]`;
    case 'edit_group_photo':
      return '[Evento: Actualizó la foto del grupo]';
    case 'invite_members':
    case 'join_group_by_link':
      return `[Evento: Se unió o invitó participantes${members.length ? `: ${members.join(', ')}` : ''}]`;
    case 'remove_members':
      return `[Evento: Salió o removió participantes${members.length ? `: ${members.join(', ')}` : ''}]`;
    case 'topic_created':
      return `[Evento: Creó el tema${title ? ` "${title}"` : ''}]`;
    case 'topic_edit':
      return `[Evento: Editó el tema${title ? ` "${title}"` : ''}]`;
    case 'migrate_from_group':
      return `[Evento: Migrado desde el grupo${title ? ` "${title}"` : ''}]`;
    default:
      return action
        ? `[Evento: ${action.replace(/_/g, ' ')}${title ? ` "${title}"` : ''}]`
        : '';
  }
}

function extractRichTextField(value: unknown): string {
  if (typeof value === 'string') return cleanInvisible(value);
  if (isPlainObject(value) && typeof value.text === 'string') {
    return cleanInvisible(value.text);
  }
  return '';
}

function describeTelethonPoll(media: Record<string, unknown>): string {
  const poll = isPlainObject(media.poll) ? media.poll : null;
  if (!poll) return '';
  const question = extractRichTextField(poll.question);
  const answers = Array.isArray(poll.answers)
    ? poll.answers
        .map((ans) => (isPlainObject(ans) ? extractRichTextField(ans.text) : ''))
        .filter(Boolean)
    : [];
  const results = isPlainObject(media.results) ? media.results : null;
  const totalVoters =
    results && typeof results.total_voters === 'number'
      ? ` · ${results.total_voters} votos`
      : '';

  if (!question && answers.length === 0) return '';
  const optionsPart = answers.length > 0 ? ` | Opciones: ${answers.join('; ')}` : '';
  return `[Encuesta: "${question || 'Sin título'}"${optionsPart}${totalVoters}]`;
}

function describeTelethonWebPage(media: Record<string, unknown>, existingMessage: string): string {
  const webpage = isPlainObject(media.webpage) ? media.webpage : null;
  if (!webpage) return '';
  const url = cleanInvisible(webpage.url);
  const title = cleanInvisible(webpage.title);
  if (!url && !title) return '';
  if (url && existingMessage.includes(url)) {
    return title ? `[Enlace: ${title}]` : '';
  }
  return `[Enlace: ${[title, url].filter(Boolean).join(' — ')}]`;
}

function describeTelethonServiceAction(
  action: Record<string, unknown>,
  replyToId?: number | string
): string {
  const kind = String(action._ ?? '');
  const title = cleanInvisible(action.title);

  switch (kind) {
    case 'MessageActionPinMessage':
      return `[Evento: Fijó el mensaje${replyToId ? ` #${String(replyToId)}` : ''}]`;
    case 'MessageActionTopicCreate':
      return `[Evento: Creó el tema${title ? ` "${title}"` : ''}]`;
    case 'MessageActionTopicEdit': {
      const state =
        action.closed === true ? ' (cerrado)' : action.closed === false ? ' (reabierto)' : '';
      return `[Evento: Editó el tema${title ? ` "${title}"` : ''}${state}]`;
    }
    case 'MessageActionChatJoinedByLink':
      return '[Evento: Se unió al grupo mediante enlace de invitación]';
    case 'MessageActionChatJoinedByRequest':
      return '[Evento: Solicitud de ingreso aprobada]';
    case 'MessageActionChatAddUser': {
      const users = Array.isArray(action.users) ? action.users.map(String).join(', ') : '';
      return `[Evento: Agregó participante(s)${users ? ` (IDs: ${users})` : ''}]`;
    }
    case 'MessageActionChatDeleteUser':
      return `[Evento: Salió o fue removido del grupo${action.user_id ? ` (ID: ${String(action.user_id)})` : ''}]`;
    case 'MessageActionChannelMigrateFrom':
    case 'MessageActionChatMigrateTo':
      return `[Evento: Grupo migrado${title ? ` desde "${title}"` : ''}]`;
    case 'MessageActionChatCreate':
      return `[Evento: Creó el grupo${title ? ` "${title}"` : ''}]`;
    case 'MessageActionChatEditTitle':
      return `[Evento: Cambió el título del grupo${title ? ` a "${title}"` : ''}]`;
    case 'MessageActionChatEditPhoto':
      return '[Evento: Actualizó la foto del grupo]';
    case 'MessageActionChatDeletePhoto':
      return '[Evento: Eliminó la foto del grupo]';
    default: {
      const cleanKind = kind.replace(/^MessageAction/, '') || 'Acción de servicio';
      return `[Evento: ${cleanKind}${title ? ` "${title}"` : ''}]`;
    }
  }
}

function extractTelethonAttachment(
  msg: Record<string, unknown>
): { file?: string; isVoice: boolean } {
  const attachmentPath = cleanInvisible(msg.attachment_path);
  const media = isPlainObject(msg.media) ? msg.media : null;
  const mediaKind = media ? String(media._ ?? '') : '';

  let fileNameFromAttr = '';
  let isVoiceAttr = Boolean(media?.voice);
  let mimeType = '';

  if (media && isPlainObject(media.document)) {
    const doc = media.document;
    mimeType = String(doc.mime_type ?? '').toLowerCase();
    if (Array.isArray(doc.attributes)) {
      for (const attr of doc.attributes) {
        if (!isPlainObject(attr)) continue;
        if (attr._ === 'DocumentAttributeFilename' && typeof attr.file_name === 'string') {
          fileNameFromAttr = cleanInvisible(attr.file_name);
        }
        if (attr._ === 'DocumentAttributeAudio' && attr.voice === true) {
          isVoiceAttr = true;
        }
      }
    }
  }

  let file = attachmentPath || fileNameFromAttr || undefined;
  if (!file && mediaKind === 'MessageMediaPhoto') {
    file = 'photo.jpg';
  }

  const lowerFile = (file || '').toLowerCase();
  const isVoice =
    isVoiceAttr ||
    lowerFile.includes('voice_messages') ||
    lowerFile.includes('/voice/') ||
    (mimeType === 'audio/ogg' && lowerFile.includes('voice'));

  return { file, isVoice };
}

function deriveNameFromPath(relativePath?: string, filename?: string): string {
  const candidate = relativePath || filename || '';
  if (!candidate) return '';
  const segments = candidate.split('/').filter(Boolean);
  const leaf = segments[segments.length - 1] || '';
  const leafNoExt = leaf.replace(/\.json$/i, '');

  // If the file is generically named (messages.json / result.json), prefer its parent folder name
  if (/^(messages|result|chat|export)$/i.test(leafNoExt) && segments.length >= 2) {
    const parent = segments[segments.length - 2];
    if (parent) {
      return parent.replace(/[_-]+/g, ' ').trim();
    }
  }

  return leafNoExt.replace(/[_-]+/g, ' ').trim();
}

function isLikelyTelethonMessage(item: unknown): item is Record<string, unknown> {
  if (!isPlainObject(item)) return false;
  if (item._ === 'Message' || item._ === 'MessageService') return true;
  if ('peer_id' in item || 'user_display_name' in item || 'forum_topic_title' in item) {
    return true;
  }
  if ('type' in item || 'text' in item) return false;
  return (
    'id' in item &&
    'date' in item &&
    ('message' in item || isPlainObject(item.action))
  );
}

function isLikelyDesktopMessage(item: unknown): item is Record<string, unknown> {
  if (!isPlainObject(item)) return false;
  return (
    'id' in item &&
    'date' in item &&
    ('text' in item || 'type' in item || 'from' in item || 'actor' in item)
  );
}

function normalizeTelethonMessages(
  rawMessages: unknown[],
  fallbackTitle: string
): CanonicalTelegramExport {
  let detectedTitle = '';
  const normalized: CanonicalTelegramMessage[] = [];

  for (const raw of rawMessages) {
    if (!isPlainObject(raw)) continue;

    const isService = raw._ === 'MessageService' || isPlainObject(raw.action);
    const id = (raw.id as number | string) ?? '';
    const date = normalizeDateString(raw.date);
    const topic = cleanInvisible(raw.forum_topic_title) || undefined;

    const replyHeader = isPlainObject(raw.reply_to) ? raw.reply_to : null;
    const replyToId =
      replyHeader && (typeof replyHeader.reply_to_msg_id === 'number' || typeof replyHeader.reply_to_msg_id === 'string')
        ? (replyHeader.reply_to_msg_id as number | string)
        : undefined;

    const sender =
      cleanInvisible(raw.user_display_name) ||
      cleanInvisible(raw.post_author) ||
      (isPlainObject(raw.from_id) && raw.from_id.user_id
        ? `Usuario ${String(raw.from_id.user_id)}`
        : 'Sistema');

    let bodyParts: string[] = [];
    const baseText = cleanInvisible(raw.message);
    if (baseText) bodyParts.push(baseText);

    if (isService && isPlainObject(raw.action)) {
      const actionKind = String(raw.action._ ?? '');
      const actionTitle = cleanInvisible(raw.action.title);
      if (
        !detectedTitle &&
        actionTitle &&
        (actionKind === 'MessageActionChannelMigrateFrom' ||
          actionKind === 'MessageActionChatCreate' ||
          actionKind === 'MessageActionChatEditTitle')
      ) {
        detectedTitle = actionTitle;
      }
      bodyParts.push(describeTelethonServiceAction(raw.action, replyToId));
    }

    if (isPlainObject(raw.media)) {
      if (raw.media._ === 'MessageMediaPoll') {
        const pollSummary = describeTelethonPoll(raw.media);
        if (pollSummary) bodyParts.push(pollSummary);
      } else if (raw.media._ === 'MessageMediaWebPage') {
        const webSummary = describeTelethonWebPage(raw.media, baseText);
        if (webSummary) bodyParts.push(webSummary);
      }
    }

    const { file, isVoice } = extractTelethonAttachment(raw);
    const text = bodyParts.join(' ').trim();

    if (!text && !file) continue;

    normalized.push({
      id,
      date,
      from: sender,
      text,
      ...(file ? { file } : {}),
      ...(topic ? { topic } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
      isVoice,
      isService,
    });
  }

  return finalizeCanonicalExport(
    'telethon',
    detectedTitle || fallbackTitle || 'Chat de Telegram',
    normalized
  );
}

function normalizeDesktopMessages(
  rawMessages: unknown[],
  explicitName: string,
  fallbackTitle: string
): CanonicalTelegramExport {
  const normalized: CanonicalTelegramMessage[] = [];

  for (const raw of rawMessages) {
    if (!isPlainObject(raw)) continue;

    const isService = raw.type === 'service' || Boolean(raw.action);
    const id = (raw.id as number | string) ?? '';
    const date = normalizeDateString(raw.date);
    const from = cleanInvisible(raw.from) || cleanInvisible(raw.actor) || 'Sistema';
    let text = extractDesktopText(raw.text);

    if (!text && isService) {
      text = describeDesktopServiceEvent(raw);
    }

    // Preserve Desktop poll objects if present
    if (isPlainObject(raw.poll)) {
      const q = cleanInvisible(raw.poll.question);
      const opts = Array.isArray(raw.poll.answers)
        ? raw.poll.answers
            .map((a) => (isPlainObject(a) ? cleanInvisible(a.text) : ''))
            .filter(Boolean)
        : [];
      const pollText = `[Encuesta: "${q || 'Encuesta'}"${opts.length ? ` | Opciones: ${opts.join('; ')}` : ''}]`;
      text = text ? `${text} ${pollText}` : pollText;
    }

    const file = cleanInvisible(raw.file) || undefined;
    const isVoice =
      raw.media_type === 'voice_message' ||
      (typeof file === 'string' && file.toLowerCase().includes('voice_messages'));
    const replyToId =
      typeof raw.reply_to_message_id === 'number' || typeof raw.reply_to_message_id === 'string'
        ? raw.reply_to_message_id
        : undefined;

    if (!text && !file) continue;

    normalized.push({
      id,
      date,
      from,
      text,
      ...(file ? { file } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
      isVoice,
      isService,
    });
  }

  return finalizeCanonicalExport(
    'desktop',
    cleanInvisible(explicitName) || fallbackTitle || 'Chat de Telegram',
    normalized
  );
}

function finalizeCanonicalExport(
  sourceFormat: TelegramExportSource,
  name: string,
  messages: CanonicalTelegramMessage[]
): CanonicalTelegramExport {
  const sorted = [...messages].sort((a, b) => {
    const tDiff = parseSortableTimestamp(a.date) - parseSortableTimestamp(b.date);
    if (tDiff !== 0) return tDiff;
    return parseNumericId(a.id) - parseNumericId(b.id);
  });

  const firstDate = sorted[0]?.date ? sorted[0].date.slice(0, 10) : '';
  const lastDate = sorted[sorted.length - 1]?.date
    ? sorted[sorted.length - 1].date.slice(0, 10)
    : '';
  const dateRange = firstDate && lastDate ? `${firstDate} · ${lastDate}` : 'Sin rango';

  return {
    canonicalVersion: 1,
    sourceFormat,
    name: cleanInvisible(name) || 'Chat de Telegram',
    messages: sorted,
    serviceEventsCount: sorted.filter((m) => m.isService).length,
    voiceRefsCount: sorted.filter((m) => m.isVoice).length,
    dateRange,
  };
}

export function normalizeTelegramExport(
  parsed: unknown,
  context?: { filename?: string; relativePath?: string }
): NormalizeResult {
  const fallbackTitle = deriveNameFromPath(context?.relativePath, context?.filename);
  const pathHint = (context?.relativePath || context?.filename || '').toLowerCase();

  // Case 1: Root JSON Array (Telethon / MTProto export)
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return {
        ok: false,
        reason: 'El arreglo JSON está vacío (0 mensajes).',
      };
    }

    const sample = parsed.slice(0, 20);
    const hasTelethonShape = sample.some(isLikelyTelethonMessage);
    const hasDesktopShape = sample.some(isLikelyDesktopMessage);

    if (!hasTelethonShape && !hasDesktopShape) {
      return {
        ok: false,
        reason: 'Arreglo JSON sin estructura de mensajes de Telegram.',
      };
    }

    const chat = hasTelethonShape
      ? normalizeTelethonMessages(parsed, fallbackTitle)
      : normalizeDesktopMessages(parsed, '', fallbackTitle);

    if (chat.messages.length === 0) {
      return {
        ok: false,
        reason: 'No se encontraron mensajes procesables en el arreglo.',
      };
    }

    return { ok: true, chat };
  }

  // Case 2: Wrapper object
  if (isPlainObject(parsed)) {
    // Already canonical
    if (parsed.canonicalVersion === 1 && Array.isArray(parsed.messages)) {
      const normalized = parsed.messages
        .filter(isPlainObject)
        .map((m) => ({
          id: (m.id as number | string) ?? '',
          date: normalizeDateString(m.date),
          from: cleanInvisible(m.from) || 'Sistema',
          text: cleanInvisible(m.text),
          ...(cleanInvisible(m.file) ? { file: cleanInvisible(m.file) } : {}),
          ...(cleanInvisible(m.topic) ? { topic: cleanInvisible(m.topic) } : {}),
          ...(m.replyToId !== undefined ? { replyToId: m.replyToId as number | string } : {}),
          isVoice: Boolean(m.isVoice),
          isService: Boolean(m.isService),
        }))
        .filter((m) => Boolean(m.text || m.file));

      if (normalized.length === 0) {
        return { ok: false, reason: 'El archivo canónico no contiene mensajes.' };
      }

      return {
        ok: true,
        chat: finalizeCanonicalExport(
          (parsed.sourceFormat as TelegramExportSource) || 'canonical',
          cleanInvisible(parsed.name) || fallbackTitle || 'Chat de Telegram',
          normalized
        ),
      };
    }

    // Standard wrapper `{ name, messages: [...] }` (Desktop or wrapped Telethon)
    if (Array.isArray(parsed.messages)) {
      if (parsed.messages.length === 0) {
        return {
          ok: false,
          reason: 'El arreglo "messages" está vacío (0 mensajes).',
        };
      }

      const sample = parsed.messages.slice(0, 20);
      const hasTelethonShape = sample.some(isLikelyTelethonMessage);
      const hasDesktopShape = sample.some(isLikelyDesktopMessage);

      if (!hasTelethonShape && !hasDesktopShape) {
        return {
          ok: false,
          reason: 'El arreglo "messages" no contiene mensajes válidos de Telegram.',
        };
      }

      const explicitName = cleanInvisible(parsed.name);
      const chat = hasTelethonShape
        ? normalizeTelethonMessages(parsed.messages, explicitName || fallbackTitle)
        : normalizeDesktopMessages(parsed.messages, explicitName, fallbackTitle);

      if (chat.messages.length === 0) {
        return {
          ok: false,
          reason: 'No se encontraron mensajes procesables en la exportación.',
        };
      }

      return { ok: true, chat };
    }

    // Friendly diagnostics for common non-chat JSONs found in Telethon export folders
    if (
      parsed._ === 'MessageMediaPoll' ||
      parsed._ === 'Poll' ||
      'poll' in parsed ||
      'answers' in parsed ||
      pathHint.includes('poll')
    ) {
      return {
        ok: false,
        reason: 'Archivo auxiliar de encuesta (poll), no es un historial de chat.',
      };
    }

    return {
      ok: false,
      reason: 'Objeto JSON sin arreglo de mensajes de Telegram.',
    };
  }

  return {
    ok: false,
    reason: 'El contenido JSON no es un objeto ni un arreglo válido.',
  };
}

export function formatCanonicalMessages(
  messages: CanonicalTelegramMessage[],
  options?: { maxMessages?: number }
): string {
  const slice =
    options?.maxMessages && options.maxMessages > 0
      ? messages.slice(-options.maxMessages)
      : messages;

  return slice
    .map((m) => {
      const dateStr = m.date.replace('T', ' ').slice(0, 16);
      const topicTag = m.topic ? ` [Tema: ${m.topic}]` : '';
      const replyTag = m.replyToId !== undefined ? ` (resp. #${String(m.replyToId)})` : '';
      const fileTag = m.file ? ` [Archivo: ${m.file}]` : '';
      const body = `${m.text}${fileTag}`.trim();
      if (!body) return '';
      return `#${String(m.id)} [${dateStr}]${topicTag} ${m.from}${replyTag}: ${body}`;
    })
    .filter(Boolean)
    .join('\n');
}
