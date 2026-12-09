/** Pure helpers for class timetable (bell periods + weekly entries). */
import { evaluateScheduleConflicts } from "./scheduling/conflicts";
import {
  isEffectiveOn,
  isoWeekdayFromYmd,
  isValidHm,
  isValidIsoWeekday,
  parseHmToMinutes,
  timesOverlap,
} from "./scheduling/time";
import type { SchedulingEntry } from "./scheduling/types";

export {
  isEffectiveOn,
  isoWeekdayFromYmd,
  isValidHm,
  isValidIsoWeekday,
  parseHmToMinutes,
  timesOverlap,
};

export type PeriodTime = { id: string; startTime: string; endTime: string };

export type ConflictCandidate = {
  id?: string;
  classroomId: string;
  teacherId: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  startTime?: string;
  endTime?: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
};

export type ScheduleConflict = {
  code: "CLASSROOM_DOUBLE" | "TEACHER_DOUBLE" | "INVALID_DAY" | "INVALID_TIME";
  message: string;
  aIndex: number;
  bIndex?: number;
};

/** Map engine findings onto the legacy conflict shape used by older callers. */
export function mapFindingsToLegacy(
  findings: Array<{ code: string; message: string; aIndex: number; bIndex?: number }>
): ScheduleConflict[] {
  const mapped: Record<string, ScheduleConflict["code"] | undefined> = {
    TEACHER_OVERLAP: "TEACHER_DOUBLE",
    CLASS_OVERLAP: "CLASSROOM_DOUBLE",
    DUPLICATE_SLOT: "CLASSROOM_DOUBLE",
    INVALID_DAY: "INVALID_DAY",
    INVALID_TIME: "INVALID_TIME",
  };
  const out: ScheduleConflict[] = [];
  const seen = new Set<string>();
  for (const finding of findings) {
    const code = mapped[finding.code];
    if (!code) continue;
    const key = `${code}:${finding.aIndex}:${finding.bIndex ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      code,
      message: finding.message,
      aIndex: finding.aIndex,
      bIndex: finding.bIndex,
    });
  }
  return out;
}

/**
 * Legacy-shaped conflict list used by existing callers.
 * Backed by the shared constraint engine (effective ranges, cross-bell time).
 */
export function findScheduleConflicts(candidates: ConflictCandidate[]): ScheduleConflict[] {
  const entries: SchedulingEntry[] = candidates.map((candidate, index) => ({
    id: candidate.id || `candidate-${index}`,
    classroomId: candidate.classroomId,
    teacherId: candidate.teacherId,
    dayOfWeek: candidate.dayOfWeek,
    schedulePeriodId: candidate.schedulePeriodId,
    startTime: candidate.startTime,
    endTime: candidate.endTime,
    effectiveFrom: candidate.effectiveFrom,
    effectiveTo: candidate.effectiveTo,
  }));
  return mapFindingsToLegacy(evaluateScheduleConflicts(entries));
}

export type BellPeriodLike = {
  id?: string;
  label?: string;
  startTime: string;
  endTime: string;
};

export type PeriodOverlap = {
  a: number;
  b: number;
  message: string;
};

/** Detect overlapping time windows within a single bell's period list (bulk editor). */
export function findBellPeriodOverlaps(periods: BellPeriodLike[]): PeriodOverlap[] {
  const out: PeriodOverlap[] = [];
  for (let i = 0; i < periods.length; i++) {
    const a = periods[i];
    for (let j = i + 1; j < periods.length; j++) {
      const b = periods[j];
      if (!timesOverlap(a.startTime, a.endTime, b.startTime, b.endTime)) continue;
      out.push({
        a: i,
        b: j,
        message: `${a.label || `Period ${i + 1}`} (${a.startTime}–${a.endTime}) overlaps ${b.label || `Period ${j + 1}`} (${b.startTime}–${b.endTime})`,
      });
    }
  }
  return out;
}

export const DEFAULT_BELL_PERIODS = [
  { periodNumber: 1, label: "Period 1", shortCode: "P1", startTime: "08:00", endTime: "08:45", orderIndex: 0 },
  { periodNumber: 2, label: "Period 2", shortCode: "P2", startTime: "08:50", endTime: "09:35", orderIndex: 1 },
  { periodNumber: 3, label: "Period 3", shortCode: "P3", startTime: "09:50", endTime: "10:35", orderIndex: 2 },
  { periodNumber: 4, label: "Period 4", shortCode: "P4", startTime: "10:40", endTime: "11:25", orderIndex: 3 },
  { periodNumber: 5, label: "Period 5", shortCode: "P5", startTime: "12:15", endTime: "13:00", orderIndex: 4 },
  { periodNumber: 6, label: "Period 6", shortCode: "P6", startTime: "13:05", endTime: "13:50", orderIndex: 5 },
  { periodNumber: 7, label: "Period 7", shortCode: "P7", startTime: "13:55", endTime: "14:40", orderIndex: 6 },
  { periodNumber: 8, label: "Period 8", shortCode: "P8", startTime: "14:45", endTime: "15:30", orderIndex: 7 },
];

export const DAY_LABELS: Record<number, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};
