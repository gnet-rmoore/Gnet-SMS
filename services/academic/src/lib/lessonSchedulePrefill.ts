import {
  isEffectiveOn,
  isoWeekdayFromYmd,
  isValidHm,
  parseHmToMinutes,
} from "./scheduleHelpers";

export type LessonScheduleEntry = {
  id: string;
  schoolId: string;
  teacherId: string;
  teacherName: string;
  classroomId: string;
  classroomName: string;
  subjectId: string | null;
  subjectName: string | null;
  dayOfWeek: number;
  schedulePeriodId: string;
  effectiveFrom: string;
  effectiveTo: string;
};

export type LessonSchedulePeriod = {
  id: string;
  schoolId: string;
  label: string;
  shortCode: string;
  startTime: string;
  endTime: string;
};

export type LessonScheduleClassroom = {
  id: string;
  schoolId: string;
  name: string;
  subjectId?: string | null;
  gradeLevelId?: string | null;
};

export type LessonScheduleSubject = {
  id: string;
  name: string;
};

export type LessonScheduleGrade = {
  id: string;
  name: string;
};

export type LessonScheduleContext = {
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

export type LessonPrefillCertainty = "exact" | "derived" | "suggested";

export type LessonPrefillField = {
  value: unknown;
  source: string;
  certainty: LessonPrefillCertainty;
};

export type LessonContentSeed = {
  source: string;
  sourceId?: string | null;
  sourceLabel?: string | null;
  title?: string | null;
  objectives?: string[] | null;
  standards?: string | null;
  warmUp?: string | null;
  activities?: Array<{ title: string; minutes?: number | null; description?: string }> | null;
  materials?: string[] | null;
  assessment?: string | null;
  differentiation?: string | null;
  homework?: string | null;
  syllabusPlanId?: string | null;
  syllabusTitle?: string | null;
  syllabusUnitIndex?: number | null;
  syllabusUnitLabel?: string | null;
};

export type LessonOccurrenceValidation = {
  ok: boolean;
  code?: "INVALID_DATE" | "SCHEDULE_LINK_MISMATCH";
  message?: string;
};

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidYmd(value: string | null | undefined): boolean {
  const match = YMD_RE.exec(String(value || ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function resolvePeriodDuration(
  startTime: string | null | undefined,
  endTime: string | null | undefined
): number | null {
  if (!isValidHm(String(startTime || "")) || !isValidHm(String(endTime || ""))) {
    return null;
  }
  const start = parseHmToMinutes(String(startTime));
  const end = parseHmToMinutes(String(endTime));
  if (start == null || end == null || end <= start) return null;
  return end - start;
}

export function periodDisplayLabel(period: {
  shortCode?: string | null;
  label?: string | null;
}): string {
  const shortCode = String(period.shortCode || "").trim();
  const label = String(period.label || "").trim();
  if (shortCode && label && shortCode !== label) return `${shortCode} · ${label}`;
  return shortCode || label;
}

export function validateScheduleOccurrence(input: {
  lessonDate: string;
  schoolId?: string;
  entry: Pick<
    LessonScheduleEntry,
    "schoolId" | "dayOfWeek" | "effectiveFrom" | "effectiveTo"
  >;
}): LessonOccurrenceValidation {
  const { lessonDate, schoolId, entry } = input;
  if (!isValidYmd(lessonDate)) {
    return {
      ok: false,
      code: "INVALID_DATE",
      message: "lessonDate must be a real calendar date in YYYY-MM-DD format",
    };
  }
  if (schoolId && entry.schoolId !== schoolId) {
    return {
      ok: false,
      code: "SCHEDULE_LINK_MISMATCH",
      message: "Timetable entry does not belong to this school",
    };
  }
  const dayOfWeek = isoWeekdayFromYmd(lessonDate);
  if (dayOfWeek !== entry.dayOfWeek) {
    return {
      ok: false,
      code: "SCHEDULE_LINK_MISMATCH",
      message: "The selected date is not on this class's scheduled weekday",
    };
  }
  if (!isEffectiveOn(lessonDate, entry.effectiveFrom, entry.effectiveTo)) {
    return {
      ok: false,
      code: "SCHEDULE_LINK_MISMATCH",
      message: "The selected date is outside this class's effective range",
    };
  }
  return { ok: true };
}

export function deriveScheduleContext(input: {
  lessonDate: string;
  entry: LessonScheduleEntry;
  period: LessonSchedulePeriod;
  classroom?: LessonScheduleClassroom | null;
  subject?: LessonScheduleSubject | null;
  gradeLevel?: LessonScheduleGrade | null;
  bellScheduleId?: string | null;
}): LessonScheduleContext {
  const { lessonDate, entry, period, classroom, subject, gradeLevel } = input;
  const subjectId = entry.subjectId || classroom?.subjectId || null;
  const resolvedSubject =
    subject && (!subjectId || subject.id === subjectId)
      ? subject
      : subjectId
        ? { id: subjectId, name: entry.subjectName || "" }
        : null;
  return {
    lessonDate,
    dayOfWeek: isoWeekdayFromYmd(lessonDate),
    timetableEntryId: entry.id,
    schedulePeriodId: period.id,
    bellScheduleId: input.bellScheduleId || null,
    periodLabel: periodDisplayLabel(period),
    startTime: period.startTime,
    endTime: period.endTime,
    durationMinutes: resolvePeriodDuration(period.startTime, period.endTime) ?? 45,
    subjectId,
    subjectName: resolvedSubject?.name || entry.subjectName || null,
    gradeLevelId: classroom?.gradeLevelId || null,
    gradeLevelName: gradeLevel?.name || null,
    classroomId: entry.classroomId || classroom?.id || null,
    classroomName: entry.classroomName || classroom?.name || null,
    teacherId: entry.teacherId,
    teacherName: entry.teacherName,
  };
}

export function buildLessonPrefillFields(input: {
  context: LessonScheduleContext;
  content?: LessonContentSeed | null;
}): Record<string, LessonPrefillField> {
  const { context, content } = input;
  const fields: Record<string, LessonPrefillField> = {};

  if (context.timetableEntryId) {
    fields.timetableEntryId = {
      value: context.timetableEntryId,
      source: "schedule",
      certainty: "exact",
    };
  }
  if (context.schedulePeriodId) {
    fields.schedulePeriodId = {
      value: context.schedulePeriodId,
      source: "schedule",
      certainty: "exact",
    };
  }
  if (context.periodLabel) {
    fields.periodLabel = {
      value: context.periodLabel,
      source: "bell_period",
      certainty: "exact",
    };
  }
  if (context.startTime && context.endTime) {
    fields.startTime = { value: context.startTime, source: "bell_period", certainty: "exact" };
    fields.endTime = { value: context.endTime, source: "bell_period", certainty: "exact" };
  }
  fields.durationMinutes = {
    value: context.durationMinutes,
    source: "bell_period",
    certainty: "exact",
  };
  if (context.subjectId) {
    fields.subjectId = { value: context.subjectId, source: "schedule", certainty: "exact" };
  }
  if (context.subjectName) {
    fields.subjectName = { value: context.subjectName, source: "schedule", certainty: "exact" };
  }
  if (context.gradeLevelId) {
    fields.gradeLevelId = {
      value: context.gradeLevelId,
      source: "classroom",
      certainty: "exact",
    };
  }
  if (context.gradeLevelName) {
    fields.gradeLevelName = {
      value: context.gradeLevelName,
      source: "classroom",
      certainty: "exact",
    };
  }
  if (context.classroomId) {
    fields.classroomId = { value: context.classroomId, source: "schedule", certainty: "exact" };
  }
  if (context.classroomName) {
    fields.classroomName = {
      value: context.classroomName,
      source: "schedule",
      certainty: "exact",
    };
  }
  if (context.teacherId) {
    fields.teacherId = { value: context.teacherId, source: "schedule", certainty: "exact" };
  }
  if (context.teacherName) {
    fields.teacherName = { value: context.teacherName, source: "schedule", certainty: "exact" };
  }

  if (content) {
    const source = content.source || "content";
    const certainty: LessonPrefillCertainty =
      source === "previous_plan" || source === "syllabus" ? "derived" : "suggested";
    if (content.title) {
      fields.title = { value: content.title, source, certainty };
    }
    if (content.objectives?.length) {
      fields.objectives = { value: content.objectives, source, certainty: "suggested" };
    }
    if (content.standards) {
      fields.standards = { value: content.standards, source, certainty: "derived" };
    }
    if (content.warmUp) {
      fields.warmUp = { value: content.warmUp, source, certainty };
    }
    if (content.activities?.length) {
      fields.activities = { value: content.activities, source, certainty: "suggested" };
    }
    if (content.materials?.length) {
      fields.materials = { value: content.materials, source, certainty: "derived" };
    }
    if (content.assessment) {
      fields.assessment = { value: content.assessment, source, certainty };
    }
    if (content.differentiation) {
      fields.differentiation = {
        value: content.differentiation,
        source,
        certainty: "derived",
      };
    }
    if (content.homework) {
      fields.homework = { value: content.homework, source, certainty };
    }
    if (content.syllabusPlanId) {
      fields.syllabusPlanId = {
        value: content.syllabusPlanId,
        source,
        certainty: "derived",
      };
    }
    if (content.syllabusTitle) {
      fields.syllabusTitle = { value: content.syllabusTitle, source, certainty: "derived" };
    }
    if (content.syllabusUnitIndex === 0 || Number(content.syllabusUnitIndex) > 0) {
      fields.syllabusUnitIndex = { value: Number(content.syllabusUnitIndex), source, certainty: "derived" };
    }
    if (content.syllabusUnitLabel) {
      fields.syllabusUnitLabel = { value: content.syllabusUnitLabel, source, certainty: "derived" };
    }
  }

  return fields;
}
