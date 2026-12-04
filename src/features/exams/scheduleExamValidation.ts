import type { ExamComponent, Period } from "../academic-calendar/types";
import type { ScheduleExamFormData } from "./types";

export type ScheduleExamField =
  | "periodId"
  | "examComponentId"
  | "title"
  | "startDate"
  | "endDate"
  | "gradeSubmissionDeadline"
  | "paperDueAt"
  | "schedulingWindowStartAt"
  | "schedulingWindowEndAt";

export type ScheduleExamErrors = Partial<Record<ScheduleExamField, string>>;

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function day(value?: string | null): string {
  return value?.slice(0, 10) || "";
}

export function getDefaultGradeSubmissionDeadline(endDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(endDate);
  if (!match) return "";

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const dateOfMonth = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const deadline = new Date(Date.UTC(year, month - 1, dateOfMonth, hour, minute));
  if (
    deadline.getUTCFullYear() !== year ||
    deadline.getUTCMonth() !== month - 1 ||
    deadline.getUTCDate() !== dateOfMonth ||
    deadline.getUTCHours() !== hour ||
    deadline.getUTCMinutes() !== minute
  ) {
    return "";
  }

  deadline.setUTCDate(deadline.getUTCDate() + 7);
  return deadline.toISOString().slice(0, 16);
}

export function validateScheduleExamForm(
  form: ScheduleExamFormData,
  period: Period | null,
  component: ExamComponent | null
): ScheduleExamErrors {
  const errors: ScheduleExamErrors = {};
  if (!period) errors.periodId = "Choose an academic period.";
  if (!component || String(component.id) !== form.examComponentId) {
    errors.examComponentId = "Choose an assessment component.";
  }
  if (!form.title.trim()) errors.title = "Enter an exam title.";

  const startValue = form.startDate || component?.examStartDate || "";
  const endValue =
    form.endDate ||
    component?.examEndDate ||
    component?.examStartDate ||
    "";
  const startDate = parseDate(startValue);
  const endDate = parseDate(endValue);

  if (!startDate) errors.startDate = "Enter a valid exam start date and time.";
  if (!endDate) errors.endDate = "Enter a valid exam end date and time.";
  if (startDate && endDate && endDate < startDate) {
    errors.endDate = "The exam end must be on or after its start.";
  }
  if (period && startDate && day(startValue) < day(period.startDate)) {
    errors.startDate = "The exam must start within the selected academic period.";
  }
  if (period && endDate && day(endValue) > day(period.endDate)) {
    errors.endDate = "The exam must end within the selected academic period.";
  }

  const gradeDeadline = parseDate(form.gradeSubmissionDeadline);
  if (!form.gradeSubmissionDeadline) {
    errors.gradeSubmissionDeadline = "Enter a grade submission deadline.";
  } else if (!gradeDeadline) {
    errors.gradeSubmissionDeadline = "Enter a valid grade submission deadline.";
  } else if (endDate && gradeDeadline < endDate) {
    errors.gradeSubmissionDeadline =
      "The grade submission deadline must be on or after the exam end.";
  }
  if (form.deliveryMode !== "ONLINE") {
    const paperDueAt = parseDate(form.paperDueAt);
    if (form.paperDueAt && !paperDueAt) {
      errors.paperDueAt = "Enter a valid paper deadline.";
    } else if (paperDueAt && startDate && paperDueAt > startDate) {
      errors.paperDueAt = "The paper deadline must be on or before the exam start.";
    }
  }

  const windowStart = parseDate(form.schedulingWindowStartAt);
  const windowEnd = parseDate(form.schedulingWindowEndAt);
  if (form.schedulingWindowStartAt && !windowStart) {
    errors.schedulingWindowStartAt = "Enter a valid scheduling window start.";
  }
  if (form.schedulingWindowEndAt && !windowEnd) {
    errors.schedulingWindowEndAt = "Enter a valid scheduling window end.";
  }
  if ((form.schedulingWindowStartAt && !form.schedulingWindowEndAt) || (!form.schedulingWindowStartAt && form.schedulingWindowEndAt)) {
    const msg = "Set both availability window start and end, or leave both empty.";
    if (!errors.schedulingWindowStartAt) errors.schedulingWindowStartAt = msg;
    if (!errors.schedulingWindowEndAt) errors.schedulingWindowEndAt = msg;
  }
  if (windowStart && windowEnd && windowEnd < windowStart) {
    errors.schedulingWindowEndAt = "Availability window end must be on or after start.";
  }
  if (windowStart && startDate && startDate < windowStart) {
    errors.schedulingWindowStartAt = "Exam start must fall within the scheduling availability window.";
  }
  if (windowEnd && endDate && endDate > windowEnd) {
    errors.schedulingWindowEndAt = "Exam end must fall within the scheduling availability window.";
  }

  return errors;
}
