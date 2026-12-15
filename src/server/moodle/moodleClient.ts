import type { MoodleRawApiDump } from '../../types/academic.ts';
import {
  LOCKED_UNETI_CAMPUS_URL,
  MoodleAuthError,
  MoodleError,
  MoodleNetworkError,
  SyncCancelledError,
  formatLocalDateTime,
} from './moodleTypes.ts';

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SyncCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new SyncCancelledError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export class RateLimiter {
  private readonly callsPerMinute: number;
  private callTimes: number[] = [];

  constructor(callsPerMinute = 60) {
    this.callsPerMinute = Math.max(1, callsPerMinute);
  }

  async waitIfNeeded(signal?: AbortSignal): Promise<number> {
    let waited = 0;
    while (true) {
      if (signal?.aborted) {
        throw new SyncCancelledError();
      }
      const now = Date.now();
      this.callTimes = this.callTimes.filter((t) => now - t < 60_000);
      if (this.callTimes.length < this.callsPerMinute) {
        this.callTimes.push(now);
        return waited;
      }
      const oldest = Math.min(...this.callTimes);
      const sleepFor = Math.max(10, oldest + 60_000 - now);
      await sleepMs(sleepFor, signal);
      waited += sleepFor / 1000;
    }
  }
}

export interface MoodleTransport {
  readonly modeName: 'live' | 'mock';
  setCancelSignal(signal?: AbortSignal): void;
  checkCancelled(): void;
  popCapturedDumps(): MoodleRawApiDump[];
  clearCapturedDumps(): void;
  checkConnectivity(): Promise<boolean>;
  login(username: string, password: string): Promise<string>;
  getSiteInfo(token: string): Promise<Record<string, unknown>>;
  getEnrolledCourses(token: string, userid: number): Promise<Array<Record<string, unknown>>>;
  getCourseGrades(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>>;
  getAssignments(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  getAssignmentSubmissionStatus(
    token: string,
    assignId: number,
    userid?: number
  ): Promise<Record<string, unknown>>;
  getQuizzes(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  getCalendarEvents(
    token: string,
    timesortFrom?: number,
    limitnum?: number
  ): Promise<Record<string, unknown>>;
  getCalendarUpcomingView(token: string, courseId?: number): Promise<Record<string, unknown>>;
  getCourseContents(token: string, courseId: number): Promise<Array<Record<string, unknown>>>;
  getActivitiesCompletionStatus(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>>;
  getCourseBlocks(token: string, courseId: number): Promise<Record<string, unknown>>;
  getGlossaries(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  getForums(token: string, courseIds: number[]): Promise<Array<Record<string, unknown>>>;
  getWorkshops(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  getLessons(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
}

abstract class BaseMoodleTransport implements MoodleTransport {
  abstract readonly modeName: 'live' | 'mock';
  protected capturedDumps: MoodleRawApiDump[] = [];
  protected cancelSignal?: AbortSignal;

  setCancelSignal(signal?: AbortSignal): void {
    this.cancelSignal = signal;
  }

  checkCancelled(): void {
    if (this.cancelSignal?.aborted) {
      throw new SyncCancelledError();
    }
  }

  popCapturedDumps(): MoodleRawApiDump[] {
    const out = [...this.capturedDumps];
    this.capturedDumps = [];
    return out;
  }

  clearCapturedDumps(): void {
    this.capturedDumps = [];
  }

  protected recordDump(
    wsfunction: string,
    status: string,
    latencyMs: number,
    payload: unknown,
    isError = false
  ): void {
    let pretty: string;
    try {
      pretty = JSON.stringify(payload, null, 2);
    } catch {
      pretty = String(payload);
    }
    if (pretty.length > 48_000) {
      pretty = `${pretty.slice(0, 48_000)}\n... [truncado]`;
    }
    this.capturedDumps.push({
      wsfunction,
      transportMode: this.modeName,
      status,
      latencyMs: Number(latencyMs.toFixed(2)),
      payloadJson: pretty,
      isError,
      capturedAt: formatLocalDateTime(),
    });
  }

  abstract checkConnectivity(): Promise<boolean>;
  abstract login(username: string, password: string): Promise<string>;
  abstract getSiteInfo(token: string): Promise<Record<string, unknown>>;
  abstract getEnrolledCourses(
    token: string,
    userid: number
  ): Promise<Array<Record<string, unknown>>>;
  abstract getCourseGrades(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>>;
  abstract getAssignments(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  abstract getAssignmentSubmissionStatus(
    token: string,
    assignId: number,
    userid?: number
  ): Promise<Record<string, unknown>>;
  abstract getQuizzes(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  abstract getCalendarEvents(
    token: string,
    timesortFrom?: number,
    limitnum?: number
  ): Promise<Record<string, unknown>>;
  abstract getCalendarUpcomingView(
    token: string,
    courseId?: number
  ): Promise<Record<string, unknown>>;
  abstract getCourseContents(
    token: string,
    courseId: number
  ): Promise<Array<Record<string, unknown>>>;
  abstract getActivitiesCompletionStatus(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>>;
  abstract getCourseBlocks(token: string, courseId: number): Promise<Record<string, unknown>>;
  abstract getGlossaries(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  abstract getForums(
    token: string,
    courseIds: number[]
  ): Promise<Array<Record<string, unknown>>>;
  abstract getWorkshops(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
  abstract getLessons(token: string, courseIds: number[]): Promise<Record<string, unknown>>;
}

export class LiveMoodleClient extends BaseMoodleTransport {
  readonly modeName = 'live' as const;
  readonly baseUrl = LOCKED_UNETI_CAMPUS_URL;
  private readonly loginUrl = `${LOCKED_UNETI_CAMPUS_URL}/login/token.php`;
  private readonly apiUrl = `${LOCKED_UNETI_CAMPUS_URL}/webservice/rest/server.php`;
  private readonly timeoutMs: number;
  private readonly jitterRangeMs: [number, number];
  private readonly rateLimiter: RateLimiter;
  private readonly headers = {
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
  };

  constructor(options?: {
    callsPerMinute?: number;
    jitterRangeMs?: [number, number];
    timeoutMs?: number;
  }) {
    super();
    this.rateLimiter = new RateLimiter(options?.callsPerMinute ?? 60);
    this.jitterRangeMs = options?.jitterRangeMs ?? [20, 80];
    this.timeoutMs = options?.timeoutMs ?? 25_000;
  }

  private async postForm(
    url: string,
    params: Record<string, string | number>,
    timeoutMs: number
  ): Promise<unknown> {
    const body = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
      body.set(key, String(val));
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    if (this.cancelSignal) {
      this.cancelSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: this.headers,
        body: body.toString(),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      return await response.json();
    } finally {
      clearTimeout(timeoutId);
      if (this.cancelSignal) {
        this.cancelSignal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  async checkConnectivity(): Promise<boolean> {
    this.checkCancelled();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    try {
      const resp = await fetch(this.baseUrl, {
        method: 'GET',
        headers: {
          'User-Agent': this.headers['User-Agent'],
          Accept: 'text/html,application/json,*/*',
        },
        signal: controller.signal,
      });
      return resp.status < 500;
    } catch {
      this.checkCancelled();
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async login(username: string, password: string): Promise<string> {
    const start = performance.now();
    let result: unknown;
    try {
      result = await this.postForm(
        this.loginUrl,
        {
          username,
          password,
          service: 'moodle_mobile_app',
        },
        30_000
      );
    } catch (err) {
      const latencyMs = performance.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      this.recordDump('login/token.php', 'NETWORK_ERROR', latencyMs, { error: msg }, true);
      throw new MoodleNetworkError(`No se pudo conectar con el servidor de UNETI: ${msg}`);
    }

    const latencyMs = performance.now() - start;
    if (result && typeof result === 'object' && 'token' in result) {
      const record = result as Record<string, unknown>;
      const redacted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(record)) {
        redacted[k] = k === 'token' || k === 'privatetoken' ? '[REDACTED]' : v;
      }
      this.recordDump('login/token.php', 'OK', latencyMs, redacted, false);
      return String(record.token || '');
    }

    const errMsg =
      result && typeof result === 'object' && 'error' in result
        ? String((result as { error?: unknown }).error || 'Credenciales inválidas')
        : 'Respuesta inesperada de UNETI Moodle.';
    this.recordDump('login/token.php', 'AUTH_ERROR', latencyMs, result, true);
    throw new MoodleAuthError(errMsg);
  }

  private async callWs(
    token: string,
    wsfunction: string,
    params?: Record<string, string | number | number[]>
  ): Promise<unknown> {
    this.checkCancelled();
    if (!token) {
      throw new MoodleAuthError('No hay token de sesión configurado.');
    }

    await this.rateLimiter.waitIfNeeded(this.cancelSignal);
    const [minJ, maxJ] = this.jitterRangeMs;
    if (maxJ > 0) {
      const jitter = minJ + Math.random() * (maxJ - minJ);
      await sleepMs(jitter, this.cancelSignal);
    }
    this.checkCancelled();

    const formParams: Record<string, string | number> = {
      wstoken: token,
      wsfunction,
      moodlewsrestformat: 'json',
    };

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (Array.isArray(value)) {
          value.forEach((item, idx) => {
            formParams[`${key}[${idx}]`] = item;
          });
        } else {
          formParams[key] = value;
        }
      }
    }

    const start = performance.now();
    let result: unknown;
    try {
      result = await this.postForm(this.apiUrl, formParams, this.timeoutMs);
    } catch (err) {
      this.checkCancelled();
      const latencyMs = performance.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      this.recordDump(wsfunction, 'NETWORK_ERROR', latencyMs, { error: msg }, true);
      throw new MoodleNetworkError(`Error de red en ${wsfunction}: ${msg}`);
    }

    this.checkCancelled();
    const latencyMs = performance.now() - start;
    if (result && typeof result === 'object' && 'exception' in result) {
      const obj = result as Record<string, unknown>;
      const errorCode = String(obj.errorcode || '');
      const errorMsg = String(obj.message || 'Error desconocido de Moodle');
      this.recordDump(wsfunction, `MOODLE_ERROR:${errorCode}`, latencyMs, result, true);
      if (errorCode === 'invalidtoken' || errorMsg.toLowerCase().includes('token')) {
        throw new MoodleAuthError(errorMsg);
      }
      throw new MoodleError(errorMsg);
    }

    this.recordDump(wsfunction, 'OK', latencyMs, result, false);
    return result;
  }

  async getSiteInfo(token: string): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'core_webservice_get_site_info');
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getEnrolledCourses(
    token: string,
    userid: number
  ): Promise<Array<Record<string, unknown>>> {
    const res = await this.callWs(token, 'core_enrol_get_users_courses', { userid });
    return Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];
  }

  async getCourseGrades(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'gradereport_user_get_grade_items', {
      courseid: courseId,
      userid,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getAssignments(token: string, courseIds: number[]): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'mod_assign_get_assignments', { courseids: courseIds });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getAssignmentSubmissionStatus(
    token: string,
    assignId: number,
    userid = 0
  ): Promise<Record<string, unknown>> {
    const params: Record<string, number> = { assignid: assignId };
    if (userid) params.userid = userid;
    const res = await this.callWs(token, 'mod_assign_get_submission_status', params);
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getQuizzes(token: string, courseIds: number[]): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'mod_quiz_get_quizzes_by_courses', {
      courseids: courseIds,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getCalendarEvents(
    token: string,
    timesortFrom = 0,
    limitnum = 50
  ): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'core_calendar_get_action_events_by_timesort', {
      timesortfrom: timesortFrom,
      limitnum,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getCalendarUpcomingView(
    token: string,
    courseId = 0
  ): Promise<Record<string, unknown>> {
    const params = courseId ? { courseid: courseId } : undefined;
    const res = await this.callWs(token, 'core_calendar_get_calendar_upcoming_view', params);
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getCourseContents(
    token: string,
    courseId: number
  ): Promise<Array<Record<string, unknown>>> {
    const res = await this.callWs(token, 'core_course_get_contents', { courseid: courseId });
    return Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];
  }

  async getActivitiesCompletionStatus(
    token: string,
    courseId: number,
    userid: number
  ): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'core_completion_get_activities_completion_status', {
      courseid: courseId,
      userid,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getCourseBlocks(token: string, courseId: number): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'core_block_get_course_blocks', {
      courseid: courseId,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getGlossaries(token: string, courseIds: number[]): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'mod_glossary_get_glossaries_by_courses', {
      courseids: courseIds,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getForums(token: string, courseIds: number[]): Promise<Array<Record<string, unknown>>> {
    const res = await this.callWs(token, 'mod_forum_get_forums_by_courses', {
      courseids: courseIds,
    });
    return Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];
  }

  async getWorkshops(token: string, courseIds: number[]): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'mod_workshop_get_workshops_by_courses', {
      courseids: courseIds,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }

  async getLessons(token: string, courseIds: number[]): Promise<Record<string, unknown>> {
    const res = await this.callWs(token, 'mod_lesson_get_lessons_by_courses', {
      courseids: courseIds,
    });
    return res && typeof res === 'object' && !Array.isArray(res)
      ? (res as Record<string, unknown>)
      : {};
  }
}

interface MockState {
  site_info: Record<string, unknown>;
  courses: Array<Record<string, unknown>>;
  grades: Record<number, Record<string, unknown>>;
  assignments: {
    courses: Array<{
      id: number;
      fullname: string;
      assignments: Array<Record<string, unknown>>;
    }>;
    warnings: unknown[];
  };
  submission_statuses: Record<number, Record<string, unknown>>;
  quizzes: Record<string, unknown>;
  glossaries: { glossaries: Array<Record<string, unknown>>; warnings: unknown[] };
  forums: Array<Record<string, unknown>>;
  workshops: Record<string, unknown>;
  lessons: Record<string, unknown>;
  course_blocks: Record<number, { blocks: Array<Record<string, unknown>>; warnings: unknown[] }>;
  course_contents: Record<number, Array<Record<string, unknown>>>;
  completion_statuses: Record<number, Record<string, unknown>>;
  calendar: { events: Array<Record<string, unknown>>; warnings: unknown[] };
  calendar_upcoming: Record<string, unknown>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MockMoodleClient extends BaseMoodleTransport {
  readonly modeName = 'mock' as const;
  readonly validToken = 'mock-uneti-token-v4';
  private readonly baseNow: number;
  private simulateOutage = false;
  private simulateInvalidToken = false;
  private state: MockState;

  constructor(options?: { baseNow?: number; changeStep?: number }) {
    super();
    this.baseNow = Math.floor(options?.baseNow ?? Date.now() / 1000);
    this.state = this.buildInitialFixture();
    const steps = Math.max(0, Math.floor(options?.changeStep ?? 0));
    for (let i = 1; i <= steps; i++) {
      this.applyStepChanges(i);
    }
  }

  private buildInitialFixture(): MockState {
    const now = this.baseNow;
    return {
      site_info: {
        userid: 42,
        username: 'estudiante.uneti',
        fullname: 'Estudiante Demo UNETI',
        sitename: 'Campus Virtual UNETI (Simulación)',
      },
      courses: [
        { id: 101, fullname: 'Algoritmos y Programación II', shortname: 'ALG-202' },
        { id: 102, fullname: 'Redes de Telecomunicaciones I', shortname: 'RED-301' },
        { id: 103, fullname: 'Bases de Datos Relacionales', shortname: 'BDD-204' },
      ],
      grades: {
        101: {
          usergrades: [
            {
              courseid: 101,
              userid: 42,
              gradeitems: [
                {
                  id: 1001,
                  itemname: 'Parcial 1: Estructuras Lineales',
                  graderaw: 17.5,
                  grademax: 20.0,
                  grademin: 0.0,
                  percentageformatted: '87.5 %',
                  gradedategraded: now - 10 * 86400,
                },
                {
                  id: 1002,
                  itemname: 'Laboratorio 2: Árboles Binarios',
                  graderaw: null,
                  grademax: 20.0,
                  grademin: 0.0,
                  percentageformatted: '-',
                  gradedategraded: null,
                },
              ],
            },
          ],
        },
        102: {
          usergrades: [
            {
              courseid: 102,
              userid: 42,
              gradeitems: [
                {
                  id: 2001,
                  itemname: 'Informe Modelo OSI y TCP/IP',
                  graderaw: 15.0,
                  grademax: 20.0,
                  grademin: 0.0,
                  percentageformatted: '75.0 %',
                  gradedategraded: now - 5 * 86400,
                },
                {
                  id: 2002,
                  itemname: 'Práctica Packet Tracer: Subnetting',
                  graderaw: 18.0,
                  grademax: 20.0,
                  grademin: 0.0,
                  percentageformatted: '90.0 %',
                  gradedategraded: now - 2 * 86400,
                },
              ],
            },
          ],
        },
        103: {
          usergrades: [
            {
              courseid: 103,
              userid: 42,
              gradeitems: [
                {
                  id: 3001,
                  itemname: 'Diseño Entidad-Relación',
                  graderaw: 19.0,
                  grademax: 20.0,
                  grademin: 0.0,
                  percentageformatted: '95.0 %',
                  gradedategraded: now - 3 * 86400,
                },
              ],
            },
          ],
        },
      },
      assignments: {
        courses: [
          {
            id: 101,
            fullname: 'Algoritmos y Programación II',
            assignments: [
              {
                id: 501,
                cmid: 9501,
                course: 101,
                name: 'Laboratorio 2: Árboles Binarios',
                duedate: now + 18 * 3600,
                cutoffdate: now + 30 * 3600,
                allowsubmissionsfromdate: now - 7 * 86400,
                timemodified: now - 86400,
                intro: '<p>Implementar inserción, recorrido y balanceo AVL en TypeScript o Python.</p>',
              },
              {
                id: 502,
                cmid: 9502,
                course: 101,
                name: 'Taller 1: Complejidad Asintótica',
                duedate: now - 6 * 3600,
                cutoffdate: 0,
                allowsubmissionsfromdate: now - 10 * 86400,
                timemodified: now - 2 * 86400,
                intro: '<p>Análisis Big-O de algoritmos recursivos.</p>',
              },
            ],
          },
          {
            id: 102,
            fullname: 'Redes de Telecomunicaciones I',
            assignments: [
              {
                id: 601,
                cmid: 9601,
                course: 102,
                name: 'Proyecto VLAN y Enrutamiento Inter-VLAN',
                duedate: now + 4 * 86400,
                cutoffdate: now + 5 * 86400,
                allowsubmissionsfromdate: now - 3 * 86400,
                timemodified: now - 3600,
                intro: '<p>Entregar topología .pkt y memoria técnica en PDF.</p>',
              },
            ],
          },
          {
            id: 103,
            fullname: 'Bases de Datos Relacionales',
            assignments: [
              {
                id: 701,
                cmid: 9701,
                course: 103,
                name: 'Normalización 3FN y Consultas SQL',
                duedate: now + 11 * 86400,
                cutoffdate: 0,
                allowsubmissionsfromdate: now - 86400,
                timemodified: now - 7200,
                intro: '<p>Script SQL comentado con consultas JOIN y vistas.</p>',
              },
            ],
          },
        ],
        warnings: [],
      },
      quizzes: {
        quizzes: [
          {
            id: 801,
            coursemodule: 9801,
            course: 102,
            name: 'Cuestionario 2: Capa de Enlace y Switching',
            timeopen: now - 86400,
            timeclose: now + 36 * 3600,
            timemodified: now - 43200,
            intro: '<p>Evaluación teórica de 20 minutos, 1 intento.</p>',
          },
        ],
        warnings: [],
      },
      calendar: {
        events: [
          {
            id: 9001,
            name: 'Defensa Oral Proyecto SQL',
            description: '<p>Exposición síncrona por aula virtual.</p>',
            courseid: 103,
            component: 'mod_forum',
            eventtype: 'course',
            instance: 9001,
            timestart: now + 9 * 86400,
            timesort: now + 9 * 86400,
            timemodified: now - 3600,
            url: `${LOCKED_UNETI_CAMPUS_URL}/calendar/view.php?view=day`,
          },
        ],
        warnings: [],
      },
      submission_statuses: {
        501: { lastattempt: { submission: { status: 'new' } } },
        502: { lastattempt: { submission: { status: 'submitted' } } },
        601: { lastattempt: { submission: { status: 'new' } } },
        701: { lastattempt: { submission: { status: 'submitted' } } },
      },
      glossaries: {
        glossaries: [
          {
            id: 401,
            coursemodule: 9401,
            course: 101,
            name: 'Glosario 1: Términos de Complejidad Algorítmica',
            intro: '<p>Aportar al menos 3 definiciones con ejemplos.</p>',
            assesstimefinish: now + 30 * 3600,
            timemodified: now - 7200,
          },
        ],
        warnings: [],
      },
      forums: [
        {
          id: 451,
          cmid: 9451,
          course: 102,
          name: 'Foro 1: Protocolos de Enrutamiento Dinámico',
          intro: '<p>Debatir ventajas de OSPF frente a RIPv2.</p>',
          duedate: now + 3 * 86400,
          cutoffdate: now + 4 * 86400,
          timemodified: now - 5400,
        },
      ],
      workshops: {
        workshops: [
          {
            id: 471,
            coursemodule: 9471,
            course: 103,
            name: 'Taller Colaborativo: Normalización',
            intro: '<p>Subir diagrama y coevaluar a 2 compañeros.</p>',
            submissionend: now + 6 * 86400,
            assessmentend: now + 9 * 86400,
            timemodified: now - 10800,
          },
        ],
        warnings: [],
      },
      lessons: {
        lessons: [
          {
            id: 491,
            coursemodule: 9491,
            course: 102,
            name: 'Lección Interactiva: Subnetting VLSM',
            intro: '<p>Completar las preguntas de verificación.</p>',
            available: now - 86400,
            deadline: now + 5 * 86400,
            timemodified: now - 3600,
          },
        ],
        warnings: [],
      },
      course_blocks: {
        101: {
          blocks: [
            {
              instanceid: 158688,
              name: 'html',
              visible: true,
              contents: {
                title: 'Enlace al canal o grupo de Telegram',
                content:
                  '<p>Comunícate con tu profesor e interactúa en los encuentros síncronos</p>' +
                  '<p><a href="https://t.me/+MockAlgoritmosUNETI" target="_blank">Unirse a Telegram</a></p>',
              },
            },
          ],
          warnings: [],
        },
        102: {
          blocks: [
            {
              instanceid: 158901,
              name: 'html',
              visible: true,
              contents: {
                title: 'Grupo de WhatsApp de la materia',
                content:
                  '<p>Canal de coordinación:</p>' +
                  '<p><a href="https://chat.whatsapp.com/MockRedesUNETI">Entrar al grupo</a></p>',
              },
            },
          ],
          warnings: [],
        },
        103: { blocks: [], warnings: [] },
      },
      course_contents: {
        101: [
          {
            id: 1,
            name: 'Unidad I',
            modules: [
              {
                id: 9401,
                instance: 401,
                modname: 'glossary',
                name: 'Glosario 1: Términos de Complejidad Algorítmica',
                url: `${LOCKED_UNETI_CAMPUS_URL}/mod/glossary/view.php?id=9401`,
                dates: [{ label: 'Cierre:', timestamp: now + 30 * 3600 }],
              },
            ],
          },
        ],
        102: [],
        103: [],
      },
      completion_statuses: {
        101: { statuses: [{ cmid: 9401, state: 0, timecompleted: 0 }] },
        102: { statuses: [] },
        103: { statuses: [] },
      },
      calendar_upcoming: { events: [] },
    };
  }

  private applyStepChanges(step: number): void {
    const now = this.baseNow + step * 600;
    if (step % 2 === 1) {
      const labUserGrades = this.state.grades[101].usergrades as Array<{
        gradeitems: Array<Record<string, unknown>>;
      }>;
      const labItem = labUserGrades[0].gradeitems[1];
      labItem.graderaw = 18.5;
      labItem.percentageformatted = '92.5 %';
      labItem.gradedategraded = now;

      const redesAssign = this.state.assignments.courses[1].assignments[0];
      redesAssign.duedate = Number(redesAssign.duedate) + 2 * 86400;
      redesAssign.timemodified = now;

      const submittedAssign = this.state.assignments.courses[2].assignments[0];
      submittedAssign.duedate = Number(submittedAssign.duedate) + 86400;
      submittedAssign.timemodified = now;

      const glossary = this.state.glossaries.glossaries[0];
      glossary.assesstimefinish = Number(glossary.assesstimefinish) + 12 * 3600;
      glossary.timemodified = now;

      const blockContents = this.state.course_blocks[101].blocks[0].contents as Record<
        string,
        string
      >;
      blockContents.content = `<p>Nuevo enlace actualizado:</p><p><a href="https://t.me/+MockAlgoritmosV${step}">Unirse a Telegram</a></p>`;

      this.state.calendar.events.push({
        id: 9100 + step,
        name: `Foro Evaluado #${step}: Seguridad en Redes`,
        description: '<p>Participación obligatoria con 2 réplicas.</p>',
        courseid: 102,
        component: 'mod_forum',
        eventtype: 'due',
        instance: 9100 + step,
        timestart: now + 5 * 86400,
        timesort: now + 5 * 86400,
        timemodified: now,
        url: `${LOCKED_UNETI_CAMPUS_URL}/mod/forum/view.php`,
      });
      return;
    }

    const redesUserGrades = this.state.grades[102].usergrades as Array<{
      gradeitems: Array<Record<string, unknown>>;
    }>;
    const osiItem = redesUserGrades[0].gradeitems[0];
    osiItem.graderaw = 17.0;
    osiItem.percentageformatted = '85.0 %';
    osiItem.gradedategraded = now;

    this.state.submission_statuses[501] = {
      lastattempt: { submission: { status: 'submitted' } },
    };

    const newId = 750 + step;
    this.state.submission_statuses[newId] = {
      lastattempt: { submission: { status: 'new' } },
    };
    this.state.assignments.courses[2].assignments.push({
      id: newId,
      cmid: 9750 + step,
      course: 103,
      name: `Práctica #${step}: Índices y Triggers`,
      duedate: now + 3 * 86400,
      cutoffdate: 0,
      allowsubmissionsfromdate: now,
      timemodified: now,
      intro: '<p>Implementar triggers de auditoría en PostgreSQL.</p>',
    });
  }

  private guardState(wsfunction: string, token: string): void {
    this.checkCancelled();
    if (this.simulateOutage) {
      const err = { error: 'Simulated server outage' };
      this.recordDump(wsfunction, 'MOCK_OUTAGE', 12, err, true);
      throw new MoodleNetworkError('Servidor UNETI no disponible (simulación de caída).');
    }
    if (this.simulateInvalidToken || token !== this.validToken) {
      const err = {
        exception: 'moodle_exception',
        errorcode: 'invalidtoken',
        message: 'Token inválido o expirado',
      };
      this.recordDump(wsfunction, 'MOCK_INVALID_TOKEN', 8, err, true);
      throw new MoodleAuthError('Token inválido o expirado (simulación).');
    }
  }

  async checkConnectivity(): Promise<boolean> {
    this.checkCancelled();
    return !this.simulateOutage;
  }

  async login(username: string): Promise<string> {
    if (this.simulateOutage) {
      this.recordDump('login/token.php', 'MOCK_OUTAGE', 10, { error: 'Outage' }, true);
      throw new MoodleNetworkError('Servidor UNETI no disponible.');
    }
    this.recordDump('login/token.php', 'OK', 15, { token: '[REDACTED]', username }, false);
    this.simulateInvalidToken = false;
    return this.validToken;
  }

  async getSiteInfo(token: string): Promise<Record<string, unknown>> {
    this.guardState('core_webservice_get_site_info', token);
    const data = cloneJson(this.state.site_info);
    this.recordDump('core_webservice_get_site_info', 'OK', 11, data, false);
    return data;
  }

  async getEnrolledCourses(token: string): Promise<Array<Record<string, unknown>>> {
    this.guardState('core_enrol_get_users_courses', token);
    const data = cloneJson(this.state.courses);
    this.recordDump('core_enrol_get_users_courses', 'OK', 14, data, false);
    return data;
  }

  async getCourseGrades(token: string, courseId: number): Promise<Record<string, unknown>> {
    this.guardState('gradereport_user_get_grade_items', token);
    const data = cloneJson(this.state.grades[courseId] || { usergrades: [] });
    this.recordDump('gradereport_user_get_grade_items', 'OK', 16, data, false);
    return data;
  }

  async getAssignments(token: string): Promise<Record<string, unknown>> {
    this.guardState('mod_assign_get_assignments', token);
    const data = cloneJson(this.state.assignments);
    this.recordDump('mod_assign_get_assignments', 'OK', 18, data, false);
    return data;
  }

  async getAssignmentSubmissionStatus(
    token: string,
    assignId: number
  ): Promise<Record<string, unknown>> {
    this.guardState('mod_assign_get_submission_status', token);
    const data = cloneJson(
      this.state.submission_statuses[assignId] || {
        lastattempt: { submission: { status: 'new' } },
      }
    );
    this.recordDump('mod_assign_get_submission_status', 'OK', 9, data, false);
    return data;
  }

  async getQuizzes(token: string): Promise<Record<string, unknown>> {
    this.guardState('mod_quiz_get_quizzes_by_courses', token);
    const data = cloneJson(this.state.quizzes);
    this.recordDump('mod_quiz_get_quizzes_by_courses', 'OK', 13, data, false);
    return data;
  }

  async getCalendarEvents(token: string): Promise<Record<string, unknown>> {
    this.guardState('core_calendar_get_action_events_by_timesort', token);
    const data = cloneJson(this.state.calendar);
    this.recordDump('core_calendar_get_action_events_by_timesort', 'OK', 12, data, false);
    return data;
  }

  async getCalendarUpcomingView(token: string): Promise<Record<string, unknown>> {
    this.guardState('core_calendar_get_calendar_upcoming_view', token);
    const data = cloneJson(this.state.calendar_upcoming);
    this.recordDump('core_calendar_get_calendar_upcoming_view', 'OK', 9, data, false);
    return data;
  }

  async getCourseContents(
    token: string,
    courseId: number
  ): Promise<Array<Record<string, unknown>>> {
    this.guardState('core_course_get_contents', token);
    const data = cloneJson(this.state.course_contents[courseId] || []);
    this.recordDump('core_course_get_contents', 'OK', 11, data, false);
    return data;
  }

  async getActivitiesCompletionStatus(
    token: string,
    courseId: number
  ): Promise<Record<string, unknown>> {
    this.guardState('core_completion_get_activities_completion_status', token);
    const data = cloneJson(this.state.completion_statuses[courseId] || { statuses: [] });
    this.recordDump('core_completion_get_activities_completion_status', 'OK', 8, data, false);
    return data;
  }

  async getCourseBlocks(token: string, courseId: number): Promise<Record<string, unknown>> {
    this.guardState('core_block_get_course_blocks', token);
    const data = cloneJson(
      this.state.course_blocks[courseId] || { blocks: [], warnings: [] }
    );
    this.recordDump('core_block_get_course_blocks', 'OK', 10, data, false);
    return data;
  }

  async getGlossaries(token: string): Promise<Record<string, unknown>> {
    this.guardState('mod_glossary_get_glossaries_by_courses', token);
    const data = cloneJson(this.state.glossaries);
    this.recordDump('mod_glossary_get_glossaries_by_courses', 'OK', 9, data, false);
    return data;
  }

  async getForums(token: string): Promise<Array<Record<string, unknown>>> {
    this.guardState('mod_forum_get_forums_by_courses', token);
    const data = cloneJson(this.state.forums);
    this.recordDump('mod_forum_get_forums_by_courses', 'OK', 9, data, false);
    return data;
  }

  async getWorkshops(token: string): Promise<Record<string, unknown>> {
    this.guardState('mod_workshop_get_workshops_by_courses', token);
    const data = cloneJson(this.state.workshops);
    this.recordDump('mod_workshop_get_workshops_by_courses', 'OK', 9, data, false);
    return data;
  }

  async getLessons(token: string): Promise<Record<string, unknown>> {
    this.guardState('mod_lesson_get_lessons_by_courses', token);
    const data = cloneJson(this.state.lessons);
    this.recordDump('mod_lesson_get_lessons_by_courses', 'OK', 9, data, false);
    return data;
  }
}
