import type {
  MoodleChangeCategory,
  MoodleChangeEvent,
  MoodleCourse,
  MoodleCourseGradeSummary,
  MoodleEventBucket,
  MoodleGradeItem,
  MoodleRawApiDump,
  MoodleUpcomingEvent,
} from '../../types/academic.ts';

export const LOCKED_UNETI_CAMPUS_URL = 'https://www.uneti.edu.ve/campus';

const WEAK_PASSWORDS = new Set(['123456', 'password', 'qwerty', 'abc123', 'admin']);
const DANGEROUS_USERNAME_PATTERNS: RegExp[] = [
  /[<>"';&|`$()]/,
  /(javascript|vbscript|onload|onerror)/i,
  /(union|select|insert|delete|drop|create|alter)/i,
  /(\.\.\/|\.\.\\)/,
  /[^\x20-\x7E]/,
];

export class MoodleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoodleError';
  }
}

export class MoodleAuthError extends MoodleError {
  constructor(message: string) {
    super(message);
    this.name = 'MoodleAuthError';
  }
}

export class MoodleNetworkError extends MoodleError {
  constructor(message: string) {
    super(message);
    this.name = 'MoodleNetworkError';
  }
}

export class SyncCancelledError extends Error {
  constructor(message = 'Sincronización detenida por el usuario.') {
    super(message);
    this.name = 'SyncCancelledError';
  }
}

export function validateCredentials(
  username: string,
  password: string
): { username: string; password: string } {
  const cleanUser = (username || '').trim();
  const rawPass = password || '';

  if (!cleanUser) {
    throw new Error('Por favor ingrese un nombre de usuario.');
  }
  if (!rawPass) {
    throw new Error('Por favor ingrese una contraseña.');
  }

  if (cleanUser.length < 3 || cleanUser.length > 100) {
    throw new Error('El nombre de usuario debe tener entre 3 y 100 caracteres.');
  }
  if (rawPass.length < 6 || rawPass.length > 200) {
    throw new Error('La contraseña debe tener entre 6 y 200 caracteres.');
  }

  if (!/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
    throw new Error('El nombre de usuario contiene caracteres no válidos para Moodle.');
  }

  for (const pattern of DANGEROUS_USERNAME_PATTERNS) {
    if (pattern.test(cleanUser)) {
      throw new Error('El nombre de usuario contiene caracteres potencialmente peligrosos.');
    }
  }

  if (WEAK_PASSWORDS.has(rawPass.toLowerCase())) {
    throw new Error('La contraseña es demasiado común. Por favor use una contraseña más segura.');
  }

  return { username: cleanUser, password: rawPass };
}

export function formatUnixTimestamp(
  ts: number | string | null | undefined,
  emptyLabel = 'Sin fecha'
): string {
  if (ts === null || ts === undefined || ts === '' || ts === 0) {
    return emptyLabel;
  }
  const value = Math.floor(Number(ts));
  if (!Number.isFinite(value) || value <= 0) {
    return emptyLabel;
  }
  try {
    const d = new Date(value * 1000);
    if (Number.isNaN(d.getTime())) return emptyLabel;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return emptyLabel;
  }
}

export function formatLocalDateTime(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

export function formatRelativeCountdown(dueAt: number | null | undefined, now?: number): string {
  if (!dueAt || dueAt <= 0) {
    return 'Sin fecha límite';
  }
  const ref = Math.floor(now ?? Date.now() / 1000);
  const delta = dueAt - ref;
  const absDelta = Math.abs(delta);

  const minutes = Math.floor(absDelta / 60);
  const hours = Math.floor(absDelta / 3600);
  const days = Math.floor(absDelta / 86400);

  let span: string;
  if (absDelta < 60) {
    span = 'menos de 1 min';
  } else if (minutes < 60) {
    span = `${minutes} min`;
  } else if (hours < 48) {
    span = `${hours} h`;
  } else {
    span = `${days} días`;
  }

  return delta < 0 ? `Venció hace ${span}` : `En ${span}`;
}

export function classifyEventBucket(
  dueAt: number | null | undefined,
  submissionStatus = '',
  now?: number
): MoodleEventBucket {
  const normalizedStatus = submissionStatus.toLowerCase();
  if (
    normalizedStatus === 'submitted' ||
    normalizedStatus === 'completed' ||
    normalizedStatus === 'entregado'
  ) {
    return 'submitted';
  }
  if (!dueAt || dueAt <= 0) {
    return 'no_date';
  }

  const ref = Math.floor(now ?? Date.now() / 1000);
  const delta = dueAt - ref;
  if (delta < 0) {
    return 'overdue';
  }
  if (delta <= 48 * 3600) {
    return 'due_soon';
  }
  if (delta <= 7 * 86400) {
    return 'this_week';
  }
  return 'upcoming';
}

export function formatChangeSummaryText(change: {
  category: MoodleChangeCategory;
  courseName: string;
  title: string;
  previousValue: string;
  newValue: string;
}): string {
  switch (change.category) {
    case 'course_added':
      return `Nuevo curso detectado: ${change.courseName}`;
    case 'course_removed':
      return `Curso removido: ${change.courseName}`;
    case 'course_link_added':
      return `Enlace de grupo agregado en ${change.courseName}: ${change.newValue}`;
    case 'course_link_updated':
      return `Enlace de grupo actualizado en ${change.courseName}: ${change.previousValue} → ${change.newValue}`;
    case 'course_link_removed':
      return `Enlace de grupo removido en ${change.courseName}`;
    case 'grade_new':
      return `Nueva calificación en ${change.courseName} · ${change.title}: ${change.newValue}`;
    case 'grade_updated':
      return `Nota actualizada en ${change.courseName} · ${change.title}: ${change.previousValue} → ${change.newValue}`;
    case 'event_new':
      return `Nueva entrega/evento en ${change.courseName} · ${change.title} (${change.newValue})`;
    case 'event_removed':
      return `Entrega/evento removido en ${change.courseName} · ${change.title}`;
    case 'event_deadline_changed':
      return `Fecha límite actualizada en ${change.courseName} · ${change.title}: ${change.previousValue} → ${change.newValue}`;
    case 'event_status_changed':
      return `Estado cambiado en ${change.courseName} · ${change.title}: ${change.previousValue} → ${change.newValue}`;
    default:
      return `Actualización en ${change.courseName} · ${change.title}: ${change.newValue}`;
  }
}

export function buildCourseSummaries(grades: MoodleGradeItem[]): MoodleCourseGradeSummary[] {
  const grouped = new Map<string, MoodleGradeItem[]>();
  for (const item of grades) {
    const existing = grouped.get(item.courseName);
    if (existing) {
      existing.push(item);
    } else {
      grouped.set(item.courseName, [item]);
    }
  }

  const summaries: MoodleCourseGradeSummary[] = [];
  const sortedNames = Array.from(grouped.keys()).sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase())
  );

  for (const courseName of sortedNames) {
    const items = grouped.get(courseName) || [];
    const achieved = items.reduce((acc, i) => (i.grade !== null ? acc + Number(i.grade) : acc), 0);
    let possible = items.reduce(
      (acc, i) => (i.grade !== null && i.maxGrade !== null ? acc + Number(i.maxGrade) : acc),
      0
    );
    if (possible <= 0) {
      possible = items.reduce((acc, i) => (i.maxGrade !== null ? acc + Number(i.maxGrade) : acc), 0);
    }
    const gradedCount = items.filter((i) => i.grade !== null).length;
    const pct = possible > 0 ? Math.min((achieved / possible) * 100, 100) : 0;
    const courseId = items[0]?.courseId ?? null;

    summaries.push({
      courseName,
      courseId,
      totalAchieved: Number(achieved.toFixed(2)),
      totalPossible: Number(possible.toFixed(2)),
      percentage: Number(pct.toFixed(2)),
      gradedCount,
      totalCount: items.length,
      items,
    });
  }

  return summaries;
}

export interface MoodleSyncResult {
  success: boolean;
  courses: MoodleCourse[];
  grades: MoodleGradeItem[];
  events: MoodleUpcomingEvent[];
  changes: MoodleChangeEvent[];
  rawDumps: MoodleRawApiDump[];
  errorMessage: string;
  tokenExpired: boolean;
  isInitialSync: boolean;
  syncedAt: string;
  cancelled: boolean;
}
