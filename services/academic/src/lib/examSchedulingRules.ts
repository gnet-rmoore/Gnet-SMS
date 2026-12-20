/**
 * Pure exam-scheduling rules shared by preview, manual writes, proctor
 * assignment and auto-scheduling.
 *
 * Kept dependency-free (no Prisma/Express) so every rule is unit-testable.
 * The service loads the facts (commitments, holidays, school hours) and this
 * module decides severity, override policy and explanations.
 */
import { holidayWorkKind } from "./holidayPolicy";
import { safeTimeZone, zonedParts } from "./zonedTime";

export type ExamConflictSeverity = "BLOCK" | "WARN" | "INFO";

export type ExamConflict = {
  code: string;
  severity: ExamConflictSeverity;
  overridable: boolean;
  message: string;
  /** Identity user the conflict belongs to (proctor rules). */
  userId?: string;
  /** Other sitting/exam that caused the conflict. */
  scheduleId?: string;
  startAt?: string;
  endAt?: string;
  /** Minutes of rest left, or minutes over a limit. */
  minutes?: number;
};

export type ProctorCommitmentKind = "EXAM" | "TIMETABLE" | "LEAVE";

export type ProctorCommitment = {
  userId: string;
  startAt: Date;
  endAt: Date;
  kind: ProctorCommitmentKind;
  label?: string;
  scheduleId?: string;
};

export type SchedulingPrefs = {
  restGapMinutes: number;
  maxConsecutive: number;
  maxSittingsPerDay: number;
  maxProctorMinutesPerDay: number;
};

export const DEFAULT_EXAM_SCHEDULING_PREFS: SchedulingPrefs = {
  restGapMinutes: 15,
  maxConsecutive: 2,
  maxSittingsPerDay: 3,
  maxProctorMinutesPerDay: 300,
};

export function resolvePrefs(partial?: Partial<SchedulingPrefs> | null): SchedulingPrefs {
  return { ...DEFAULT_EXAM_SCHEDULING_PREFS, ...(partial || {}) };
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 60_000);
}

/** Overlap primitive shared with the existing conflict checker. */
export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function overlapMinutes(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date
): number {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  return Math.max(0, Math.round((end - start) / 60_000));
}

const KIND_CONFLICT: Record<
  ProctorCommitmentKind,
  { code: string; severity: ExamConflictSeverity; overridable: boolean; label: string }
> = {
  LEAVE: {
    code: "PROCTOR_LEAVE",
    severity: "BLOCK",
    overridable: true,
    label: "is on approved leave",
  },
  TIMETABLE: {
    code: "PROCTOR_TEACHING_OVERLAP",
    severity: "BLOCK",
    overridable: true,
    label: "is teaching another class",
  },
  EXAM: {
    code: "PROCTOR_OVERLAP",
    severity: "BLOCK",
    overridable: true,
    label: "is proctoring another sitting",
  },
};

/**
 * All proctor-side rules for one proposed sitting:
 * overlap, teaching overlap, leave, rest gap, consecutive limit, daily load.
 */
export function evaluateProctorCommitments(input: {
  proposed: {
    startAt: Date;
    endAt: Date;
    proctorIds: string[];
    scheduleId?: string;
  };
  commitments: ProctorCommitment[];
  prefs?: Partial<SchedulingPrefs>;
}): ExamConflict[] {
  const prefs = resolvePrefs(input.prefs);
  const conflicts: ExamConflict[] = [];
  const proposed = input.proposed;
  const durationMinutes = Math.max(0, minutesBetween(proposed.startAt, proposed.endAt));
  const proposedDay = dayKey(proposed.startAt);

  for (const userId of [...new Set(proposed.proctorIds)].filter(Boolean)) {
    const mine = input.commitments.filter(
      (commitment) =>
        commitment.userId === userId &&
        // Exclude only the sitting being edited - never other sittings that
        // simply have no schedule id (timetable, leave).
        (!proposed.scheduleId || commitment.scheduleId !== proposed.scheduleId)
    );
    const overlappingKinds = new Set<string>();

    for (const commitment of mine) {
      if (rangesOverlap(proposed.startAt, proposed.endAt, commitment.startAt, commitment.endAt)) {
        const rule = KIND_CONFLICT[commitment.kind];
        if (overlappingKinds.has(rule.code)) continue;
        overlappingKinds.add(rule.code);
        conflicts.push({
          code: rule.code,
          severity: rule.severity,
          overridable: rule.overridable,
          message: `Proctor ${userId} ${rule.label} (${commitment.label || commitment.kind}) at the same time.`,
          userId,
          scheduleId: commitment.scheduleId,
          startAt: proposed.startAt.toISOString(),
          endAt: proposed.endAt.toISOString(),
        });
        continue;
      }

      // Rest gap on either side of the proposed sitting.
      const gap =
        commitment.endAt.getTime() <= proposed.startAt.getTime()
          ? minutesBetween(commitment.endAt, proposed.startAt)
          : minutesBetween(proposed.endAt, commitment.startAt);
      if (gap >= 0 && gap < prefs.restGapMinutes) {
        conflicts.push({
          code: "PROCTOR_REST_GAP",
          severity: "WARN",
          overridable: true,
          message: `Proctor ${userId} has only ${gap} min of rest before/after this sitting (target ${prefs.restGapMinutes} min).`,
          userId,
          scheduleId: commitment.scheduleId,
          minutes: gap,
        });
      }
    }

    // Daily load: count every commitment touching the proposed day.
    const dayStart = new Date(proposed.startAt);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const dayExams = mine.filter(
      (commitment) =>
        commitment.kind === "EXAM" &&
        dayKey(commitment.startAt) === proposedDay &&
        rangesOverlap(dayStart, dayEnd, commitment.startAt, commitment.endAt)
    );
    const sittingCount = dayExams.length + 1;
    if (sittingCount > prefs.maxSittingsPerDay) {
      conflicts.push({
        code: "PROCTOR_DAILY_LOAD",
        severity: "WARN",
        overridable: true,
        message: `Proctor ${userId} would invigilate ${sittingCount} sittings today (limit ${prefs.maxSittingsPerDay}).`,
        userId,
        minutes: sittingCount,
      });
    }
    const dayMinutes =
      dayExams.reduce(
        (sum, commitment) =>
          sum + overlapMinutes(commitment.startAt, commitment.endAt, dayStart, dayEnd),
        0
      ) + durationMinutes;
    if (dayMinutes > prefs.maxProctorMinutesPerDay) {
      conflicts.push({
        code: "PROCTOR_DAILY_LOAD",
        severity: "WARN",
        overridable: true,
        message: `Proctor ${userId} would invigilate ${dayMinutes} min today (limit ${prefs.maxProctorMinutesPerDay}).`,
        userId,
        minutes: dayMinutes,
      });
    }

    // Consecutive run: exams ordered by start, joined when the gap is short.
    const run = [
      ...dayExams.map((commitment) => ({
        startAt: commitment.startAt,
        endAt: commitment.endAt,
      })),
      { startAt: proposed.startAt, endAt: proposed.endAt },
    ].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    let longest = 1;
    let current = 1;
    for (let index = 1; index < run.length; index += 1) {
      const gap = minutesBetween(run[index - 1].endAt, run[index].startAt);
      current = gap < prefs.restGapMinutes ? current + 1 : 1;
      longest = Math.max(longest, current);
    }
    if (longest > prefs.maxConsecutive) {
      conflicts.push({
        code: "PROCTOR_CONSECUTIVE_LIMIT",
        severity: "WARN",
        overridable: true,
        message: `Proctor ${userId} would have ${longest} sittings in a row (limit ${prefs.maxConsecutive}).`,
        userId,
        minutes: longest,
      });
    }
  }

  // Deduplicate identical code+user pairs, keeping the most severe/specific.
  const byKey = new Map<string, ExamConflict>();
  for (const conflict of conflicts) {
    const key = `${conflict.code}:${conflict.userId || ""}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, conflict);
      continue;
    }
    const severityRank = { BLOCK: 3, WARN: 2, INFO: 1 } as const;
    if (severityRank[conflict.severity] > severityRank[existing.severity]) {
      byKey.set(key, conflict);
      continue;
    }
    if (severityRank[conflict.severity] === severityRank[existing.severity]) {
      const a = Number(conflict.minutes ?? 0);
      const b = Number(existing.minutes ?? 0);
      // Rest gap: report the smallest remaining gap. Load/streak: report the
      // biggest number. Other codes keep the first occurrence.
      if (conflict.code === "PROCTOR_REST_GAP" && a < b) byKey.set(key, conflict);
      else if (
        (conflict.code === "PROCTOR_DAILY_LOAD" ||
          conflict.code === "PROCTOR_CONSECUTIVE_LIMIT") &&
        a > b
      ) {
        byKey.set(key, conflict);
      }
    }
  }
  return [...byKey.values()];
}

export type SchoolDayHours = { dayOfWeek: number; startMinutes: number; endMinutes: number };

export type CalendarHoliday = {
  date: string;
  title?: string | null;
  /** date-holidays type: public | bank | school | observance | optional */
  type?: string | null;
  locality?: string | null;
};

/**
 * Calendar rules: holiday, weekend/non-instructional day and school hours.
 * All are advisory (WARN) - schools do run exams on holidays on purpose.
 */
export function evaluateCalendarConflicts(input: {
  startAt: Date;
  endAt: Date;
  schoolDays?: SchoolDayHours[];
  holidays?: CalendarHoliday[];
  /** School timezone: the calendar date and clock are school-local (S-17). */
  timeZone?: string | null;
}): ExamConflict[] {
  const conflicts: ExamConflict[] = [];
  const date = input.startAt;
  const zone = input.timeZone ? safeTimeZone(input.timeZone) : null;
  const parts = zone ? zonedParts(date, zone) : null;
  const endParts = zone ? zonedParts(new Date(input.endAt), zone) : null;
  const isoDate = parts
    ? `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const dayHolidays = (input.holidays || []).filter((entry) => entry.date === isoDate);
  const nonWorking = dayHolidays.filter(
    (entry) => holidayWorkKind(entry.type) === "NON_WORKING"
  );
  const working = dayHolidays.filter(
    (entry) => holidayWorkKind(entry.type) === "WORKING"
  );
  const names = (entries: CalendarHoliday[]) =>
    entries
      .map((entry) => String(entry.title || "").trim())
      .filter(Boolean)
      .join(", ");
  if (nonWorking.length) {
    const labels = names(nonWorking);
    conflicts.push({
      code: "HOLIDAY",
      severity: "WARN",
      overridable: true,
      message: `This date is a national/school holiday${labels ? ` (${labels})` : ""}.`,
      startAt: input.startAt.toISOString(),
      endAt: input.endAt.toISOString(),
    });
  } else if (working.length) {
    const labels = names(working);
    conflicts.push({
      code: "WORKING_HOLIDAY",
      severity: "INFO",
      overridable: true,
      message: `This date is a working holiday - school runs normally${labels ? ` (${labels})` : ""}.`,
      startAt: input.startAt.toISOString(),
      endAt: input.endAt.toISOString(),
    });
  }

  const dayOfWeek = parts
    ? new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
    : date.getDay(); // 0=Sunday
  const isoWeekday = dayOfWeek === 0 ? 7 : dayOfWeek;
  const day = (input.schoolDays || []).find((entry) => entry.dayOfWeek === isoWeekday);
  if (input.schoolDays?.length && !day) {
    conflicts.push({
      code: "NON_INSTRUCTIONAL_DAY",
      severity: "WARN",
      overridable: true,
      message: "This is not a regular school day.",
      startAt: input.startAt.toISOString(),
      endAt: input.endAt.toISOString(),
    });
  } else if (day) {
    const startMinutes = parts
      ? parts.hour * 60 + parts.minute
      : date.getHours() * 60 + date.getMinutes();
    const end = new Date(input.endAt);
    const sameDay = parts && endParts
      ? endParts.year === parts.year && endParts.month === parts.month && endParts.day === parts.day
      : end.getDate() === date.getDate();
    const endMinutes = endParts
      ? endParts.hour * 60 + endParts.minute + (sameDay ? 0 : 24 * 60)
      : end.getHours() * 60 + end.getMinutes() + (sameDay ? 0 : 24 * 60);
    if (startMinutes < day.startMinutes || endMinutes > day.endMinutes) {
      conflicts.push({
        code: "OUTSIDE_SCHOOL_HOURS",
        severity: "WARN",
        overridable: true,
        message: "This sitting is outside regular school hours.",
        startAt: input.startAt.toISOString(),
        endAt: input.endAt.toISOString(),
      });
    }
  }
  return conflicts;
}

/** Severity summary used by preview and the override dialog. */
export function summarizeConflicts(conflicts: ExamConflict[]): {
  ok: boolean;
  blocking: ExamConflict[];
  warnings: ExamConflict[];
  overridable: boolean;
} {
  const blocking = conflicts.filter((conflict) => conflict.severity === "BLOCK");
  const warnings = conflicts.filter((conflict) => conflict.severity !== "BLOCK");
  return {
    ok: blocking.length === 0,
    blocking,
    warnings,
    overridable: blocking.every((conflict) => conflict.overridable),
  };
}
