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

export const WEEKLY_PLAN_MARKER = "__WEEKLY_PLAN_V1__";
export const AMERICAN_PLAN_MARKER = "__AMERICAN_PLAN_V1__";
export const BRITISH_PLAN_MARKER = "__BRITISH_PLAN_V1__";
export const NIGERIAN_PLAN_MARKER = "__NIGERIAN_PLAN_V1__";
export const LIBERIAN_PLAN_MARKER = "__LIBERIAN_PLAN_V1__";

function hasTemplateMarker(value: unknown, marker: string) {
  if (typeof value !== "string" || !value.trim()) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith(marker)) return true;
  try {
    const parsed = JSON.parse(trimmed);
    return Boolean(parsed && (parsed as any).__template === marker);
  } catch {
    return false;
  }
}

export function isWeeklyPlanReflection(value: unknown) { return hasTemplateMarker(value, WEEKLY_PLAN_MARKER); }
export function isAmericanPlanReflection(value: unknown) { return hasTemplateMarker(value, AMERICAN_PLAN_MARKER); }
export function isBritishPlanReflection(value: unknown) { return hasTemplateMarker(value, BRITISH_PLAN_MARKER); }
export function isNigerianPlanReflection(value: unknown) { return hasTemplateMarker(value, NIGERIAN_PLAN_MARKER); }
export function isLiberianPlanReflection(value: unknown) { return hasTemplateMarker(value, LIBERIAN_PLAN_MARKER); }

export function detectLessonPlanFormat(reflection: unknown): "WEEKLY" | "AMERICAN" | "BRITISH" | "NIGERIAN" | "LIBERIAN" | "DEFAULT" {
  if (isWeeklyPlanReflection(reflection)) return "WEEKLY";
  if (isAmericanPlanReflection(reflection)) return "AMERICAN";
  if (isBritishPlanReflection(reflection)) return "BRITISH";
  if (isNigerianPlanReflection(reflection)) return "NIGERIAN";
  if (isLiberianPlanReflection(reflection)) return "LIBERIAN";
  return "DEFAULT";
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
    syllabusTitle: "",
    syllabusUnitIndex: null,
    syllabusUnitLabel: "",
    objectives: [""],
    standards: "",
    warmUp: "",
    activities: [{ title: "", minutes: 10, description: "" }],
    materials: [""],
    assessment: "",
    differentiation: "",
    homework: "",
    reflection: "",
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
    syllabusTitle: plan.syllabusTitle || "",
    syllabusUnitIndex: plan.syllabusUnitIndex ?? null,
    syllabusUnitLabel: plan.syllabusUnitLabel || "",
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
    reflection: plan.reflection || "",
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
    syllabusTitle: form.syllabusTitle?.trim() || null,
    syllabusUnitIndex: form.syllabusUnitIndex ?? null,
    syllabusUnitLabel: form.syllabusUnitLabel?.trim() || null,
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
    reflection: form.reflection.trim() || null,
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
  fields: Record<string, { value: unknown }>,
  mode: "fillEmpty" | "overwrite" = "fillEmpty"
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

  const hasText = (v: unknown) => String(v ?? "").trim().length > 0;
  const hasList = (v: unknown) => Array.isArray(v) && v.some((x) => String(x ?? "").trim().length > 0);
  const hasActivities = (v: unknown) =>
    Array.isArray(v) && v.some((a: any) => String(a?.title ?? "").trim().length > 0);

  const canSet = (key: keyof LessonPlanForm, next: unknown) => {
    if (mode === "overwrite") return true;
    const current = form[key] as any;
    if (key === "objectives" || key === "materials") return !hasList(current) && hasList(next);
    if (key === "activities") return !hasActivities(current) && hasActivities(next);
    if (key === "durationMinutes") return !Number(current) || Number(current) === 45;
    return !hasText(current) && hasText(next);
  };

  const patch: Partial<LessonPlanForm> = {};
  for (const [key, field] of Object.entries(fields || {})) {
    switch (key) {
      case "timetableEntryId": { const v = asText(field.value); if (canSet("timetableEntryId", v)) patch.timetableEntryId = v; break; }
      case "schedulePeriodId": { const v = asText(field.value); if (canSet("schedulePeriodId", v)) patch.schedulePeriodId = v; break; }
      case "subjectId": { const v = asText(field.value); if (canSet("subjectId", v)) patch.subjectId = v; break; }
      case "gradeLevelId": { const v = asText(field.value); if (canSet("gradeLevelId", v)) patch.gradeLevelId = v; break; }
      case "classroomId": { const v = asText(field.value); if (canSet("classroomId", v)) patch.classroomId = v; break; }
      case "periodLabel": { const v = asText(field.value); if (canSet("periodLabel", v)) patch.periodLabel = v; break; }
      case "subjectName": { const v = asText(field.value); if (canSet("subjectName", v)) patch.subjectName = v; break; }
      case "gradeLevelName": { const v = asText(field.value); if (canSet("gradeLevelName", v)) patch.gradeLevelName = v; break; }
      case "classroomName": { const v = asText(field.value); if (canSet("classroomName", v)) patch.classroomName = v; break; }
      case "title": { const v = asText(field.value); if (canSet("title", v)) patch.title = v; break; }
      case "standards": { const v = asText(field.value); if (canSet("standards", v)) patch.standards = v; break; }
      case "warmUp": { const v = asText(field.value); if (canSet("warmUp", v)) patch.warmUp = v; break; }
      case "assessment": { const v = asText(field.value); if (canSet("assessment", v)) patch.assessment = v; break; }
      case "differentiation": { const v = asText(field.value); if (canSet("differentiation", v)) patch.differentiation = v; break; }
      case "homework": { const v = asText(field.value); if (canSet("homework", v)) patch.homework = v; break; }
      case "durationMinutes": { const v = Number(field.value) > 0 ? Number(field.value) : 45; if (canSet("durationMinutes", v)) patch.durationMinutes = v; break; }
      case "objectives": { const v = asTextList(field.value); if (canSet("objectives", v)) patch.objectives = v; break; }
      case "materials": { const v = asTextList(field.value); if (canSet("materials", v)) patch.materials = v; break; }
      case "activities": { const v = asActivities(field.value); if (canSet("activities", v)) patch.activities = v; break; }
      case "syllabusPlanId": { const v = asText(field.value); if (canSet("syllabusPlanId", v)) patch.syllabusPlanId = v; break; }
      case "syllabusTitle": { const v = asText(field.value); if (canSet("syllabusTitle", v)) patch.syllabusTitle = v; break; }
      case "syllabusUnitLabel": { const v = asText(field.value); if (canSet("syllabusUnitLabel", v)) patch.syllabusUnitLabel = v; break; }
      case "syllabusUnitIndex": { const n = Number(field.value); if (Number.isFinite(n) && n >= 0) { if (form.syllabusUnitIndex == null || mode === "overwrite") patch.syllabusUnitIndex = n; } break; }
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
