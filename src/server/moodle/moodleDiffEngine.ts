import type {
  MoodleChangeCategory,
  MoodleChangeEvent,
  MoodleCourse,
  MoodleGradeItem,
  MoodleUpcomingEvent,
} from '../../types/academic.ts';
import {
  formatChangeSummaryText,
  formatLocalDateTime,
  formatUnixTimestamp,
} from './moodleTypes.ts';

function makeChange(
  category: MoodleChangeCategory,
  courseName: string,
  title: string,
  previousValue: string,
  newValue: string,
  detectedAt: string
): MoodleChangeEvent {
  return {
    category,
    courseName,
    title,
    previousValue,
    newValue,
    detectedAt,
    summaryText: formatChangeSummaryText({
      category,
      courseName,
      title,
      previousValue,
      newValue,
    }),
  };
}

export function diffSnapshots(params: {
  currentCourses: MoodleCourse[];
  previousCourses: MoodleCourse[];
  currentGrades: MoodleGradeItem[];
  previousGrades: MoodleGradeItem[];
  currentEvents: MoodleUpcomingEvent[];
  previousEvents: MoodleUpcomingEvent[];
  isInitial: boolean;
}): MoodleChangeEvent[] {
  const {
    currentCourses,
    previousCourses,
    currentGrades,
    previousGrades,
    currentEvents,
    previousEvents,
    isInitial,
  } = params;

  if (isInitial) {
    return [];
  }

  const nowStr = formatLocalDateTime();
  const changes: MoodleChangeEvent[] = [];

  // 1. Course additions / removals / link changes
  const prevCourseMap = new Map<number, MoodleCourse>(
    previousCourses.map((c) => [c.courseId, c])
  );
  const currCourseMap = new Map<number, MoodleCourse>(
    currentCourses.map((c) => [c.courseId, c])
  );

  const addedCourseIds = new Set<number>();
  for (const cid of currCourseMap.keys()) {
    if (!prevCourseMap.has(cid)) {
      addedCourseIds.add(cid);
    }
  }

  const removedCourseIds = new Set<number>();
  for (const cid of prevCourseMap.keys()) {
    if (!currCourseMap.has(cid)) {
      removedCourseIds.add(cid);
    }
  }

  for (const cid of Array.from(addedCourseIds).sort((a, b) => a - b)) {
    const course = currCourseMap.get(cid)!;
    changes.push(
      makeChange('course_added', course.fullname, course.fullname, '', 'Inscrito', nowStr)
    );
  }

  for (const cid of Array.from(removedCourseIds).sort((a, b) => a - b)) {
    const course = prevCourseMap.get(cid)!;
    changes.push(
      makeChange('course_removed', course.fullname, course.fullname, 'Inscrito', '', nowStr)
    );
  }

  const sharedCourseIds = Array.from(currCourseMap.keys())
    .filter((cid) => prevCourseMap.has(cid))
    .sort((a, b) => a - b);

  for (const cid of sharedCourseIds) {
    const prevC = prevCourseMap.get(cid)!;
    const currC = currCourseMap.get(cid)!;
    const prevUrl = (prevC.channelUrl || '').trim();
    const currUrl = (currC.channelUrl || '').trim();
    if (prevUrl === currUrl) continue;

    const linkTitle = currC.channelTitle || prevC.channelTitle || 'Enlace de grupo';
    if (!prevUrl && currUrl) {
      changes.push(makeChange('course_link_added', currC.fullname, linkTitle, '', currUrl, nowStr));
    } else if (prevUrl && !currUrl) {
      changes.push(
        makeChange('course_link_removed', currC.fullname, linkTitle, prevUrl, '', nowStr)
      );
    } else {
      changes.push(
        makeChange('course_link_updated', currC.fullname, linkTitle, prevUrl, currUrl, nowStr)
      );
    }
  }

  // 2. Grade diffs keyed by (courseId, itemId, assignmentName)
  const gradeKey = (g: MoodleGradeItem) =>
    `${Number(g.courseId || 0)}::${Number(g.itemId || 0)}::${g.assignmentName}`;

  const prevGradesMap = new Map<string, MoodleGradeItem>(
    previousGrades.map((g) => [gradeKey(g), g])
  );

  for (const curr of currentGrades) {
    const prev = prevGradesMap.get(gradeKey(curr));
    if (!prev) {
      if (curr.grade !== null && !addedCourseIds.has(Number(curr.courseId || 0))) {
        changes.push(
          makeChange(
            'grade_new',
            curr.courseName,
            curr.assignmentName,
            '',
            String(curr.grade),
            nowStr
          )
        );
      }
      continue;
    }

    if (curr.grade !== prev.grade) {
      if (prev.grade === null && curr.grade !== null) {
        changes.push(
          makeChange(
            'grade_new',
            curr.courseName,
            curr.assignmentName,
            '',
            String(curr.grade),
            nowStr
          )
        );
      } else if (prev.grade !== null) {
        changes.push(
          makeChange(
            'grade_updated',
            curr.courseName,
            curr.assignmentName,
            String(prev.grade),
            curr.grade !== null ? String(curr.grade) : 'Sin calificar',
            nowStr
          )
        );
      }
    }
  }

  // 3. Upcoming events & deadlines diffs keyed by eventUid
  const prevEventsMap = new Map<string, MoodleUpcomingEvent>(
    previousEvents.map((e) => [e.eventUid, e])
  );
  const currEventsMap = new Map<string, MoodleUpcomingEvent>(
    currentEvents.map((e) => [e.eventUid, e])
  );

  for (const [uid, currEv] of currEventsMap.entries()) {
    const prevEv = prevEventsMap.get(uid);
    if (!prevEv) {
      changes.push(
        makeChange(
          'event_new',
          currEv.courseName,
          currEv.title,
          '',
          formatUnixTimestamp(currEv.dueAt),
          nowStr
        )
      );
      continue;
    }

    if (currEv.dueAt !== prevEv.dueAt) {
      changes.push(
        makeChange(
          'event_deadline_changed',
          currEv.courseName,
          currEv.title,
          formatUnixTimestamp(prevEv.dueAt),
          formatUnixTimestamp(currEv.dueAt),
          nowStr
        )
      );
    } else if (currEv.cutoffAt !== prevEv.cutoffAt) {
      changes.push(
        makeChange(
          'event_deadline_changed',
          currEv.courseName,
          `${currEv.title} (Cierre)`,
          formatUnixTimestamp(prevEv.cutoffAt),
          formatUnixTimestamp(currEv.cutoffAt),
          nowStr
        )
      );
    }

    if (currEv.submissionStatus !== prevEv.submissionStatus) {
      changes.push(
        makeChange(
          'event_status_changed',
          currEv.courseName,
          currEv.title,
          prevEv.submissionStatus,
          currEv.submissionStatus,
          nowStr
        )
      );
    } else if (currEv.title !== prevEv.title || currEv.lastModified > prevEv.lastModified) {
      changes.push(
        makeChange(
          'event_updated',
          currEv.courseName,
          currEv.title,
          prevEv.title,
          'Contenido actualizado',
          nowStr
        )
      );
    }
  }

  for (const [uid, prevEv] of prevEventsMap.entries()) {
    if (!currEventsMap.has(uid) && !removedCourseIds.has(prevEv.courseId)) {
      changes.push(
        makeChange(
          'event_removed',
          prevEv.courseName,
          prevEv.title,
          formatUnixTimestamp(prevEv.dueAt),
          '',
          nowStr
        )
      );
    }
  }

  return changes;
}
