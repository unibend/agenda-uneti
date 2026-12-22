export type TelegramExportSource = 'desktop' | 'telethon' | 'canonical';

export type AdminDetectionReason =
  | 'flag'
  | 'post_author'
  | 'service_actor'
  | 'pinned_actor'
  | 'metadata'
  | 'manual';

export interface CanonicalTelegramMessage {
  id: number | string;
  date: string;
  from: string;
  fromId?: string;
  text: string;
  file?: string;
  topic?: string;
  replyToId?: number | string;
  isVoice: boolean;
  isService: boolean;
  isPinned?: boolean;
  isAdmin?: boolean;
  adminReason?: AdminDetectionReason;
}

export interface SenderSummary {
  name: string;
  fromId?: string;
  messageCount: number;
  isAutoAdmin: boolean;
  adminReason?: AdminDetectionReason;
}

export interface CanonicalTelegramExport {
  canonicalVersion: 1;
  sourceFormat: TelegramExportSource;
  name: string;
  messages: CanonicalTelegramMessage[];
  serviceEventsCount: number;
  voiceRefsCount: number;
  dateRange: string;
  detectedAdmins?: string[];
  availableSenders?: SenderSummary[];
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

function normalizeMatchKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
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

function extractRawFromId(raw: Record<string, unknown>): string | undefined {
  const fid = raw.from_id;
  if (typeof fid === 'string' && fid.trim()) return cleanInvisible(fid);
  if (typeof fid === 'number' && Number.isFinite(fid)) return String(fid);
  if (isPlainObject(fid)) {
    if (fid.user_id !== undefined && fid.user_id !== null) return `user${String(fid.user_id)}`;
    if (fid.channel_id !== undefined && fid.channel_id !== null) {
      return `channel${String(fid.channel_id)}`;
    }
    if (fid.chat_id !== undefined && fid.chat_id !== null) return `chat${String(fid.chat_id)}`;
  }
  const aid = raw.actor_id;
  if (typeof aid === 'string' && aid.trim()) return cleanInvisible(aid);
  if (typeof aid === 'number' && Number.isFinite(aid)) return String(aid);
  return undefined;
}

function isTruthyAdminRole(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value !== 'string') return false;
  const lower = normalizeMatchKey(value);
  return (
    lower === 'admin' ||
    lower === 'administrator' ||
    lower === 'administrador' ||
    lower === 'creator' ||
    lower === 'owner' ||
    lower === 'creador' ||
    lower === 'propietario' ||
    lower === 'moderator' ||
    lower === 'moderador' ||
    lower.includes('admin') ||
    lower.includes('creator') ||
    lower.includes('owner')
  );
}

function detectExplicitAdminFlag(raw: Record<string, unknown>): {
  isAdmin: boolean;
  reason?: AdminDetectionReason;
} {
  if (
    raw.is_admin === true ||
    raw.sender_is_admin === true ||
    raw.is_creator === true ||
    raw.sender_is_creator === true ||
    raw.is_owner === true ||
    raw.admin === true ||
    raw.isAdmin === true ||
    Boolean(cleanInvisible(raw.admin_title)) ||
    Boolean(cleanInvisible(raw.sender_admin_title)) ||
    Boolean(cleanInvisible(raw.admin_rank)) ||
    isPlainObject(raw.admin_rights)
  ) {
    return { isAdmin: true, reason: 'flag' };
  }

  if (
    isTruthyAdminRole(raw.role) ||
    isTruthyAdminRole(raw.sender_role) ||
    isTruthyAdminRole(raw.participant_role) ||
    isTruthyAdminRole(raw.rank) ||
    isTruthyAdminRole(raw.sender_status) ||
    isTruthyAdminRole(raw.user_role)
  ) {
    return { isAdmin: true, reason: 'flag' };
  }

  if (isPlainObject(raw.sender)) {
    const senderObj = raw.sender;
    if (
      senderObj.is_admin === true ||
      senderObj.is_creator === true ||
      senderObj.admin === true ||
      isPlainObject(senderObj.admin_rights) ||
      isTruthyAdminRole(senderObj.role) ||
      isTruthyAdminRole(senderObj.rank) ||
      isTruthyAdminRole(senderObj.status)
    ) {
      return { isAdmin: true, reason: 'flag' };
    }
  }

  if (cleanInvisible(raw.post_author)) {
    return { isAdmin: true, reason: 'post_author' };
  }

  return { isAdmin: false };
}

function extractAdminsFromMetadata(root: Record<string, unknown>): {
  adminIds: Set<string>;
  adminNames: Set<string>;
} {
  const adminIds = new Set<string>();
  const adminNames = new Set<string>();

  const ingestEntry = (entry: unknown) => {
    if (typeof entry === 'string' && entry.trim()) {
      adminNames.add(normalizeMatchKey(cleanInvisible(entry)));
      return;
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      adminIds.add(String(entry));
      adminIds.add(`user${String(entry)}`);
      return;
    }
    if (!isPlainObject(entry)) return;
    const isAdminEntry =
      entry.is_admin === true ||
      entry.is_creator === true ||
      entry.admin === true ||
      isPlainObject(entry.admin_rights) ||
      isTruthyAdminRole(entry.role) ||
      isTruthyAdminRole(entry.rank) ||
      isTruthyAdminRole(entry.status) ||
      !('role' in entry || 'status' in entry || 'is_admin' in entry || 'is_creator' in entry);

    if (!isAdminEntry) return;
    for (const idKey of ['id', 'user_id', 'from_id']) {
      const idVal = entry[idKey];
      if (typeof idVal === 'number' && Number.isFinite(idVal)) {
        adminIds.add(String(idVal));
        adminIds.add(`user${String(idVal)}`);
      } else if (typeof idVal === 'string' && idVal.trim()) {
        adminIds.add(cleanInvisible(idVal));
      }
    }
    for (const nameKey of ['name', 'display_name', 'user_display_name', 'username', 'first_name']) {
      const nameVal = cleanInvisible(entry[nameKey]);
      if (nameVal) adminNames.add(normalizeMatchKey(nameVal));
    }
  };

  for (const listKey of ['admins', 'administrators', 'chat_admins', 'group_admins', 'moderators']) {
    const val = root[listKey];
    if (Array.isArray(val)) {
      val.forEach(ingestEntry);
    }
  }

  for (const participantsKey of ['participants', 'members', 'users']) {
    const val = root[participantsKey];
    if (!Array.isArray(val)) continue;
    for (const entry of val) {
      if (!isPlainObject(entry)) continue;
      if (
        entry.is_admin === true ||
        entry.is_creator === true ||
        entry.admin === true ||
        isPlainObject(entry.admin_rights) ||
        isTruthyAdminRole(entry.role) ||
        isTruthyAdminRole(entry.rank) ||
        isTruthyAdminRole(entry.status)
      ) {
        ingestEntry(entry);
      }
    }
  }

  return { adminIds, adminNames };
}

function isAdminServiceActionDesktop(action: string): boolean {
  return (
    action === 'pin_message' ||
    action === 'topic_created' ||
    action === 'topic_edit' ||
    action === 'edit_group_title' ||
    action === 'edit_group_photo' ||
    action === 'create_group' ||
    action === 'create_channel' ||
    action === 'remove_members' ||
    action === 'migrate_from_group'
  );
}

function isAdminServiceActionTelethon(kind: string): boolean {
  return (
    kind === 'MessageActionPinMessage' ||
    kind === 'MessageActionTopicCreate' ||
    kind === 'MessageActionTopicEdit' ||
    kind === 'MessageActionChatEditTitle' ||
    kind === 'MessageActionChatEditPhoto' ||
    kind === 'MessageActionChatDeletePhoto' ||
    kind === 'MessageActionChatCreate' ||
    kind === 'MessageActionChannelCreate' ||
    kind === 'MessageActionChannelMigrateFrom'
  );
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
  fallbackTitle: string,
  metadataAdmins?: { adminIds: Set<string>; adminNames: Set<string> }
): CanonicalTelegramExport {
  let detectedTitle = '';
  const normalized: CanonicalTelegramMessage[] = [];
  const pinnedMessageIds = new Set<string>();
  const serviceAdminKeys = new Map<string, AdminDetectionReason>();

  for (const raw of rawMessages) {
    if (!isPlainObject(raw)) continue;

    const isService = raw._ === 'MessageService' || isPlainObject(raw.action);
    const id = (raw.id as number | string) ?? '';
    const date = normalizeDateString(raw.date);
    const topic = cleanInvisible(raw.forum_topic_title) || undefined;
    const fromId = extractRawFromId(raw);

    const replyHeader = isPlainObject(raw.reply_to) ? raw.reply_to : null;
    const replyToId =
      replyHeader &&
      (typeof replyHeader.reply_to_msg_id === 'number' ||
        typeof replyHeader.reply_to_msg_id === 'string')
        ? (replyHeader.reply_to_msg_id as number | string)
        : undefined;

    const sender =
      cleanInvisible(raw.user_display_name) ||
      cleanInvisible(raw.post_author) ||
      (isPlainObject(raw.from_id) && raw.from_id.user_id
        ? `Usuario ${String(raw.from_id.user_id)}`
        : 'Sistema');

    const explicitFlag = detectExplicitAdminFlag(raw);
    let isPinned = raw.pinned === true || raw.is_pinned === true || raw.isPinned === true;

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
      if (actionKind === 'MessageActionPinMessage' && replyToId !== undefined) {
        pinnedMessageIds.add(String(replyToId));
        if (fromId) serviceAdminKeys.set(`id:${fromId}`, 'pinned_actor');
        if (sender && sender !== 'Sistema') {
          serviceAdminKeys.set(`name:${normalizeMatchKey(sender)}`, 'pinned_actor');
        }
      } else if (isAdminServiceActionTelethon(actionKind)) {
        if (fromId && !serviceAdminKeys.has(`id:${fromId}`)) {
          serviceAdminKeys.set(`id:${fromId}`, 'service_actor');
        }
        if (sender && sender !== 'Sistema' && !serviceAdminKeys.has(`name:${normalizeMatchKey(sender)}`)) {
          serviceAdminKeys.set(`name:${normalizeMatchKey(sender)}`, 'service_actor');
        }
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

    let isAdmin = explicitFlag.isAdmin;
    let adminReason = explicitFlag.reason;
    if (!isAdmin && metadataAdmins) {
      if (fromId && metadataAdmins.adminIds.has(fromId)) {
        isAdmin = true;
        adminReason = 'metadata';
      } else if (sender && metadataAdmins.adminNames.has(normalizeMatchKey(sender))) {
        isAdmin = true;
        adminReason = 'metadata';
      }
    }

    normalized.push({
      id,
      date,
      from: sender,
      ...(fromId ? { fromId } : {}),
      text,
      ...(file ? { file } : {}),
      ...(topic ? { topic } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
      isVoice,
      isService,
      ...(isPinned ? { isPinned: true } : {}),
      ...(isAdmin ? { isAdmin: true, adminReason } : {}),
    });
  }

  // Second pass: propagate pinned state and auto-detected admin status across all messages by actor
  for (const msg of normalized) {
    if (pinnedMessageIds.has(String(msg.id))) {
      msg.isPinned = true;
    }
    if (!msg.isAdmin) {
      const idReason = msg.fromId ? serviceAdminKeys.get(`id:${msg.fromId}`) : undefined;
      const nameReason =
        msg.from && msg.from !== 'Sistema'
          ? serviceAdminKeys.get(`name:${normalizeMatchKey(msg.from)}`)
          : undefined;
      const reason = idReason || nameReason;
      if (reason) {
        msg.isAdmin = true;
        msg.adminReason = reason;
      }
    }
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
  fallbackTitle: string,
  metadataAdmins?: { adminIds: Set<string>; adminNames: Set<string> }
): CanonicalTelegramExport {
  const normalized: CanonicalTelegramMessage[] = [];
  const pinnedMessageIds = new Set<string>();
  const serviceAdminKeys = new Map<string, AdminDetectionReason>();

  for (const raw of rawMessages) {
    if (!isPlainObject(raw)) continue;

    const isService = raw.type === 'service' || Boolean(raw.action);
    const id = (raw.id as number | string) ?? '';
    const date = normalizeDateString(raw.date);
    const from = cleanInvisible(raw.from) || cleanInvisible(raw.actor) || 'Sistema';
    const fromId = extractRawFromId(raw);
    let text = extractDesktopText(raw.text);

    const explicitFlag = detectExplicitAdminFlag(raw);
    let isPinned = raw.pinned === true || raw.is_pinned === true || raw.isPinned === true;

    if (isService && typeof raw.action === 'string') {
      const action = raw.action.trim();
      if (action === 'pin_message' && raw.message_id !== undefined) {
        pinnedMessageIds.add(String(raw.message_id));
        if (fromId) serviceAdminKeys.set(`id:${fromId}`, 'pinned_actor');
        if (from && from !== 'Sistema') {
          serviceAdminKeys.set(`name:${normalizeMatchKey(from)}`, 'pinned_actor');
        }
      } else if (isAdminServiceActionDesktop(action)) {
        if (fromId && !serviceAdminKeys.has(`id:${fromId}`)) {
          serviceAdminKeys.set(`id:${fromId}`, 'service_actor');
        }
        if (from && from !== 'Sistema' && !serviceAdminKeys.has(`name:${normalizeMatchKey(from)}`)) {
          serviceAdminKeys.set(`name:${normalizeMatchKey(from)}`, 'service_actor');
        }
      }
    }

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

    let isAdmin = explicitFlag.isAdmin;
    let adminReason = explicitFlag.reason;
    if (!isAdmin && metadataAdmins) {
      if (fromId && metadataAdmins.adminIds.has(fromId)) {
        isAdmin = true;
        adminReason = 'metadata';
      } else if (from && metadataAdmins.adminNames.has(normalizeMatchKey(from))) {
        isAdmin = true;
        adminReason = 'metadata';
      }
    }

    normalized.push({
      id,
      date,
      from,
      ...(fromId ? { fromId } : {}),
      text,
      ...(file ? { file } : {}),
      ...(replyToId !== undefined ? { replyToId } : {}),
      isVoice,
      isService,
      ...(isPinned ? { isPinned: true } : {}),
      ...(isAdmin ? { isAdmin: true, adminReason } : {}),
    });
  }

  for (const msg of normalized) {
    if (pinnedMessageIds.has(String(msg.id))) {
      msg.isPinned = true;
    }
    if (!msg.isAdmin) {
      const idReason = msg.fromId ? serviceAdminKeys.get(`id:${msg.fromId}`) : undefined;
      const nameReason =
        msg.from && msg.from !== 'Sistema'
          ? serviceAdminKeys.get(`name:${normalizeMatchKey(msg.from)}`)
          : undefined;
      const reason = idReason || nameReason;
      if (reason) {
        msg.isAdmin = true;
        msg.adminReason = reason;
      }
    }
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

  // Collect sender stats & auto-detected admins
  const senderMap = new Map<string, SenderSummary>();
  const detectedAdminSet = new Set<string>();

  for (const m of sorted) {
    if (!m.from || m.from === 'Sistema') continue;
    const key = normalizeMatchKey(m.from);
    if (!key) continue;
    const existing = senderMap.get(key);
    if (existing) {
      existing.messageCount += 1;
      if (!existing.fromId && m.fromId) existing.fromId = m.fromId;
      if (m.isAdmin && !existing.isAutoAdmin) {
        existing.isAutoAdmin = true;
        existing.adminReason = m.adminReason;
      }
    } else {
      senderMap.set(key, {
        name: m.from,
        ...(m.fromId ? { fromId: m.fromId } : {}),
        messageCount: 1,
        isAutoAdmin: Boolean(m.isAdmin),
        ...(m.adminReason ? { adminReason: m.adminReason } : {}),
      });
    }
    if (m.isAdmin) {
      detectedAdminSet.add(m.from);
    }
  }

  const availableSenders = Array.from(senderMap.values()).sort((a, b) => {
    if (a.isAutoAdmin !== b.isAutoAdmin) return a.isAutoAdmin ? -1 : 1;
    return b.messageCount - a.messageCount;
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
    detectedAdmins: Array.from(detectedAdminSet),
    availableSenders,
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
          ...(cleanInvisible(m.fromId) ? { fromId: cleanInvisible(m.fromId) } : {}),
          text: cleanInvisible(m.text),
          ...(cleanInvisible(m.file) ? { file: cleanInvisible(m.file) } : {}),
          ...(cleanInvisible(m.topic) ? { topic: cleanInvisible(m.topic) } : {}),
          ...(m.replyToId !== undefined ? { replyToId: m.replyToId as number | string } : {}),
          isVoice: Boolean(m.isVoice),
          isService: Boolean(m.isService),
          ...(m.isPinned ? { isPinned: true } : {}),
          ...(m.isAdmin ? { isAdmin: true } : {}),
          ...(typeof m.adminReason === 'string' && m.adminReason
            ? { adminReason: m.adminReason as AdminDetectionReason }
            : {}),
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

      const metadataAdmins = extractAdminsFromMetadata(parsed);
      const explicitName = cleanInvisible(parsed.name);
      const chat = hasTelethonShape
        ? normalizeTelethonMessages(parsed.messages, explicitName || fallbackTitle, metadataAdmins)
        : normalizeDesktopMessages(
            parsed.messages,
            explicitName,
            fallbackTitle,
            metadataAdmins
          );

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

// ============================================================
// Lossless Signal-Preserving Selector & Reply-Chain Resolver
// ============================================================

// Spanish + English full & abbreviated month names (accent-folded)
const MONTH_NAME_RE =
  /\b(enero|ene|january|jan|febrero|feb|february|marzo|mar|march|abril|abr|april|apr|mayo|may|junio|jun|june|julio|jul|july|agosto|ago|august|aug|septiembre|setiembre|sept|sep|set|september|octubre|oct|october|noviembre|nov|november|diciembre|dic|december|dec)\b/i;

// Numeric dates: 2026-12-18, 18/12/2026, 18/12, 18-12, 15.12.26
const NUMERIC_DATE_RE =
  /\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?)\b/;

// Day-of-month + connector or relative time expressions
const DEADLINE_TIME_RE =
  /\b(hoy|manana|pasado manana|esta semana|proxima semana|proximo|proxima|lunes|martes|miercoles|jueves|viernes|sabado|domingo|prorroga|extension|plazo|fecha limite|cierre|vence|vencimiento|posterg|pospus|adelant|reprogram)\b/i;

// Academic / syllabus / policy / deliverable keywords
const ACADEMIC_KEYWORD_RE =
  /\b(entrega|entregable|tarea|actividad|evaluacion|eval|parcial|examen|quiz|prueba|proyecto|informe|ensayo|exposicion|defensa|presentacion|rubrica|guia|plan|cronograma|ponderacion|porcentaje|nota|calificacion|puntos|pts|moodle|campus|correo|email|telegram|classroom|grupo|equipo|pareja|individual|modalidad|virtual|presencial|horario|clase|profesor|profesora|docente|pdf|documento|archivo|enlace|link|url|video|audio|ia|inteligencia artificial|chatgpt|gemini|plagio|repositorio|github|gitlab|codigo|base de datos|pst|sociocritica)\b/i;

const PERCENT_OR_POINTS_RE = /\b\d+(?:[.,]\d+)?\s*(?:%|pts?|puntos?)\b/i;
const URL_RE = /https?:\/\/\S+/i;

function foldText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function hasDateOrMonthSignal(text: string): boolean {
  if (!text) return false;
  const folded = foldText(text);
  return (
    MONTH_NAME_RE.test(folded) ||
    NUMERIC_DATE_RE.test(folded) ||
    DEADLINE_TIME_RE.test(folded)
  );
}

function hasAcademicSignal(text: string): boolean {
  if (!text) return false;
  const folded = foldText(text);
  return (
    ACADEMIC_KEYWORD_RE.test(folded) ||
    PERCENT_OR_POINTS_RE.test(folded) ||
    URL_RE.test(folded)
  );
}

function formatSingleCanonicalLine(
  m: CanonicalTelegramMessage,
  isManualAdmin: boolean
): string {
  const dateStr = m.date.replace('T', ' ').slice(0, 16);
  const adminTag = m.isAdmin || isManualAdmin ? ' [ADMIN]' : '';
  const pinnedTag = m.isPinned ? ' [FIJADO]' : '';
  const topicTag = m.topic ? ` [Tema: ${m.topic}]` : '';
  const replyTag = m.replyToId !== undefined ? ` (resp. #${String(m.replyToId)})` : '';
  const fileTag = m.file ? ` [Archivo: ${m.file}]` : '';
  const body = `${m.text}${fileTag}`.trim();
  if (!body) return '';
  return `#${String(m.id)} [${dateStr}]${adminTag}${pinnedTag}${topicTag} ${m.from}${replyTag}: ${body}`;
}

export interface SignalSelectionResult {
  formattedText: string;
  totalMessages: number;
  selectedMessages: number;
  adminMessagesCount: number;
  dateMessagesCount: number;
  anchoredMessagesCount: number;
  decisionPromotedCount: number;
  decisionOmittedCount: number;
  replyChainAddedCount: number;
  effectiveAdminNames: string[];
  wasTrimmedForBudget: boolean;
}

export function getDecisionCandidateIndices(
  messages: CanonicalTelegramMessage[],
  manualAdminNames?: string[]
): number[] {
  const manualKeys = new Set(
    (manualAdminNames || [])
      .map((name) => normalizeMatchKey(cleanInvisible(name)))
      .filter(Boolean)
  );

  const candidates: number[] = [];
  messages.forEach((m, idx) => {
    const isManual =
      manualKeys.size > 0 &&
      (manualKeys.has(normalizeMatchKey(m.from)) ||
        (m.fromId ? manualKeys.has(normalizeMatchKey(m.fromId)) : false));
    const isAnchored =
      Boolean(m.isAdmin) ||
      isManual ||
      Boolean(m.isPinned) ||
      hasDateOrMonthSignal(m.text) ||
      Boolean(m.file) ||
      Boolean(m.isVoice) ||
      Boolean(m.isService) ||
      m.text.includes('[Encuesta:') ||
      m.text.includes('[Enlace:');

    if (!isAnchored) {
      candidates.push(idx);
    }
  });
  return candidates;
}

export function selectSignalMessagesAndFormat(
  messages: CanonicalTelegramMessage[],
  options?: {
    manualAdminNames?: string[];
    maxChars?: number;
    recentTailCount?: number;
    decisionScores?: Record<string, number>;
    decisionThreshold?: number;
    useDecisionUnion?: boolean;
  }
): SignalSelectionResult {
  const maxChars = options?.maxChars ?? 65_000;
  const recentTailCount = options?.recentTailCount ?? 120;
  const decisionScores = options?.decisionScores;
  const decisionThreshold =
    typeof options?.decisionThreshold === 'number' ? options.decisionThreshold : 0.35;
  const useDecisionUnion = Boolean(
    options?.useDecisionUnion && decisionScores && Object.keys(decisionScores).length > 0
  );

  const manualKeys = new Set(
    (options?.manualAdminNames || [])
      .map((name) => normalizeMatchKey(cleanInvisible(name)))
      .filter(Boolean)
  );

  const byId = new Map<string, number>();
  messages.forEach((m, idx) => {
    if (m.id !== undefined && m.id !== null && String(m.id) !== '') {
      byId.set(String(m.id), idx);
    }
  });

  // Priority levels (lower number = higher priority when enforcing maxChars):
  // 1 = pinned, admin (auto or manual), or reply ancestor required by a priority-1 message
  // 2 = explicit dates/months/deadline terms, polls, attachments, voice notes, service events, links
  // 3 = Decision-promoted messages (>= threshold) OR (fallback) academic keywords / percentages / URLs
  // 4 = (fallback only) recent tail window verbatim
  const priorityByIdx = new Map<number, number>();
  const manualAdminHit = new Set<number>();
  const adminIndices = new Set<number>();
  const dateIndices = new Set<number>();
  const anchoredIndices = new Set<number>();
  const decisionPromotedIndices = new Set<number>();
  const effectiveAdminNames = new Set<string>();

  const markPriority = (idx: number, prio: number) => {
    const existing = priorityByIdx.get(idx);
    if (existing === undefined || prio < existing) {
      priorityByIdx.set(idx, prio);
    }
  };

  const tailStart = Math.max(0, messages.length - recentTailCount);

  messages.forEach((m, idx) => {
    const isManual =
      manualKeys.size > 0 &&
      (manualKeys.has(normalizeMatchKey(m.from)) ||
        (m.fromId ? manualKeys.has(normalizeMatchKey(m.fromId)) : false));
    if (isManual) {
      manualAdminHit.add(idx);
    }

    const isAdmin = Boolean(m.isAdmin) || isManual;
    if (isAdmin) {
      adminIndices.add(idx);
      anchoredIndices.add(idx);
      if (m.from && m.from !== 'Sistema') effectiveAdminNames.add(m.from);
      markPriority(idx, 1);
    }

    if (m.isPinned) {
      anchoredIndices.add(idx);
      markPriority(idx, 1);
    }

    const hasDate = hasDateOrMonthSignal(m.text);
    if (hasDate) {
      dateIndices.add(idx);
      anchoredIndices.add(idx);
      markPriority(idx, 2);
    }

    const isStructuralAnchor =
      Boolean(m.file) ||
      Boolean(m.isVoice) ||
      Boolean(m.isService) ||
      m.text.includes('[Encuesta:') ||
      m.text.includes('[Enlace:');

    if (isStructuralAnchor) {
      anchoredIndices.add(idx);
      markPriority(idx, useDecisionUnion ? 2 : 3);
    }

    if (useDecisionUnion) {
      const msgKey = String(m.id ?? idx);
      const score = decisionScores?.[msgKey];
      if (!anchoredIndices.has(idx) && typeof score === 'number' && score >= decisionThreshold) {
        decisionPromotedIndices.add(idx);
        markPriority(idx, 3);
      }
    } else {
      if (hasAcademicSignal(m.text)) {
        markPriority(idx, 3);
      }
      if (idx >= tailStart) {
        markPriority(idx, 4);
      }
    }
  });

  // Recursively traverse reply chains all the way to root for EVERY kept message
  const seedIndices = Array.from(priorityByIdx.keys());
  let replyChainAddedCount = 0;

  for (const seedIdx of seedIndices) {
    const seedPrio = priorityByIdx.get(seedIdx) ?? 4;
    const visited = new Set<string>();
    let current = messages[seedIdx];
    if (current.id !== undefined && current.id !== null) {
      visited.add(String(current.id));
    }

    while (current.replyToId !== undefined && current.replyToId !== null) {
      const parentKey = String(current.replyToId);
      if (visited.has(parentKey)) break; // Cycle safety guard
      visited.add(parentKey);

      const parentIdx = byId.get(parentKey);
      if (parentIdx === undefined) break;

      if (!priorityByIdx.has(parentIdx)) {
        replyChainAddedCount += 1;
      }
      // Inherit priority so ancestors of critical/date/admin/promoted messages are kept together
      markPriority(parentIdx, seedPrio);
      current = messages[parentIdx];
    }
  }

  // Build formatted lines with priority metadata
  const entries = Array.from(priorityByIdx.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, prio]) => {
      const line = formatSingleCanonicalLine(messages[idx], manualAdminHit.has(idx));
      return { idx, prio, line, len: line.length + 1 };
    })
    .filter((e) => Boolean(e.line));

  let totalLen = entries.reduce((sum, e) => sum + e.len, 0);
  let selectedEntries = entries;
  let wasTrimmedForBudget = false;

  if (totalLen > maxChars) {
    wasTrimmedForBudget = true;
    // Drop lowest-priority OLDEST entries first (4 -> 3 -> 2 -> 1), keeping newest updates intact
    const dropSet = new Set<number>();
    const byDropOrder = [...entries].sort((a, b) => {
      if (a.prio !== b.prio) return b.prio - a.prio; // drop prio 4 first, then 3, 2, 1
      return a.idx - b.idx; // within same priority, drop oldest first
    });

    for (const candidate of byDropOrder) {
      if (totalLen <= maxChars) break;
      dropSet.add(candidate.idx);
      totalLen -= candidate.len;
    }

    selectedEntries = entries.filter((e) => !dropSet.has(e.idx));
  }

  const decisionOmittedCount = useDecisionUnion
    ? Math.max(0, messages.length - selectedEntries.length)
    : 0;

  return {
    formattedText: selectedEntries.map((e) => e.line).join('\n'),
    totalMessages: messages.length,
    selectedMessages: selectedEntries.length,
    adminMessagesCount: adminIndices.size,
    dateMessagesCount: dateIndices.size,
    anchoredMessagesCount: anchoredIndices.size,
    decisionPromotedCount: decisionPromotedIndices.size,
    decisionOmittedCount,
    replyChainAddedCount,
    effectiveAdminNames: Array.from(effectiveAdminNames),
    wasTrimmedForBudget,
  };
}

export function formatCanonicalMessages(
  messages: CanonicalTelegramMessage[],
  options?: { maxMessages?: number; manualAdminNames?: string[] }
): string {
  const slice =
    options?.maxMessages && options.maxMessages > 0
      ? messages.slice(-options.maxMessages)
      : messages;

  const manualKeys = new Set(
    (options?.manualAdminNames || [])
      .map((n) => normalizeMatchKey(cleanInvisible(n)))
      .filter(Boolean)
  );

  return slice
    .map((m) => {
      const isManual =
        manualKeys.size > 0 &&
        (manualKeys.has(normalizeMatchKey(m.from)) ||
          (m.fromId ? manualKeys.has(normalizeMatchKey(m.fromId)) : false));
      return formatSingleCanonicalLine(m, isManual);
    })
    .filter(Boolean)
    .join('\n');
}
