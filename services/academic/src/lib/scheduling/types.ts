/** Shared types for the class-schedule constraint engine (Phase 0/1). */

export type Severity = "BLOCK" | "WARN" | "INFO";

/** Inclusive date range; empty string means open-ended. */
export type EffectiveRange = { from: string; to: string };

export type SchedulingEntry = {
  id: string;
  classroomId: string;
  teacherId: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  startTime?: string | null;
  endTime?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  bellScheduleId?: string | null;
  status?: string | null;
  /** Explicitly overridden conflict codes for this row. */
  overrideCodes?: string[] | null;
  /** Optional membership for student conflicts (batched by the caller). */
  studentIds?: string[] | null;
  /** Optional physical room id (phase 4). */
  roomId?: string | null;
  locationOverride?: string | null;
  subjectId?: string | null;
  subjectName?: string | null;
};

export type ScheduleFinding = {
  code: string;
  severity: Severity;
  overrideable: boolean;
  /** True when every involved row carries this code in overrideCodes. */
  overridden: boolean;
  message: string;
  aIndex: number;
  bIndex?: number;
  entryIds: string[];
  dayOfWeek?: number;
  schedulePeriodId?: string;
  teacherIds?: string[];
  classroomIds?: string[];
  studentIds?: string[];
  details?: Record<string, unknown>;
};

/** Per-teacher workload thresholds; defaults come from the school profile. */
export type WorkloadPrefs = {
  restGapMinutes: number;
  maxConsecutive: number;
  maxLessonsPerDay: number;
  maxLessonsPerWeek: number;
  lunchStartMinute: number;
  lunchMinutes: number;
  maxConsecutiveDays: number;
};

export const DEFAULT_WORKLOAD_PREFS: WorkloadPrefs = {
  restGapMinutes: 10,
  maxConsecutive: 3,
  maxLessonsPerDay: 6,
  maxLessonsPerWeek: 25,
  lunchStartMinute: 720, // 12:00
  lunchMinutes: 30,
  maxConsecutiveDays: 5,
};

/** Codes that can be overridden by an organizer with a reason. */
export const OVERRIDABLE_CODES = new Set([
  "TEACHER_OVERLAP",
  "CLASS_OVERLAP",
  "STUDENT_OVERLAP",
  "ROOM_OVERLAP",
  "TEACHER_NOT_MEMBER",
  "NO_REST_BEFORE",
  "NO_REST_AFTER",
  "LONG_STREAK",
  "DAILY_OVERLOAD",
  "WEEKLY_OVERLOAD",
  "NO_LUNCH_BREAK",
  "MANY_CONSECUTIVE_DAYS",
  "SUBJECT_MISMATCH",
  "SAME_SUBJECT_STACK",
  "TOO_MANY_GAPS",
  "CLASS_DAILY_LOAD",
  "UNBALANCED_LOAD",
  "PREFERENCE_MISS",
]);

/** Codes that must never be overridden (write-shape / tenant errors). */
export const NON_OVERRIDABLE_CODES = new Set([
  "DUPLICATE_SLOT",
  "INVALID_DAY",
  "INVALID_TIME",
  "INVALID_PERIOD",
  "OUTSIDE_BELL",
  "UNKNOWN_TEACHER",
  "CROSS_TENANT",
]);
