/**
 * Hard-conflict evaluation for timetable entries.
 *
 * Rows conflict when they share a resource on the same weekday, their
 * effective date ranges overlap, and their time windows overlap. This works
 * across bell schedules, unlike the old same-period-id checks.
 */
import { isEffectiveOn, isValidHm, isValidIsoWeekday, rangeOverlaps, timesOverlap } from "./time";
import type { ScheduleFinding, SchedulingEntry } from "./types";

function timeWindow(entry: SchedulingEntry): { start: string; end: string } | null {
  if (entry.startTime && entry.endTime && isValidHm(entry.startTime) && isValidHm(entry.endTime)) {
    return { start: entry.startTime, end: entry.endTime };
  }
  return null;
}

function windowsOverlap(a: SchedulingEntry, b: SchedulingEntry): boolean {
  const wa = timeWindow(a);
  const wb = timeWindow(b);
  if (wa && wb) return timesOverlap(wa.start, wa.end, wb.start, wb.end);
  // Legacy rows without period times fall back to exact period identity.
  return Boolean(a.schedulePeriodId) && a.schedulePeriodId === b.schedulePeriodId;
}

function hasOverride(entries: SchedulingEntry[], code: string): boolean {
  return entries.every((entry) => (entry.overrideCodes || []).includes(code));
}

function pairFinding(
  code: string,
  a: SchedulingEntry,
  b: SchedulingEntry,
  ai: number,
  bi: number,
  message: string,
  overrideable: boolean,
  extra?: Partial<ScheduleFinding>
): ScheduleFinding {
  return {
    code,
    severity: "BLOCK",
    overrideable,
    overridden: overrideable && hasOverride([a, b], code),
    message,
    aIndex: ai,
    bIndex: bi,
    entryIds: [a.id, b.id],
    dayOfWeek: a.dayOfWeek,
    schedulePeriodId: a.schedulePeriodId,
    teacherIds: [a.teacherId, b.teacherId].filter(Boolean),
    classroomIds: [a.classroomId, b.classroomId].filter(Boolean),
    details: {
      effectiveRanges: [
        `${a.effectiveFrom || ""}..${a.effectiveTo || ""}`,
        `${b.effectiveFrom || ""}..${b.effectiveTo || ""}`,
      ],
      times: [
        `${a.startTime || ""}-${a.endTime || ""}`,
        `${b.startTime || ""}-${b.endTime || ""}`,
      ],
    },
    ...extra,
  };
}

/** Evaluate every hard conflict in a candidate set. */
export function evaluateScheduleConflicts(entries: SchedulingEntry[]): ScheduleFinding[] {
  const findings: ScheduleFinding[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!isValidIsoWeekday(entry.dayOfWeek)) {
      findings.push({
        code: "INVALID_DAY",
        severity: "BLOCK",
        overrideable: false,
        overridden: false,
        message: `Invalid dayOfWeek ${entry.dayOfWeek} (use 1=Mon … 7=Sun)`,
        aIndex: i,
        entryIds: [entry.id],
      });
    }
    if (entry.startTime && !isValidHm(entry.startTime)) {
      findings.push({
        code: "INVALID_TIME",
        severity: "BLOCK",
        overrideable: false,
        overridden: false,
        message: `Invalid start time ${entry.startTime}`,
        aIndex: i,
        entryIds: [entry.id],
      });
    }
    if (entry.endTime && !isValidHm(entry.endTime)) {
      findings.push({
        code: "INVALID_TIME",
        severity: "BLOCK",
        overrideable: false,
        overridden: false,
        message: `Invalid end time ${entry.endTime}`,
        aIndex: i,
        entryIds: [entry.id],
      });
    }
  }

  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];
      if (a.dayOfWeek !== b.dayOfWeek) continue;
      if (!rangeOverlaps(a.effectiveFrom, a.effectiveTo, b.effectiveFrom, b.effectiveTo)) continue;
      if (!windowsOverlap(a, b)) continue;

      const sameClass = Boolean(a.classroomId) && a.classroomId === b.classroomId;
      const samePeriod = Boolean(a.schedulePeriodId) && a.schedulePeriodId === b.schedulePeriodId;

      if (sameClass && samePeriod) {
        findings.push(
          pairFinding(
            "DUPLICATE_SLOT",
            a,
            b,
            i,
            j,
            `The same class already has a lesson on day ${a.dayOfWeek} in this period`,
            false
          )
        );
      } else if (sameClass) {
        findings.push(
          pairFinding(
            "CLASS_OVERLAP",
            a,
            b,
            i,
            j,
            `Class double-booked on day ${a.dayOfWeek} (${a.startTime}–${a.endTime} overlaps ${b.startTime}–${b.endTime})`,
            true
          )
        );
      }

      if (a.teacherId && a.teacherId === b.teacherId) {
        findings.push(
          pairFinding(
            "TEACHER_OVERLAP",
            a,
            b,
            i,
            j,
            `Teacher double-booked on day ${a.dayOfWeek} (${a.startTime || a.schedulePeriodId}–${a.endTime || ""} overlaps ${b.startTime || b.schedulePeriodId}–${b.endTime || ""})`,
            true
          )
        );
      }

      const aStudents = a.studentIds || [];
      const bStudents = b.studentIds || [];
      if (aStudents.length && bStudents.length) {
        const bSet = new Set(bStudents);
        const shared = aStudents.filter((id) => bSet.has(id));
        if (shared.length) {
          findings.push(
            pairFinding(
              "STUDENT_OVERLAP",
              a,
              b,
              i,
              j,
              `Student(s) in two classes on day ${a.dayOfWeek} at the same time`,
              true,
              { studentIds: shared }
            )
          );
        }
      }

      if (a.roomId && a.roomId === b.roomId) {
        findings.push(
          pairFinding(
            "ROOM_OVERLAP",
            a,
            b,
            i,
            j,
            `Room double-booked on day ${a.dayOfWeek} at the same time`,
            true
          )
        );
      }
    }
  }

  return findings;
}

/** Stable key used to match an override to the exact finding it was made for. */
export function findingKey(finding: ScheduleFinding): string {
  const ranges = (finding.details?.effectiveRanges as string[] | undefined) || [];
  return [
    finding.code,
    finding.dayOfWeek ?? "",
    finding.schedulePeriodId ?? "",
    [...(finding.teacherIds || [])].sort().join(","),
    [...(finding.classroomIds || [])].sort().join(","),
    [...finding.entryIds].sort().join(","),
    [...ranges].sort().join(","),
  ].join("|");
}

/** True when every involved entry already carries the override code. */
export function isFindingOverridden(
  finding: ScheduleFinding,
  entriesById: Map<string, SchedulingEntry>
): boolean {
  if (!finding.overrideable) return false;
  return finding.entryIds.every((id) =>
    (entriesById.get(id)?.overrideCodes || []).includes(finding.code)
  );
}

/** Effective-date filter used by list views. */
export function entriesEffectiveOn<T extends { effectiveFrom?: string | null; effectiveTo?: string | null }>(
  rows: T[],
  ymd: string
): T[] {
  return rows.filter((row) => isEffectiveOn(ymd, row.effectiveFrom, row.effectiveTo));
}
