export type SchedulePeriodDto = {
  id: string;
  bellScheduleId: string;
  schoolId: string;
  periodNumber: number;
  label: string;
  shortCode: string;
  startTime: string;
  endTime: string;
  orderIndex: number;
  /** LESSON | BREAK | LUNCH | ASSEMBLY | EXAM */
  periodType?: string;
  isInstructional?: boolean;
};

export type BellScheduleDto = {
  id: string;
  schoolId: string;
  schoolYearId: string | null;
  name: string;
  isActive: boolean;
  daysOfWeek?: number[];
  revision?: number;
  createdById: string;
  periods: SchedulePeriodDto[];
};

export type TimetableEntryDto = {
  id: string;
  schoolId: string;
  bellScheduleId: string;
  classroomId: string;
  classroomName: string;
  /** Class group this room belongs to (the room itself for standalone rooms). */
  classGroupId?: string;
  classGroupName?: string;
  teacherId: string;
  teacherName: string;
  subjectId: string | null;
  subjectName: string | null;
  dayOfWeek: number;
  schedulePeriodId: string;
  periodLabel: string | null;
  periodShortCode: string | null;
  startTime: string | null;
  endTime: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  locationOverride: string | null;
  status?: string;
  version?: number;
  overrideCodes?: string[];
  createdAt?: string;
  updatedAt?: string;
};

/** Hash-ish revision of a loaded grid, sent back on save to detect stale edits. */
export function timetableRevision(rows: Array<{ id: string; updatedAt?: string }>): string {
  return rows
    .map((row) => `${row.id}:${row.updatedAt || ""}`)
    .sort()
    .join(";");
}

export type ClassroomOption = {
  id: string;
  name: string;
  subjectId?: string | null;
  gradeLevelId?: string | null;
  parentClassroomId?: string | null;
  ownerTeacherId?: string;
  subject?: { id: string; name: string } | null;
  ownerTeacher?: { id: string; name: string } | null;
};

export type DraftCell = {
  classroomId: string;
  teacherId: string;
  teacherName: string;
  subjectId: string | null;
  subjectName: string | null;
  dayOfWeek: number;
  schedulePeriodId: string;
};

export type ScheduleAuditDto = {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  createdAt: string;
  after?: unknown;
};

export type AutoScheduleAssignmentDto = {
  requirementId: string;
  classroomId: string;
  classroomName?: string;
  subjectId: string | null;
  subjectName?: string | null;
  teacherId: string;
  teacherName?: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  secondPeriodId?: string | null;
  periodLabel?: string | null;
  reasons: string[];
};

export type AutoScheduleUnplacedDto = {
  requirementId: string;
  classroomId: string;
  subjectId: string | null;
  remaining: number;
  reason: string;
};

export type AutoScheduleProposalDto = {
  solved: boolean;
  assignments: AutoScheduleAssignmentDto[];
  unplaced: AutoScheduleUnplacedDto[];
  score: number;
  nodes: number;
  seed: number;
  stoppedBy: "COMPLETE" | "NODE_LIMIT" | "TIME_BUDGET" | string;
  metrics: {
    placed: number;
    demanded: number;
    teacherLoad: Record<string, number>;
    maxStreak: number;
    minRestMinutes: number | null;
  };
  derivedRequirements?: boolean;
  daysOfWeek?: number[];
  damagedEntryIds?: string[];
  message?: string;
};

export type TeacherSchedulingProfileDto = {
  teacherId: string;
  teacherName: string;
  maxLessonsPerDay: number;
  maxLessonsPerWeek: number;
  maxConsecutive: number;
  minRestMinutes: number;
  lunchStartMinute: number;
  lunchMinutes: number;
  maxConsecutiveDays: number;
};

export type SubjectFit = "OWN_CLASS" | "TEACHES_SUBJECT" | "NONE";

export type TeacherSlotAvailabilityDto = {
  teacherId: string;
  teacherName: string;
  status: "AVAILABLE" | "BUSY";
  busyWith: {
    classroomId: string;
    classroomName: string;
    subjectName: string | null;
    startTime: string;
    endTime: string;
  } | null;
  lessonsThatDay: number;
  longestStreak: number;
  gapBeforeMin: number | null;
  gapAfterMin: number | null;
  restBefore: boolean;
  restAfter: boolean;
  subjectFit: SubjectFit;
  subjectMismatch: boolean;
  ownsThisClassroom: boolean;
  score: number;
};

export type SlotAvailabilityDto = {
  dayOfWeek: number;
  schedulePeriodId: string;
  period: SchedulePeriodDto | null;
  classroom: ClassroomOption | null;
  freePeriodIds: string[];
  subjectsForClass: Array<{ id: string; name: string }>;
  teachers: TeacherSlotAvailabilityDto[];
};

export type ClassSuggestionDto = {
  dayOfWeek: number;
  schedulePeriodId: string;
  teacherId: string;
  teacherName: string;
  subjectId: string | null;
  subjectName: string | null;
  reasons: string[];
};

export type SuggestResultDto = {
  bellScheduleId: string;
  classroomId: string;
  classroomName: string;
  count: number;
  suggestions: ClassSuggestionDto[];
};

export type WorkloadWarningDto = {
  teacherId: string;
  teacherName: string;
  dayOfWeek: number;
  code: "LONG_STREAK" | "OVERLOADED";
  message: string;
  lessons: number;
  longestStreak: number;
};

export type ClassOccupancyDto = {
  classroomId: string;
  classroomName: string;
  lessons: number;
  totalSlots: number;
  fillRate: number;
};

export type ScheduleFindingDto = {
  code: string;
  severity: "BLOCK" | "WARN" | "INFO";
  overrideable: boolean;
  overridden: boolean;
  message: string;
  key: string;
  entryIds: string[];
  teacherIds?: string[];
};

export type ScheduleHealthDto = {
  bellScheduleId: string;
  daysOfWeek?: number[];
  warnings: WorkloadWarningDto[];
  findings?: ScheduleFindingDto[];
  summary?: { block: number; warn: number; info: number };
  classroomOccupancy: ClassOccupancyDto[];
};


/** ISO weekday: 1=Mon … 5=Fri for the admin grid (weekdays only). */
export const GRID_DAYS = [1, 2, 3, 4, 5] as const;

export const DAY_LABELS: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

export function cellKey(dayOfWeek: number, schedulePeriodId: string) {
  return `${dayOfWeek}|${schedulePeriodId}`;
}
