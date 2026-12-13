import type { GradeSheetAssessment } from "./types";

/** School-wide setting: one assessment on the sheet, or a selected list. */
export type GradeSheetPeriodSettings = {
  mode: "SINGLE" | "MULTIPLE";
  assessmentIds: string[];
};

export const DEFAULT_GRADE_SHEET_PERIOD_SETTINGS: GradeSheetPeriodSettings = {
  mode: "SINGLE",
  assessmentIds: [],
};

const MAX_ASSESSMENTS = 6;

/** Maximum assessment columns a grade sheet may show. */
export const MAX_GRADE_SHEET_ASSESSMENTS = MAX_ASSESSMENTS;

/** Defensive parser: bad/legacy values fall back to SINGLE. */
export function parseGradeSheetPeriodSettings(
  raw: unknown
): GradeSheetPeriodSettings {
  if (raw == null || raw === "") return DEFAULT_GRADE_SHEET_PERIOD_SETTINGS;
  let obj: any = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return DEFAULT_GRADE_SHEET_PERIOD_SETTINGS;
    }
  }
  if (!obj || typeof obj !== "object") return DEFAULT_GRADE_SHEET_PERIOD_SETTINGS;
  const mode = String(obj.mode || "").toUpperCase() === "MULTIPLE" ? "MULTIPLE" : "SINGLE";
  const rawIds: unknown[] = Array.isArray(obj.assessmentIds) ? obj.assessmentIds : [];
  const ids = [
    ...new Set(
      rawIds
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim())
    ),
  ].slice(0, MAX_ASSESSMENTS);
  return mode === "MULTIPLE" && ids.length
    ? { mode, assessmentIds: ids }
    : DEFAULT_GRADE_SHEET_PERIOD_SETTINGS;
}

export function serializeGradeSheetPeriodSettings(
  settings: GradeSheetPeriodSettings
): string {
  const parsed = parseGradeSheetPeriodSettings(settings);
  return JSON.stringify({
    mode: parsed.mode,
    assessmentIds: parsed.mode === "MULTIPLE" ? parsed.assessmentIds : [],
  });
}

export type GradeSheetCalendarLike =
  | {
      periods?: Array<{
        id: string;
        label?: string;
        shortCode?: string;
        examComponents?: Array<{ id: string; label?: string; shortCode?: string }>;
      }>;
    }
  | null
  | undefined;

/** Minimal grade shape needed to resolve assessment labels. */
export type GradeSheetGradeRef = {
  examId?: string | null;
  examComponentId?: string | null;
  exam?: { id?: string; title?: string } | null;
  examComponent?: { id?: string; label?: string | null; shortCode?: string | null } | null;
};

/** Same key used by the assembly and the sheet page. */
export function gradeAssessmentKey(g: GradeSheetGradeRef): string {
  return g.examComponentId || g.exam?.id || "__exam__";
}

function fromCalendar(
  calendar: GradeSheetCalendarLike,
  id: string
): GradeSheetAssessment | null {
  for (const period of calendar?.periods || []) {
    for (const component of period.examComponents || []) {
      if (component.id !== id) continue;
      const fallback = String(
        component.label || component.shortCode || period.shortCode || "Assessment"
      ).trim();
      const label =
        [period.label, component.label].filter(Boolean).join(" · ") || fallback;
      return {
        id,
        label,
        // Always show the full assessment label ("Mid-Term"), never "T1_MID".
        shortLabel: label,
        periodLabel: period.label || undefined,
      };
    }
  }
  return null;
}

function fromGrades(
  grades: GradeSheetGradeRef[],
  id: string
): GradeSheetAssessment | null {
  const g = grades.find((x) => gradeAssessmentKey(x) === id);
  if (!g) return null;
  const label = g.examComponent?.label || g.exam?.title || "Assessment";
  return {
    id,
    label,
    // Full label for display; short codes are for matching only.
    shortLabel: label,
  };
}

/**
 * Decide which assessment columns a sheet shows.
 * - SINGLE: only the assessment being viewed.
 * - MULTIPLE: the configured assessments, plus the current one if missing
 *   (so the sheet being viewed is never empty).
 */
export function resolveGradeSheetAssessments(opts: {
  settings: GradeSheetPeriodSettings;
  calendar?: GradeSheetCalendarLike;
  currentAssessmentId?: string | null;
  grades: GradeSheetGradeRef[];
}): GradeSheetAssessment[] {
  const { settings, calendar, currentAssessmentId, grades } = opts;
  const ids: string[] = [];
  if (settings.mode === "MULTIPLE" && settings.assessmentIds.length) {
    ids.push(...settings.assessmentIds);
  }
  if (currentAssessmentId && !ids.includes(currentAssessmentId)) {
    if (ids.length) ids.push(currentAssessmentId);
    else ids.unshift(currentAssessmentId);
  }
  if (!ids.length) {
    for (const g of grades) {
      const id = gradeAssessmentKey(g);
      if (!ids.includes(id)) ids.push(id);
    }
  }
  const capped = ids.slice(0, MAX_ASSESSMENTS);
  // Never drop the assessment being viewed when the list is full.
  if (
    currentAssessmentId &&
    ids.includes(currentAssessmentId) &&
    !capped.includes(currentAssessmentId) &&
    capped.length
  ) {
    capped[capped.length - 1] = currentAssessmentId;
  }
  return capped.map(
    (id) =>
      fromCalendar(calendar, id) ||
      fromGrades(grades, id) || {
        id,
        label: "Assessment",
        shortLabel: "ASMT",
      }
  );
}
