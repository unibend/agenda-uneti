import type {
  MoodleCourse,
  MoodleGradeItem,
  MoodleSnapshotPayload,
  MoodleSubmissionStatus,
  MoodleUpcomingEvent,
} from '../../types/academic.ts';
import {
  getDecryptedUserSecrets,
  getMoodleSnapshotDoc,
  getMoodleStatusPayload,
  saveMoodleSnapshotAndChanges,
} from '../db/repository.ts';
import {
  LiveMoodleClient,
  MockMoodleClient,
  type MoodleTransport,
} from './moodleClient.ts';
import { diffSnapshots } from './moodleDiffEngine.ts';
import {
  LOCKED_UNETI_CAMPUS_URL,
  MoodleAuthError,
  MoodleError,
  MoodleNetworkError,
  SyncCancelledError,
  classifyEventBucket,
  formatLocalDateTime,
  formatUnixTimestamp,
  type MoodleSyncResult,
} from './moodleTypes.ts';

const CHANNEL_KEYWORDS = [
  'telegram',
  'whatsapp',
  'discord',
  'grupo',
  'canal',
  'enlace',
  'comuníc',
  'comunic',
  'síncron',
  'sincron',
  'chat',
  'meet',
  'zoom',
];

const ANCHOR_RE = /<a[^>]+href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis;
const BARE_URL_RE = /https?:\/\/[^\s<>"')]+|tg:\/\/[^\s<>"')]+/gi;

function decodeHtmlEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtml(raw: string): string {
  if (!raw) return '';
  const unescaped = decodeHtmlEntities(raw);
  return unescaped
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function unescapeText(raw: unknown, fallback = ''): string {
  const text = decodeHtmlEntities(String(raw ?? '')).trim();
  return text || fallback;
}

function extractCmidFromUrl(url: string): number {
  if (!url || !url.includes('/mod/')) return 0;
  try {
    const parsed = new URL(url);
    const idParam = parsed.searchParams.get('id') || '';
    return /^\d+$/.test(idParam) ? Number(idParam) : 0;
  } catch {
    return 0;
  }
}

function inferPlatform(url: string, title = ''): string {
  const low = `${url} ${title}`.toLowerCase();
  if (low.includes('t.me') || low.includes('telegram')) return 'Telegram';
  if (low.includes('whatsapp.com') || low.includes('wa.me') || low.includes('whatsapp')) {
    return 'WhatsApp';
  }
  if (low.includes('discord.gg') || low.includes('discord.com') || low.includes('discord')) {
    return 'Discord';
  }
  if (low.includes('meet.google.com') || low.includes('google meet')) return 'Google Meet';
  if (low.includes('zoom.us') || low.includes('zoom')) return 'Zoom';
  if (low.includes('teams.microsoft')) return 'Teams';
  return 'Enlace de grupo';
}

function decodeBlockConfigValue(rawVal: unknown): string {
  if (rawVal === null || rawVal === undefined) return '';
  if (typeof rawVal === 'string') {
    const stripped = rawVal.trim();
    if (stripped.startsWith('"') && stripped.endsWith('"')) {
      try {
        const decoded = JSON.parse(stripped);
        if (typeof decoded === 'string') return decoded;
      } catch {
        // Return original string
      }
    }
    return rawVal;
  }
  return String(rawVal);
}

function extractBlockTitleAndHtml(block: Record<string, unknown>): {
  title: string;
  rawHtml: string;
} {
  const contents = block.contents;
  if (contents && typeof contents === 'object' && !Array.isArray(contents)) {
    const c = contents as Record<string, unknown>;
    const title = stripHtml(String(c.title || ''));
    const rawHtml = String(c.content || '');
    if (rawHtml || title) {
      return { title, rawHtml };
    }
  }

  const configs = block.configs;
  if (Array.isArray(configs)) {
    const cfgMap: Record<string, string> = {};
    for (const entry of configs) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const key = String(e.name || '')
        .trim()
        .toLowerCase();
      if (key) {
        cfgMap[key] = decodeBlockConfigValue(e.value);
      }
    }
    const title = stripHtml(cfgMap.title || '');
    const rawHtml = cfgMap.text || cfgMap.content || '';
    return { title, rawHtml };
  }

  return { title: '', rawHtml: '' };
}

export function extractCourseChannelInfo(blocksPayload: Record<string, unknown>): {
  url: string;
  title: string;
  platform: string;
} {
  const candidates: Array<{ score: number; url: string; title: string; platform: string }> = [];
  const blocks = Array.isArray(blocksPayload.blocks) ? blocksPayload.blocks : [];

  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue;
    const block = rawBlock as Record<string, unknown>;
    if (block.visible === false) continue;
    const bname = String(block.name || '').toLowerCase();
    if (bname && bname !== 'html') continue;

    const { title, rawHtml } = extractBlockTitleAndHtml(block);
    if (!rawHtml) continue;

    const plainBody = stripHtml(rawHtml);
    const searchable = `${title} ${plainBody}`.toLowerCase();
    const keywordHits = CHANNEL_KEYWORDS.reduce(
      (count, kw) => (searchable.includes(kw) ? count + 1 : count),
      0
    );

    let foundAnchor = false;
    ANCHOR_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ANCHOR_RE.exec(rawHtml)) !== null) {
      const href = decodeHtmlEntities(match[1] || '').trim();
      const innerHtml = match[2] || '';
      if (!href || href.startsWith('#') || href.toLowerCase().startsWith('javascript:')) {
        continue;
      }
      if (!/^(https?:\/\/|tg:\/\/)/i.test(href)) continue;
      if (href.toLowerCase().includes('/pluginfile.php/')) continue;

      foundAnchor = true;
      const anchorText = stripHtml(innerHtml);
      const platform = inferPlatform(href, `${title} ${anchorText}`);
      const score = keywordHits * 10 + (platform !== 'Enlace de grupo' ? 20 : 0);
      if (score <= 0) continue;
      candidates.push({
        score,
        url: href,
        title: title || anchorText || platform,
        platform,
      });
    }

    if (!foundAnchor && keywordHits > 0) {
      BARE_URL_RE.lastIndex = 0;
      let bareMatch: RegExpExecArray | null;
      while ((bareMatch = BARE_URL_RE.exec(plainBody)) !== null) {
        const href = decodeHtmlEntities(bareMatch[0] || '')
          .trim()
          .replace(/[.,;]+$/, '');
        if (!href || href.toLowerCase().includes('/pluginfile.php/')) continue;
        const platform = inferPlatform(href, title);
        const score = keywordHits * 10 + (platform !== 'Enlace de grupo' ? 20 : 0);
        if (score > 0) {
          candidates.push({
            score,
            url: href,
            title: title || platform,
            platform,
          });
        }
      }
    }
  }

  if (candidates.length === 0) {
    return { url: '', title: '', platform: '' };
  }
  candidates.sort((a, b) => b.score - a.score);
  return {
    url: candidates[0].url,
    title: candidates[0].title,
    platform: candidates[0].platform,
  };
}

function extractModuleDueFromContents(mod: Record<string, unknown>): number | null {
  const dates = mod.dates;
  if (Array.isArray(dates)) {
    const preferred: number[] = [];
    const fallback: number[] = [];
    for (const entry of dates) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const ts = Number(e.timestamp || 0);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const label = String(e.label || '').toLowerCase();
      if (
        ['due', 'cierre', 'venc', 'close', 'entrega', 'límite', 'limite', 'expect', 'finaliz'].some(
          (k) => label.includes(k)
        )
      ) {
        preferred.push(Math.floor(ts));
      } else if (!['open', 'abre', 'apert'].some((k) => label.includes(k))) {
        fallback.push(Math.floor(ts));
      }
    }
    if (preferred.length > 0) return preferred[preferred.length - 1];
    if (fallback.length > 0) return fallback[fallback.length - 1];
  }

  const availUntil = Math.floor(Number(mod.availableuntil || 0));
  return availUntil > 0 ? availUntil : null;
}

export function extractGradeItems(
  courseName: string,
  courseId: number,
  payload: Record<string, unknown>
): MoodleGradeItem[] {
  const items: MoodleGradeItem[] = [];
  const userGrades = Array.isArray(payload.usergrades) ? payload.usergrades : [];
  for (const ug of userGrades) {
    if (!ug || typeof ug !== 'object') continue;
    const gradeItems = Array.isArray((ug as Record<string, unknown>).gradeitems)
      ? ((ug as Record<string, unknown>).gradeitems as Array<Record<string, unknown>>)
      : [];
    for (const raw of gradeItems) {
      const name = unescapeText(raw.itemname);
      if (!name || ['none', 'null'].includes(name.toLowerCase())) continue;
      const gradedTs = raw.gradedategraded;
      const rawGrade = raw.graderaw;
      const rawMax = raw.grademax;
      items.push({
        courseName,
        assignmentName: name,
        grade: typeof rawGrade === 'number' ? rawGrade : null,
        maxGrade: typeof rawMax === 'number' ? rawMax : null,
        percentage: String(raw.percentageformatted || ''),
        gradeDate: gradedTs ? formatUnixTimestamp(gradedTs as number, '') : '',
        courseId,
        itemId: typeof raw.id === 'number' ? raw.id : null,
      });
    }
  }
  return items;
}

function extractSubmissionStatus(payload: Record<string, unknown>): MoodleSubmissionStatus {
  const lastAttempt = payload.lastattempt;
  if (lastAttempt && typeof lastAttempt === 'object') {
    const submission = (lastAttempt as Record<string, unknown>).submission;
    if (submission && typeof submission === 'object') {
      const rawStatus = String((submission as Record<string, unknown>).status || '').toLowerCase();
      if (rawStatus === 'submitted') return 'submitted';
      if (rawStatus === 'draft') return 'draft';
    }
  }
  return 'pending';
}

interface CmidMeta {
  courseId?: number;
  courseName?: string;
  title?: string;
  url?: string;
  description?: string;
  allowFromAt?: number | null;
  lastModified?: number;
}

export function normalizeEvents(params: {
  courseLookup: Map<number, string>;
  assignPayload: Record<string, unknown>;
  quizPayload: Record<string, unknown>;
  calendarPayload: Record<string, unknown>;
  submissionMap?: Map<number, MoodleSubmissionStatus>;
  nowTs?: number;
  glossaryPayload?: Record<string, unknown>;
  forumPayload?: Array<Record<string, unknown>>;
  workshopPayload?: Record<string, unknown>;
  lessonPayload?: Record<string, unknown>;
  courseContentsMap?: Map<number, Array<Record<string, unknown>>>;
  completionMap?: Map<number, MoodleSubmissionStatus>;
  upcomingCalendarPayload?: Record<string, unknown>;
}): MoodleUpcomingEvent[] {
  const refNow = Math.floor(params.nowTs ?? Date.now() / 1000);
  const subMap = params.submissionMap || new Map<number, MoodleSubmissionStatus>();
  const compMap = params.completionMap || new Map<number, MoodleSubmissionStatus>();

  const eventsByUid = new Map<string, MoodleUpcomingEvent>();
  const cmidToUid = new Map<number, string>();
  const modCmidToUid = new Map<string, string>();
  const cmidMeta = new Map<number, CmidMeta>();

  const registerCmid = (modname: string, cmid: number, uid: string, meta?: CmidMeta) => {
    if (cmid <= 0 || !uid) return;
    if (!cmidToUid.has(cmid)) cmidToUid.set(cmid, uid);
    if (modname) {
      const modKey = `${modname}:${cmid}`;
      if (!modCmidToUid.has(modKey)) modCmidToUid.set(modKey, uid);
    }
    if (meta) {
      const existing = cmidMeta.get(cmid);
      if (!existing) {
        cmidMeta.set(cmid, { ...meta });
      } else {
        if (meta.courseId && !existing.courseId) existing.courseId = meta.courseId;
        if (meta.courseName && !existing.courseName) existing.courseName = meta.courseName;
        if (meta.title && !existing.title) existing.title = meta.title;
        if (meta.url && !existing.url) existing.url = meta.url;
        if (meta.description && !existing.description) existing.description = meta.description;
        if (meta.allowFromAt && !existing.allowFromAt) existing.allowFromAt = meta.allowFromAt;
        if (meta.lastModified && !existing.lastModified) existing.lastModified = meta.lastModified;
      }
    }
  };

  // 1. Assignments
  const assignCourses = Array.isArray(params.assignPayload.courses)
    ? (params.assignPayload.courses as Array<Record<string, unknown>>)
    : [];
  for (const courseEntry of assignCourses) {
    const cid = Math.floor(Number(courseEntry.id || 0));
    const cname = unescapeText(
      courseEntry.fullname || params.courseLookup.get(cid),
      `Curso ${cid}`
    );
    const assigns = Array.isArray(courseEntry.assignments)
      ? (courseEntry.assignments as Array<Record<string, unknown>>)
      : [];
    for (const a of assigns) {
      const aid = Math.floor(Number(a.id || 0));
      const cmid = Math.floor(Number(a.cmid || 0));
      const uid = `assign:${aid}`;
      const title = unescapeText(a.name, 'Tarea sin título');
      const dueAt = Math.floor(Number(a.duedate || 0)) || null;
      const cutoffAt = Math.floor(Number(a.cutoffdate || 0)) || null;
      const allowFromAt = Math.floor(Number(a.allowsubmissionsfromdate || 0)) || null;
      const subStatus: MoodleSubmissionStatus = subMap.get(aid) || compMap.get(cmid) || 'pending';
      const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/assign/view.php?id=${cmid}` : '';
      const desc = stripHtml(String(a.intro || ''));
      const lastModified = Math.floor(Number(a.timemodified || 0));

      registerCmid('assign', cmid, uid, {
        courseId: cid,
        courseName: cname,
        title,
        url,
        description: desc,
        allowFromAt,
        lastModified,
      });

      eventsByUid.set(uid, {
        eventUid: uid,
        courseId: cid,
        courseName: cname,
        title,
        eventType: 'assign',
        dueAt,
        cutoffAt,
        allowFromAt,
        status: classifyEventBucket(dueAt, subStatus, refNow),
        submissionStatus: subStatus,
        url,
        description: desc,
        lastModified,
      });
    }
  }

  // 2. Quizzes
  const quizzes = Array.isArray(params.quizPayload.quizzes)
    ? (params.quizPayload.quizzes as Array<Record<string, unknown>>)
    : [];
  for (const q of quizzes) {
    const qid = Math.floor(Number(q.id || 0));
    const cid = Math.floor(Number(q.course || 0));
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    const uid = `quiz:${qid}`;
    const title = unescapeText(q.name, 'Cuestionario');
    const dueAt = Math.floor(Number(q.timeclose || 0)) || null;
    const openAt = Math.floor(Number(q.timeopen || 0)) || null;
    const cmid = Math.floor(Number(q.coursemodule || 0));
    const subStatus: MoodleSubmissionStatus = compMap.get(cmid) || 'pending';
    const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/quiz/view.php?id=${cmid}` : '';
    const desc = stripHtml(String(q.intro || ''));
    const lastModified = Math.floor(Number(q.timemodified || 0));

    registerCmid('quiz', cmid, uid, {
      courseId: cid,
      courseName: cname,
      title,
      url,
      description: desc,
      allowFromAt: openAt,
      lastModified,
    });

    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: 'quiz',
      dueAt,
      cutoffAt: null,
      allowFromAt: openAt,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url,
      description: desc,
      lastModified,
    });
  }

  // 3. Glossaries
  const glossaries = Array.isArray(params.glossaryPayload?.glossaries)
    ? (params.glossaryPayload?.glossaries as Array<Record<string, unknown>>)
    : [];
  for (const g of glossaries) {
    const gid = Math.floor(Number(g.id || 0));
    const cid = Math.floor(Number(g.course || 0));
    const cmid = Math.floor(Number(g.coursemodule || 0));
    const uid = `glossary:${gid}`;
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    const title = unescapeText(g.name, 'Glosario');
    const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/glossary/view.php?id=${cmid}` : '';
    const desc = stripHtml(String(g.intro || ''));
    const allowFromAt = Math.floor(Number(g.assesstimestart || 0)) || null;
    const lastModified = Math.floor(Number(g.timemodified || 0));

    registerCmid('glossary', cmid, uid, {
      courseId: cid,
      courseName: cname,
      title,
      url,
      description: desc,
      allowFromAt,
      lastModified,
    });

    const dueAt = Math.floor(Number(g.assesstimefinish || 0)) || null;
    if (!dueAt) continue;
    const subStatus: MoodleSubmissionStatus = compMap.get(cmid) || 'pending';
    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: 'glossary',
      dueAt,
      cutoffAt: null,
      allowFromAt,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url,
      description: desc,
      lastModified,
    });
  }

  // 4. Forums
  for (const f of params.forumPayload || []) {
    const fid = Math.floor(Number(f.id || 0));
    const cid = Math.floor(Number(f.course || 0));
    const cmid = Math.floor(Number(f.cmid || 0));
    const uid = `forum:${fid}`;
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    const title = unescapeText(f.name, 'Foro');
    const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/forum/view.php?id=${cmid}` : '';
    const desc = stripHtml(String(f.intro || ''));
    const lastModified = Math.floor(Number(f.timemodified || 0));

    registerCmid('forum', cmid, uid, {
      courseId: cid,
      courseName: cname,
      title,
      url,
      description: desc,
      lastModified,
    });

    const cutoffAt = Math.floor(Number(f.cutoffdate || 0)) || null;
    const dueAt =
      Math.floor(Number(f.duedate || 0)) ||
      cutoffAt ||
      Math.floor(Number(f.assesstimefinish || 0)) ||
      null;
    if (!dueAt) continue;

    const subStatus: MoodleSubmissionStatus = compMap.get(cmid) || 'pending';
    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: 'forum',
      dueAt,
      cutoffAt,
      allowFromAt: null,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url,
      description: desc,
      lastModified,
    });
  }

  // 5. Workshops
  const workshops = Array.isArray(params.workshopPayload?.workshops)
    ? (params.workshopPayload?.workshops as Array<Record<string, unknown>>)
    : [];
  for (const w of workshops) {
    const wid = Math.floor(Number(w.id || 0));
    const cid = Math.floor(Number(w.course || 0));
    const cmid = Math.floor(Number(w.coursemodule || 0));
    const uid = `workshop:${wid}`;
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    const title = unescapeText(w.name, 'Taller');
    const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/workshop/view.php?id=${cmid}` : '';
    const desc = stripHtml(String(w.intro || ''));
    const allowFromAt = Math.floor(Number(w.submissionstart || 0)) || null;
    const lastModified = Math.floor(Number(w.timemodified || 0));

    registerCmid('workshop', cmid, uid, {
      courseId: cid,
      courseName: cname,
      title,
      url,
      description: desc,
      allowFromAt,
      lastModified,
    });

    const cutoffAt = Math.floor(Number(w.assessmentend || 0)) || null;
    const dueAt = Math.floor(Number(w.submissionend || 0)) || cutoffAt || null;
    if (!dueAt) continue;

    const subStatus: MoodleSubmissionStatus = compMap.get(cmid) || 'pending';
    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: 'workshop',
      dueAt,
      cutoffAt,
      allowFromAt,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url,
      description: desc,
      lastModified,
    });
  }

  // 6. Lessons
  const lessons = Array.isArray(params.lessonPayload?.lessons)
    ? (params.lessonPayload?.lessons as Array<Record<string, unknown>>)
    : [];
  for (const l of lessons) {
    const lid = Math.floor(Number(l.id || 0));
    const cid = Math.floor(Number(l.course || 0));
    const cmid = Math.floor(Number(l.coursemodule || 0));
    const uid = `lesson:${lid}`;
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    const title = unescapeText(l.name, 'Lección');
    const url = cmid ? `${LOCKED_UNETI_CAMPUS_URL}/mod/lesson/view.php?id=${cmid}` : '';
    const desc = stripHtml(String(l.intro || ''));
    const allowFromAt = Math.floor(Number(l.available || 0)) || null;
    const lastModified = Math.floor(Number(l.timemodified || 0));

    registerCmid('lesson', cmid, uid, {
      courseId: cid,
      courseName: cname,
      title,
      url,
      description: desc,
      allowFromAt,
      lastModified,
    });

    const dueAt = Math.floor(Number(l.deadline || 0)) || null;
    if (!dueAt) continue;

    const subStatus: MoodleSubmissionStatus = compMap.get(cmid) || 'pending';
    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: 'lesson',
      dueAt,
      cutoffAt: null,
      allowFromAt,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url,
      description: desc,
      lastModified,
    });
  }

  // 7. Course Contents enrichment
  for (const [cid, sections] of params.courseContentsMap?.entries() || []) {
    const cname = unescapeText(params.courseLookup.get(cid), `Curso ${cid}`);
    for (const sec of sections) {
      const modules = Array.isArray(sec.modules)
        ? (sec.modules as Array<Record<string, unknown>>)
        : [];
      for (const mod of modules) {
        const modname = String(mod.modname || '').toLowerCase();
        const instanceId = Math.floor(Number(mod.instance || 0));
        const cmid = Math.floor(Number(mod.id || 0));
        if (!modname || instanceId <= 0) continue;

        const uid = `${modname}:${instanceId}`;
        const modTitle = unescapeText(mod.name, 'Actividad');
        const modUrl = String(mod.url || '');
        const modDesc = stripHtml(String(mod.description || ''));

        registerCmid(modname, cmid, uid, {
          courseId: cid,
          courseName: cname,
          title: modTitle,
          url: modUrl,
          description: modDesc,
        });

        const dueAt = extractModuleDueFromContents(mod);
        const compState = compMap.get(cmid);

        const existing = eventsByUid.get(uid);
        if (existing) {
          if (!existing.dueAt && dueAt) existing.dueAt = dueAt;
          if (!existing.url && modUrl) existing.url = modUrl;
          if (existing.submissionStatus === 'pending' && compState === 'submitted') {
            existing.submissionStatus = 'submitted';
          }
          existing.status = classifyEventBucket(
            existing.dueAt,
            existing.submissionStatus,
            refNow
          );
          continue;
        }

        if (dueAt === null) continue;
        const subStatus: MoodleSubmissionStatus = compState || 'pending';
        const evType = ['assign', 'quiz', 'glossary', 'forum', 'workshop', 'lesson'].includes(
          modname
        )
          ? (modname as MoodleUpcomingEvent['eventType'])
          : 'calendar';

        eventsByUid.set(uid, {
          eventUid: uid,
          courseId: cid,
          courseName: cname,
          title: modTitle,
          eventType: evType,
          dueAt,
          cutoffAt: null,
          allowFromAt: null,
          status: classifyEventBucket(dueAt, subStatus, refNow),
          submissionStatus: subStatus,
          url: modUrl,
          description: modDesc,
          lastModified: 0,
        });
      }
    }
  }

  // 8. Calendar action events + upcoming view
  const combinedCalendar: Array<Record<string, unknown>> = [
    ...(Array.isArray(params.calendarPayload.events)
      ? (params.calendarPayload.events as Array<Record<string, unknown>>)
      : []),
    ...(Array.isArray(params.upcomingCalendarPayload?.events)
      ? (params.upcomingCalendarPayload?.events as Array<Record<string, unknown>>)
      : []),
  ];

  for (const ev of combinedCalendar) {
    const comp = String(ev.component || 'calendar');
    let modname = String(ev.modulename || '').toLowerCase();
    if (!modname && comp.startsWith('mod_')) {
      modname = comp.slice(4).toLowerCase();
    }
    const rawInstance = Math.floor(Number(ev.instance || 0));
    const evUrl = String(ev.url || '');
    const urlCmid = extractCmidFromUrl(evUrl);

    const evCourseObj =
      ev.course && typeof ev.course === 'object' ? (ev.course as Record<string, unknown>) : {};
    const rawCid = Math.floor(Number(ev.courseid || 0));
    const objCid = Math.floor(Number(evCourseObj.id || 0));
    let cid = rawCid > 1 ? rawCid : objCid || rawCid;
    const evCname = unescapeText(evCourseObj.fullname || evCourseObj.fullnamedisplay);

    let resolvedCmid = 0;
    let candidateUid = '';
    if (modname && rawInstance && modCmidToUid.has(`${modname}:${rawInstance}`)) {
      resolvedCmid = rawInstance;
      candidateUid = modCmidToUid.get(`${modname}:${rawInstance}`)!;
    } else if (modname && urlCmid && modCmidToUid.has(`${modname}:${urlCmid}`)) {
      resolvedCmid = urlCmid;
      candidateUid = modCmidToUid.get(`${modname}:${urlCmid}`)!;
    } else if (rawInstance && cmidToUid.has(rawInstance)) {
      resolvedCmid = rawInstance;
      candidateUid = cmidToUid.get(rawInstance)!;
    } else if (urlCmid && cmidToUid.has(urlCmid)) {
      resolvedCmid = urlCmid;
      candidateUid = cmidToUid.get(urlCmid)!;
    } else if (modname && rawInstance) {
      resolvedCmid = urlCmid || rawInstance;
      candidateUid = `${modname}:${rawInstance}`;
    } else {
      resolvedCmid = urlCmid;
    }

    const evEventType = String(ev.eventtype || '').toLowerCase();
    const calTs = Math.floor(Number(ev.timestart || ev.timesort || 0)) || null;

    if (candidateUid && eventsByUid.has(candidateUid)) {
      const existing = eventsByUid.get(candidateUid)!;
      if (!existing.url && evUrl) existing.url = evUrl;
      if (existing.courseId <= 1 && cid > 1) {
        existing.courseId = cid;
        existing.courseName =
          unescapeText(params.courseLookup.get(cid)) || evCname || existing.courseName;
      }
      if (calTs) {
        if (evEventType === 'open') {
          if (!existing.allowFromAt) existing.allowFromAt = calTs;
        } else if (!existing.dueAt) {
          existing.dueAt = calTs;
          existing.status = classifyEventBucket(
            existing.dueAt,
            existing.submissionStatus,
            refNow
          );
        }
      }
      continue;
    }

    const uid = candidateUid || `${comp}:${String(ev.id || rawInstance)}`;
    if (eventsByUid.has(uid)) continue;

    const meta = resolvedCmid > 0 ? cmidMeta.get(resolvedCmid) || {} : {};
    if (cid <= 1 && (meta.courseId || 0) > 1) {
      cid = meta.courseId!;
    }

    let cname: string;
    if (params.courseLookup.has(cid)) {
      cname = unescapeText(params.courseLookup.get(cid));
    } else if (evCname && cid > 1) {
      cname = evCname;
    } else if (meta.courseName) {
      cname = meta.courseName;
    } else if (cid <= 1) {
      cname = 'General UNETI';
    } else {
      cname = `Curso ${cid}`;
    }

    const dueAt = evEventType === 'open' ? null : calTs;
    const allowFromAt = evEventType === 'open' ? calTs : meta.allowFromAt ?? null;
    const subStatus: MoodleSubmissionStatus =
      resolvedCmid > 0 ? compMap.get(resolvedCmid) || 'pending' : 'pending';
    const title =
      meta.title ||
      unescapeText(ev.activityname) ||
      unescapeText(ev.name, 'Evento del curso');
    const evType = ['assign', 'quiz', 'glossary', 'forum', 'workshop', 'lesson'].includes(modname)
      ? (modname as MoodleUpcomingEvent['eventType'])
      : 'calendar';

    eventsByUid.set(uid, {
      eventUid: uid,
      courseId: cid,
      courseName: cname,
      title,
      eventType: evType,
      dueAt,
      cutoffAt: null,
      allowFromAt,
      status: classifyEventBucket(dueAt, subStatus, refNow),
      submissionStatus: subStatus,
      url: evUrl || meta.url || '',
      description: meta.description || stripHtml(String(ev.description || '')),
      lastModified: Math.floor(Number(ev.timemodified || meta.lastModified || 0)),
    });
  }

  return Array.from(eventsByUid.values()).sort((a, b) => {
    const aHas = a.dueAt ? 0 : 1;
    const bHas = b.dueAt ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    const aDue = a.dueAt || 0;
    const bDue = b.dueAt || 0;
    if (aDue !== bDue) return aDue - bDue;
    return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
  });
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit = 5
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const current = nextIdx++;
      if (current >= tasks.length) break;
      results[current] = await tasks[current]();
    }
  }

  const workerCount = Math.min(limit, Math.max(1, tasks.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export async function runMoodleSyncWithTransport(params: {
  transport: MoodleTransport;
  token: string;
  previousCourses: MoodleCourse[];
  previousGrades: MoodleGradeItem[];
  previousEvents: MoodleUpcomingEvent[];
  isInitial: boolean;
  nowTs?: number;
  signal?: AbortSignal;
}): Promise<MoodleSyncResult> {
  const {
    transport,
    token,
    previousCourses,
    previousGrades,
    previousEvents,
    isInitial,
    nowTs,
    signal,
  } = params;

  const checkCancel = () => {
    if (signal?.aborted) {
      throw new SyncCancelledError('Verificación detenida por el usuario.');
    }
  };

  transport.setCancelSignal(signal);

  try {
    checkCancel();
    const ok = await transport.checkConnectivity();
    if (!ok) {
      checkCancel();
      return {
        success: false,
        courses: [],
        grades: [],
        events: [],
        changes: [],
        rawDumps: transport.popCapturedDumps(),
        errorMessage: 'No hay conexión a internet o el sitio de UNETI no está disponible.',
        tokenExpired: false,
        isInitialSync: isInitial,
        syncedAt: '',
        cancelled: false,
      };
    }

    checkCancel();
    const siteInfo = await transport.getSiteInfo(token);
    const userid = Number(siteInfo.userid || 0);
    if (!userid) {
      checkCancel();
      return {
        success: false,
        courses: [],
        grades: [],
        events: [],
        changes: [],
        rawDumps: transport.popCapturedDumps(),
        errorMessage: 'No se pudo obtener el identificador de usuario de UNETI.',
        tokenExpired: true,
        isInitialSync: isInitial,
        syncedAt: '',
        cancelled: false,
      };
    }

    checkCancel();
    const rawCourses = await transport.getEnrolledCourses(token, userid);
    const nowStr = formatLocalDateTime();
    const courses: MoodleCourse[] = rawCourses
      .filter((c) => c && c.id !== undefined)
      .map((c) => ({
        courseId: Math.floor(Number(c.id)),
        fullname: unescapeText(c.fullname, `Curso ${String(c.id)}`),
        shortname: unescapeText(c.shortname),
        lastSynced: nowStr,
        channelUrl: '',
        channelTitle: '',
        channelPlatform: '',
      }));

    const courseLookup = new Map<number, string>(
      courses.map((c) => [c.courseId, c.fullname])
    );
    const courseIds = courses.map((c) => c.courseId);
    const refNow = Math.floor(nowTs ?? Date.now() / 1000);

    const safeOptional = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
      checkCancel();
      try {
        return await fn();
      } catch (err) {
        if (
          err instanceof MoodleAuthError ||
          err instanceof MoodleNetworkError ||
          err instanceof SyncCancelledError
        ) {
          throw err;
        }
        if (err instanceof MoodleError) {
          return fallback;
        }
        throw err;
      }
    };

    const allGrades: MoodleGradeItem[] = [];
    const courseContentsMap = new Map<number, Array<Record<string, unknown>>>();
    const completionMap = new Map<number, MoodleSubmissionStatus>();
    const submissionMap = new Map<number, MoodleSubmissionStatus>();

    const perCourseTasks = courses.map((course) => async () => {
      const cid = course.courseId;
      const [gradePayload, blocksPayload, contentsPayload, compPayload] = await Promise.all([
        transport.getCourseGrades(token, cid, userid),
        safeOptional(() => transport.getCourseBlocks(token, cid), null),
        safeOptional(() => transport.getCourseContents(token, cid), null),
        safeOptional(() => transport.getActivitiesCompletionStatus(token, cid, userid), null),
      ]);

      allGrades.push(...extractGradeItems(course.fullname, cid, gradePayload));

      if (blocksPayload) {
        const channel = extractCourseChannelInfo(blocksPayload);
        course.channelUrl = channel.url;
        course.channelTitle = channel.title;
        course.channelPlatform = channel.platform;
      }
      if (contentsPayload) {
        courseContentsMap.set(cid, contentsPayload);
      }
      if (compPayload && Array.isArray(compPayload.statuses)) {
        for (const st of compPayload.statuses as Array<Record<string, unknown>>) {
          const cmid = Math.floor(Number(st.cmid || 0));
          const state = Math.floor(Number(st.state || 0));
          if (cmid > 0 && (state === 1 || state === 2)) {
            completionMap.set(cmid, 'submitted');
          }
        }
      }
    });

    let assignPayload: Record<string, unknown> = {};
    let quizPayload: Record<string, unknown> = {};
    let glossaryPayload: Record<string, unknown> = {};
    let forumPayload: Array<Record<string, unknown>> = [];
    let workshopPayload: Record<string, unknown> = {};
    let lessonPayload: Record<string, unknown> = {};
    let calendarPayload: Record<string, unknown> = {};
    let upcomingCalendarPayload: Record<string, unknown> = {};

    const batchTasks: Array<() => Promise<void>> = [
      ...perCourseTasks,
      async () => {
        if (courseIds.length > 0) {
          assignPayload = await safeOptional(
            () => transport.getAssignments(token, courseIds),
            {}
          );
        }
      },
      async () => {
        if (courseIds.length > 0) {
          quizPayload = await safeOptional(() => transport.getQuizzes(token, courseIds), {});
        }
      },
      async () => {
        if (courseIds.length > 0) {
          glossaryPayload = await safeOptional(
            () => transport.getGlossaries(token, courseIds),
            {}
          );
        }
      },
      async () => {
        if (courseIds.length > 0) {
          forumPayload = await safeOptional(() => transport.getForums(token, courseIds), []);
        }
      },
      async () => {
        if (courseIds.length > 0) {
          workshopPayload = await safeOptional(
            () => transport.getWorkshops(token, courseIds),
            {}
          );
        }
      },
      async () => {
        if (courseIds.length > 0) {
          lessonPayload = await safeOptional(() => transport.getLessons(token, courseIds), {});
        }
      },
      async () => {
        calendarPayload = await safeOptional(
          () => transport.getCalendarEvents(token, Math.max(0, refNow - 14 * 86400), 50),
          {}
        );
      },
      async () => {
        upcomingCalendarPayload = await safeOptional(
          () => transport.getCalendarUpcomingView(token),
          {}
        );
      },
    ];

    await runWithConcurrency(batchTasks, 5);
    checkCancel();

    const assignCourses = Array.isArray(assignPayload.courses)
      ? (assignPayload.courses as Array<Record<string, unknown>>)
      : [];
    const assignIds: number[] = [];
    for (const cEntry of assignCourses) {
      const assigns = Array.isArray(cEntry.assignments)
        ? (cEntry.assignments as Array<Record<string, unknown>>)
        : [];
      for (const a of assigns) {
        const aid = Math.floor(Number(a.id || 0));
        if (aid > 0) assignIds.push(aid);
      }
    }

    if (assignIds.length > 0) {
      await runWithConcurrency(
        assignIds.map((aid) => async () => {
          const subPayload = await safeOptional(
            () => transport.getAssignmentSubmissionStatus(token, aid, userid),
            null
          );
          if (subPayload) {
            submissionMap.set(aid, extractSubmissionStatus(subPayload));
          }
        }),
        5
      );
    }

    checkCancel();
    const events = normalizeEvents({
      courseLookup,
      assignPayload,
      quizPayload,
      calendarPayload,
      submissionMap,
      nowTs: refNow,
      glossaryPayload,
      forumPayload,
      workshopPayload,
      lessonPayload,
      courseContentsMap,
      completionMap,
      upcomingCalendarPayload,
    });

    const changes = diffSnapshots({
      currentCourses: courses,
      previousCourses,
      currentGrades: allGrades,
      previousGrades,
      currentEvents: events,
      previousEvents,
      isInitial,
    });

    return {
      success: true,
      courses,
      grades: allGrades,
      events,
      changes,
      rawDumps: transport.popCapturedDumps(),
      errorMessage: '',
      tokenExpired: false,
      isInitialSync: isInitial,
      syncedAt: nowStr,
      cancelled: false,
    };
  } catch (err) {
    if (err instanceof SyncCancelledError || signal?.aborted) {
      transport.clearCapturedDumps();
      return {
        success: false,
        courses: [],
        grades: [],
        events: [],
        changes: [],
        rawDumps: [],
        errorMessage: 'Verificación detenida por el usuario.',
        tokenExpired: false,
        isInitialSync: isInitial,
        syncedAt: '',
        cancelled: true,
      };
    }

    const tokenExpired = err instanceof MoodleAuthError;
    const message =
      err instanceof Error ? err.message : 'Error inesperado durante la sincronización con Moodle.';
    return {
      success: false,
      courses: [],
      grades: [],
      events: [],
      changes: [],
      rawDumps: transport.popCapturedDumps(),
      errorMessage: message,
      tokenExpired,
      isInitialSync: isInitial,
      syncedAt: '',
      cancelled: false,
    };
  } finally {
    transport.setCancelSignal(undefined);
  }
}

export async function executeUserMoodleSync(params: {
  uid: string;
  useMock?: boolean;
  injectMockChanges?: boolean;
}): Promise<{
  result: MoodleSyncResult;
  moodle: MoodleSnapshotPayload;
}> {
  const { config, moodleToken } = await getDecryptedUserSecrets(params.uid);
  const useMock =
    typeof params.useMock === 'boolean' ? params.useMock : Boolean(config.moodleUseMock);

  const prevSnapshot = await getMoodleSnapshotDoc(params.uid);
  const isInitial = !prevSnapshot;

  let nextMockStep = Number(config.moodleMockStep || 0);
  if (useMock && !isInitial && params.injectMockChanges !== false) {
    nextMockStep += 1;
  }

  let transport: MoodleTransport;
  let activeToken = moodleToken;
  let activeUsername = config.moodleUsername;

  if (useMock) {
    const mockClient = new MockMoodleClient({ changeStep: nextMockStep });
    transport = mockClient;
    activeToken = mockClient.validToken;
    activeUsername = activeUsername || 'estudiante.uneti';
  } else {
    if (!moodleToken) {
      throw new MoodleAuthError(
        'No has vinculado tu cuenta de UNETI Moodle todavía. Ingresa tu usuario y contraseña o activa el modo simulación.'
      );
    }
    transport = new LiveMoodleClient();
  }

  const result = await runMoodleSyncWithTransport({
    transport,
    token: activeToken,
    previousCourses: prevSnapshot?.courses || [],
    previousGrades: prevSnapshot?.grades || [],
    previousEvents: prevSnapshot?.events || [],
    isInitial,
  });

  if (result.success) {
    await saveMoodleSnapshotAndChanges({
      uid: params.uid,
      username: activeUsername,
      useMock,
      mockStep: useMock ? nextMockStep : config.moodleMockStep,
      isInitialSync: result.isInitialSync,
      syncedAt: result.syncedAt,
      courses: result.courses,
      grades: result.grades,
      events: result.events,
      changes: result.changes,
      rawDumps: result.rawDumps,
    });
  }

  const moodle = await getMoodleStatusPayload(params.uid);
  return { result, moodle };
}
