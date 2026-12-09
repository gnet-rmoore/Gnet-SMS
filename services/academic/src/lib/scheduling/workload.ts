/**
 * Teacher rest/workload evaluation (soft rules).
 *
 * These findings warn; they never block a save. Auto-fill treats them as
 * penalties and avoids them when a clean alternative exists.
 */
import { gapMinutes, parseHmToMinutes } from "./time";
import type { ScheduleFinding, SchedulingEntry, WorkloadPrefs } from "./types";
import { DEFAULT_WORKLOAD_PREFS } from "./types";

export type PeriodLike = {
  id: string;
  startTime: string;
  endTime: string;
  orderIndex: number;
};

export type TeacherDayProfile = {
  lessons: number;
  longestStreak: number;
  busyPeriodIds: Set<string>;
  lessonsSorted: Array<{
    schedulePeriodId: string;
    startTime: string;
    endTime: string;
    entryId: string;
  }>;
};

function sortedTeacherPeriods(
  entries: SchedulingEntry[],
  periods: PeriodLike[],
  teacherId: string,
  dayOfWeek: number
): Array<{ period: PeriodLike; entry: SchedulingEntry }> {
  const periodById = new Map(periods.map((period) => [period.id, period]));
  const seen = new Set<string>();
  const out: Array<{ period: PeriodLike; entry: SchedulingEntry }> = [];
  for (const entry of entries) {
    if (entry.teacherId !== teacherId || entry.dayOfWeek !== dayOfWeek) continue;
    const period = periodById.get(entry.schedulePeriodId);
    if (!period) continue;
    // One lesson per period counts once even if duplicate rows exist.
    const key = `${period.id}:${entry.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ period, entry });
  }
  return out.sort((a, b) => a.period.orderIndex - b.period.orderIndex);
}

export function teacherDayProfile(
  entries: SchedulingEntry[],
  periods: PeriodLike[],
  teacherId: string,
  dayOfWeek: number,
  prefs: WorkloadPrefs = DEFAULT_WORKLOAD_PREFS
): TeacherDayProfile {
  const mine = sortedTeacherPeriods(entries, periods, teacherId, dayOfWeek);
  let longest = 0;
  let run = 0;
  let previousEnd: string | null = null;
  for (const { period } of mine) {
    const gap = previousEnd ? gapMinutes(previousEnd, period.startTime) : null;
    if (gap != null && gap < prefs.restGapMinutes) run += 1;
    else run = 1;
    longest = Math.max(longest, run);
    previousEnd = period.endTime;
  }
  return {
    lessons: mine.length,
    longestStreak: longest,
    busyPeriodIds: new Set(mine.map(({ period }) => period.id)),
    lessonsSorted: mine.map(({ period, entry }) => ({
      schedulePeriodId: period.id,
      startTime: period.startTime,
      endTime: period.endTime,
      entryId: entry.id,
    })),
  };
}

/** Does any free window on this day cover the lunch window? */
function hasLunchBreak(
  lessons: Array<{ startTime: string; endTime: string }>,
  prefs: WorkloadPrefs
): boolean {
  const lunchStart = prefs.lunchStartMinute;
  const lunchEnd = lunchStart + prefs.lunchMinutes;
  let cursor = 0;
  for (const lesson of lessons) {
    const start = parseHmToMinutes(lesson.startTime);
    const end = parseHmToMinutes(lesson.endTime);
    if (start == null || end == null) continue;
    if (start > cursor && Math.min(start, lunchEnd) - Math.max(cursor, lunchStart) >= prefs.lunchMinutes) {
      return true;
    }
    cursor = Math.max(cursor, end);
  }
  // Tail after the last lesson (school end is unknown; assume a reasonable 15:00).
  const tailStart = cursor;
  return Math.min(15 * 60, lunchEnd) - Math.max(tailStart, lunchStart) >= prefs.lunchMinutes;
}

export function evaluateWorkload(
  entries: SchedulingEntry[],
  periods: PeriodLike[],
  prefsByTeacher: Record<string, Partial<WorkloadPrefs>> = {},
  defaults: WorkloadPrefs = DEFAULT_WORKLOAD_PREFS
): ScheduleFinding[] {
  const findings: ScheduleFinding[] = [];
  const teacherIds = [...new Set(entries.map((entry) => entry.teacherId).filter(Boolean))];

  for (const teacherId of teacherIds) {
    const prefs = { ...defaults, ...(prefsByTeacher[teacherId] || {}) };
    const days = [...new Set(entries.filter((e) => e.teacherId === teacherId).map((e) => e.dayOfWeek))].sort(
      (a, b) => a - b
    );

    let weekly = 0;
    for (const day of days) {
      const mine = sortedTeacherPeriods(entries, periods, teacherId, day);
      weekly += mine.length;
      const profile = teacherDayProfile(entries, periods, teacherId, day, prefs);
      const entryIds = mine.map(({ entry }) => entry.id);
      const lessons = profile.lessonsSorted;

      if (profile.longestStreak > prefs.maxConsecutive) {
        findings.push({
          code: "LONG_STREAK",
          severity: "WARN",
          overrideable: true,
          overridden: false,
          message: `Teacher teaches ${profile.longestStreak} periods back-to-back on day ${day} (max ${prefs.maxConsecutive})`,
          aIndex: -1,
          entryIds,
          dayOfWeek: day,
          teacherIds: [teacherId],
          details: { lessons: profile.lessons, longestStreak: profile.longestStreak },
        });
      }
      if (lessons.length > prefs.maxLessonsPerDay) {
        findings.push({
          code: "DAILY_OVERLOAD",
          severity: "WARN",
          overrideable: true,
          overridden: false,
          message: `Teacher has ${lessons.length} lessons on day ${day} (max ${prefs.maxLessonsPerDay})`,
          aIndex: -1,
          entryIds,
          dayOfWeek: day,
          teacherIds: [teacherId],
          details: { lessons: lessons.length },
        });
      }
      for (let k = 1; k < lessons.length; k++) {
        const gap = gapMinutes(lessons[k - 1].endTime, lessons[k].startTime);
        if (gap != null && gap < prefs.restGapMinutes) {
          findings.push({
            code: "NO_REST_AFTER",
            severity: "WARN",
            overrideable: true,
            overridden: false,
            message: `Only ${gap} min between lessons on day ${day} (rest needs ${prefs.restGapMinutes})`,
            aIndex: -1,
            entryIds: [lessons[k - 1].entryId, lessons[k].entryId],
            dayOfWeek: day,
            teacherIds: [teacherId],
            details: { gapMinutes: gap },
          });
        }
      }
      if (lessons.length >= 4 && !hasLunchBreak(lessons, prefs)) {
        findings.push({
          code: "NO_LUNCH_BREAK",
          severity: "WARN",
          overrideable: true,
          overridden: false,
          message: `No ${prefs.lunchMinutes} min lunch break on day ${day}`,
          aIndex: -1,
          entryIds,
          dayOfWeek: day,
          teacherIds: [teacherId],
          details: { lessons: lessons.length },
        });
      }
    }

    if (weekly > prefs.maxLessonsPerWeek) {
      findings.push({
        code: "WEEKLY_OVERLOAD",
        severity: "WARN",
        overrideable: true,
        overridden: false,
        message: `Teacher has ${weekly} lessons this week (max ${prefs.maxLessonsPerWeek})`,
        aIndex: -1,
        entryIds: entries.filter((e) => e.teacherId === teacherId).map((e) => e.id),
        teacherIds: [teacherId],
        details: { lessons: weekly },
      });
    }

    let run = 0;
    let longestRun = 0;
    let previous = 0;
    for (const day of days) {
      run = previous && day === previous + 1 ? run + 1 : 1;
      longestRun = Math.max(longestRun, run);
      previous = day;
    }
    if (longestRun > prefs.maxConsecutiveDays) {
      findings.push({
        code: "MANY_CONSECUTIVE_DAYS",
        severity: "WARN",
        overrideable: true,
        overridden: false,
        message: `Teacher teaches ${longestRun} days in a row (max ${prefs.maxConsecutiveDays})`,
        aIndex: -1,
        entryIds: entries.filter((e) => e.teacherId === teacherId).map((e) => e.id),
        teacherIds: [teacherId],
        details: { days: longestRun },
      });
    }
  }

  return findings;
}
