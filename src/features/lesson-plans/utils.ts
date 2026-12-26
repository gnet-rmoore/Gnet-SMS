import type { LessonActivity, LessonPlan, LessonPlanForm } from "./types";
import i18n from "../../i18n/instance";

/** Roles that can approve/return lesson plans by platform default. */
export const REVIEWER_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]);

export function canReviewLessonPlans(role?: string, capabilities?: string[] | null) {
  if (Array.isArray(capabilities)) {
    return capabilities.includes("action.lesson_plans.approve");
  }
  return Boolean(role && REVIEWER_ROLES.has(role));
}

export function parseObjectives(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  } catch {
    /* plain */
  }
  return String(raw)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseActivities(raw?: string | null): LessonActivity[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) {
      return v.map((a) => ({
        title: String(a?.title || "").trim(),
        minutes: a?.minutes != null && a.minutes !== "" ? Number(a.minutes) : null,
        description: String(a?.description || "").trim(),
      }));
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function parseMaterials(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  } catch {
    /* plain */
  }
  return String(raw)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function emptyForm(today: string): LessonPlanForm {
  return {
    title: "",
    lessonDate: today,
    durationMinutes: 45,
    periodLabel: "",
    schedulePeriodId: "",
    timetableEntryId: "",
    subjectId: "",
    subjectName: "",
    gradeLevelId: "",
    gradeLevelName: "",
    classroomId: "",
    classroomName: "",
    syllabusPlanId: "",
    objectives: [""],
    standards: "",
    warmUp: "",
    activities: [{ title: "", minutes: 10, description: "" }],
    materials: [""],
    assessment: "",
    differentiation: "",
    homework: "",
  };
}

export function hasLessonPlanDraftContent(form: LessonPlanForm): boolean {
  const hasText = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0;
  return Boolean(
    hasText(form.title) ||
      form.subjectId ||
      form.gradeLevelId ||
      form.classroomId ||
      form.syllabusPlanId ||
      hasText(form.periodLabel) ||
      form.schedulePeriodId ||
      form.timetableEntryId ||
      form.lessonDate !== todayIso() ||
      form.durationMinutes !== 45 ||
      (Array.isArray(form.objectives) && form.objectives.some(hasText)) ||
      hasText(form.standards) ||
      hasText(form.warmUp) ||
      (Array.isArray(form.activities) && form.activities.some(
        (activity) =>
          hasText(activity?.title) ||
          hasText(activity?.description) ||
          (activity?.minutes !== undefined && activity.minutes !== 10)
      )) ||
      (Array.isArray(form.materials) && form.materials.some(hasText)) ||
      hasText(form.assessment) ||
      hasText(form.differentiation) ||
      hasText(form.homework)
  );
}

export function formFromPlan(plan: LessonPlan): LessonPlanForm {
  const objectives = parseObjectives(plan.objectives);
  const activities = parseActivities(plan.activities);
  const materials = parseMaterials(plan.materials);
  return {
    title: plan.title || "",
    lessonDate: plan.lessonDate || "",
    durationMinutes: plan.durationMinutes || 45,
    periodLabel: plan.periodLabel || "",
    schedulePeriodId: plan.schedulePeriodId || "",
    timetableEntryId: plan.timetableEntryId || "",
    subjectId: plan.subjectId || "",
    subjectName: plan.subjectName || "",
    gradeLevelId: plan.gradeLevelId || "",
    gradeLevelName: plan.gradeLevelName || "",
    classroomId: plan.classroomId || "",
    classroomName: plan.classroomName || "",
    syllabusPlanId: plan.syllabusPlanId || "",
    objectives: objectives.length ? objectives : [""],
    standards: plan.standards || "",
    warmUp: plan.warmUp || "",
    activities: activities.length
      ? activities
      : [{ title: "", minutes: 10, description: "" }],
    materials: materials.length ? materials : [""],
    assessment: plan.assessment || "",
    differentiation: plan.differentiation || "",
    homework: plan.homework || "",
  };
}

export function formToPayload(form: LessonPlanForm) {
  return {
    title: form.title.trim(),
    lessonDate: form.lessonDate,
    durationMinutes: Number(form.durationMinutes) || 45,
    periodLabel: form.periodLabel.trim() || null,
    schedulePeriodId: form.schedulePeriodId || null,
    timetableEntryId: form.timetableEntryId || null,
    subjectId: form.subjectId,
    subjectName: form.subjectName,
    gradeLevelId: form.gradeLevelId || null,
    gradeLevelName: form.gradeLevelName || null,
    classroomId: form.classroomId || null,
    classroomName: form.classroomName || null,
    syllabusPlanId: form.syllabusPlanId || null,
    objectives: form.objectives.map((o) => o.trim()).filter(Boolean),
    standards: form.standards.trim() || null,
    warmUp: form.warmUp.trim() || null,
    activities: form.activities
      .map((a) => ({
        title: a.title.trim(),
        minutes: a.minutes != null && a.minutes !== ("" as any) ? Number(a.minutes) : null,
        description: (a.description || "").trim(),
      }))
      .filter((a) => a.title),
    materials: form.materials.map((m) => m.trim()).filter(Boolean),
    assessment: form.assessment.trim() || null,
    differentiation: form.differentiation.trim() || null,
    homework: form.homework.trim() || null,
  };
}

export function isoWeekdayFromYmd(ymd: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  if (!match) return 0;
  const js = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  ).getUTCDay();
  return js === 0 ? 7 : js;
}

export function isScheduleOptionOnDate(
  option: {
    dayOfWeek: number;
    effectiveFrom?: string | null;
    effectiveTo?: string | null;
  },
  ymd: string
): boolean {
  if (!ymd || option.dayOfWeek !== isoWeekdayFromYmd(ymd)) return false;
  if (option.effectiveFrom && ymd < option.effectiveFrom) return false;
  if (option.effectiveTo && ymd > option.effectiveTo) return false;
  return true;
}

export function applyPrefillFields(
  form: LessonPlanForm,
  fields: Record<string, { value: unknown }>
): LessonPlanForm {
  const asText = (value: unknown) => (value == null ? "" : String(value));
  const asTextList = (value: unknown): string[] => {
    const rows = Array.isArray(value)
      ? value.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    return rows.length ? rows : [""];
  };
  const asActivities = (value: unknown): LessonActivity[] => {
    const rows = Array.isArray(value)
      ? value
          .map((item: any) => ({
            title: String(item?.title || "").trim(),
            minutes: item?.minutes == null ? null : Number(item.minutes),
            description: String(item?.description || "").trim(),
          }))
          .filter((item) => item.title)
      : [];
    return rows.length ? rows : [{ title: "", minutes: 10, description: "" }];
  };
  const patch: Partial<LessonPlanForm> = {};
  for (const [key, field] of Object.entries(fields || {})) {
    switch (key) {
      case "timetableEntryId":
        patch.timetableEntryId = asText(field.value);
        break;
      case "schedulePeriodId":
        patch.schedulePeriodId = asText(field.value);
        break;
      case "subjectId":
        patch.subjectId = asText(field.value);
        break;
      case "gradeLevelId":
        patch.gradeLevelId = asText(field.value);
        break;
      case "classroomId":
        patch.classroomId = asText(field.value);
        break;
      case "periodLabel":
        patch.periodLabel = asText(field.value);
        break;
      case "subjectName":
        patch.subjectName = asText(field.value);
        break;
      case "gradeLevelName":
        patch.gradeLevelName = asText(field.value);
        break;
      case "classroomName":
        patch.classroomName = asText(field.value);
        break;
      case "title":
        patch.title = asText(field.value);
        break;
      case "standards":
        patch.standards = asText(field.value);
        break;
      case "warmUp":
        patch.warmUp = asText(field.value);
        break;
      case "assessment":
        patch.assessment = asText(field.value);
        break;
      case "differentiation":
        patch.differentiation = asText(field.value);
        break;
      case "homework":
        patch.homework = asText(field.value);
        break;
      case "durationMinutes":
        patch.durationMinutes = Number(field.value) > 0 ? Number(field.value) : 45;
        break;
      case "objectives":
        patch.objectives = asTextList(field.value);
        break;
      case "materials":
        patch.materials = asTextList(field.value);
        break;
      case "activities":
        patch.activities = asActivities(field.value);
        break;
      default:
        break;
    }
  }
  return { ...form, ...patch };
}

export function statusLabel(status: string) {
  const keyMap: Record<string, string> = {
    DRAFT: "draft",
    SUBMITTED: "inReview",
    APPROVED: "approved",
    RETURNED: "returned",
  };
  const enMap: Record<string, string> = {
    DRAFT: "Draft",
    SUBMITTED: "In review",
    APPROVED: "Approved",
    RETURNED: "Returned",
  };
  const key = keyMap[status];
  if (key) return i18n.t(`pages:lessonPlans.status.${key}`) || enMap[status];
  return status;
}

export function statusChipClass(status: string) {
  switch (status) {
    case "APPROVED":
      return "bg-emerald-50 text-emerald-700 border-emerald-100";
    case "SUBMITTED":
      return "bg-amber-50 text-amber-700 border-amber-100";
    case "RETURNED":
      return "bg-rose-50 text-rose-700 border-rose-100";
    default:
      return "bg-slate-50 text-slate-600 border-slate-100";
  }
}

/** Monday (local) of the week containing `isoDate` (YYYY-MM-DD). */
export function weekStartOf(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatDayLabel(isoDate: string) {
  const d = new Date(`${isoDate}T12:00:00`);
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
