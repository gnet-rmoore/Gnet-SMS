export type LessonPlanStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "RETURNED";

export type LessonActivity = {
  title: string;
  minutes?: number | null;
  description?: string;
};

export type LessonPlan = {
  id: string;
  schoolId: string;
  teacherId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  gradeLevelId?: string | null;
  gradeLevelName?: string | null;
  classroomId?: string | null;
  classroomName?: string | null;
  syllabusPlanId?: string | null;
  syllabusTitle?: string | null;
  syllabusUnitIndex?: number | null;
  syllabusUnitLabel?: string | null;
  classroomPostId?: string | null;
  title: string;
  lessonDate: string;
  durationMinutes: number;
  periodLabel?: string | null;
  schedulePeriodId?: string | null;
  timetableEntryId?: string | null;
  objectives: string;
  standards?: string | null;
  warmUp?: string | null;
  activities: string;
  materials?: string | null;
  assessment?: string | null;
  differentiation?: string | null;
  homework?: string | null;
  reflection?: string | null;
  status: LessonPlanStatus | string;
  feedback?: string | null;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  submittedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type LessonPlanTemplate = {
  id: string;
  schoolId: string;
  createdById: string;
  createdByName: string;
  title: string;
  subjectId: string;
  subjectName: string;
  gradeLevelId?: string | null;
  gradeLevelName?: string | null;
  durationMinutes: number;
  periodLabel?: string | null;
  objectives: string;
  standards?: string | null;
  warmUp?: string | null;
  activities: string;
  materials?: string | null;
  assessment?: string | null;
  differentiation?: string | null;
  homework?: string | null;
  sourceLessonPlanId?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type SyllabusWithUnits = {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  gradeLevelId: string;
  gradeLevelName: string;
  teacherName: string;
  academicYear: string;
  standardsFramework: string;
  differentiation?: string | null;
  objectives: string[];
  units: { week?: string; topic?: string; activities?: string; assessment?: string }[];
};

export type LessonPlanForm = {
  title: string;
  lessonDate: string;
  durationMinutes: number;
  periodLabel: string;
  schedulePeriodId: string;
  timetableEntryId: string;
  subjectId: string;
  subjectName: string;
  gradeLevelId: string;
  gradeLevelName: string;
  classroomId: string;
  classroomName: string;
  syllabusPlanId: string;
  syllabusTitle: string;
  syllabusUnitIndex: number | null;
  syllabusUnitLabel: string;
  objectives: string[];
  standards: string;
  warmUp: string;
  activities: LessonActivity[];
  materials: string[];
  assessment: string;
  differentiation: string;
  homework: string;
  reflection: string;
};

export type LessonScheduleOption = {
  timetableEntryId: string;
  schoolId: string;
  teacherId: string;
  teacherName: string;
  bellScheduleId: string;
  bellScheduleName: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  periodLabel: string;
  shortCode: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  classroomId: string;
  classroomName: string;
  subjectId: string | null;
  subjectName: string | null;
  gradeLevelId: string | null;
  gradeLevelName: string | null;
  effectiveFrom: string;
  effectiveTo: string;
};

export type LessonPrefillSource =
  | "none"
  | "template"
  | "previous_plan"
  | "syllabus_unit";

export type LessonPrefillField = {
  value: unknown;
  source: string;
  certainty: "exact" | "derived" | "suggested";
};

export type LessonPrefillResponse = {
  context: {
    lessonDate: string;
    dayOfWeek: number;
    timetableEntryId: string | null;
    schedulePeriodId: string | null;
    bellScheduleId: string | null;
    periodLabel: string | null;
    startTime: string | null;
    endTime: string | null;
    durationMinutes: number;
    subjectId: string | null;
    subjectName: string | null;
    gradeLevelId: string | null;
    gradeLevelName: string | null;
    classroomId: string | null;
    classroomName: string | null;
    teacherId: string | null;
    teacherName: string | null;
  };
  existingPlan?: { id: string; title: string; status: string } | null;
  fields: Record<string, LessonPrefillField>;
};
