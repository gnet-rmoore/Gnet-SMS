import type { AcademicShape } from "../academics-shared/calendar/academicShape";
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

/* --------------------------------------------------------------------------
 * Shape-derived settings (Phase 7)
 * ------------------------------------------------------------------------ */

export type GradeSheetShapeComponent = {
  id: string;
  periodId?: string | null;
  label?: string | null;
  shortCode?: string | null;
};

/**
 * The calendar is the source of truth: derive the assessment columns from the
 * shape's components instead of keeping a competing setting.
 * Multiple components -> MULTIPLE (capped); one/none -> SINGLE.
 */
export function deriveGradeSheetPeriodSettings(
  components: GradeSheetShapeComponent[]
): GradeSheetPeriodSettings {
  const ids = [
    ...new Set(
      (components || [])
        .map((component) => String(component?.id || "").trim())
        .filter(Boolean)
    ),
  ].slice(0, MAX_ASSESSMENTS);
  return ids.length > 1
    ? { mode: "MULTIPLE", assessmentIds: ids }
    : DEFAULT_GRADE_SHEET_PERIOD_SETTINGS;
}

export type GradeSheetCalendarLike =
  | {
      patternType?: string | null;
      periods?: Array<{
        id: string;
        label?: string;
        shortCode?: string;
        orderIndex?: number;
        periodNumber?: number;
        examComponents?: Array<{
          id: string;
          label?: string;
          shortCode?: string;
          componentType?: string;
        }>;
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
      // The column is the assessment's own name ("Midterm"). The term is
      // printed once in the sheet masthead, never repeated in every header.
      const label = String(
        component.label || component.shortCode || period.label || "Assessment"
      ).trim();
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

/** Calendar assessment ids in the shape's display order. */
function orderedAssessmentIds(
  calendar: GradeSheetCalendarLike,
  shape?: AcademicShape | null
): string[] {
  const periods = calendar?.periods || [];
  const ordered = shape?.periods?.length
    ? [...periods].sort((a, b) => {
        const ai = shape.periods.findIndex((period) => period.id === a.id);
        const bi = shape.periods.findIndex((period) => period.id === b.id);
        return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
      })
    : periods;
  const ids: string[] = [];
  for (const period of ordered) {
    for (const component of period.examComponents || []) {
      if (component.id && !ids.includes(component.id)) ids.push(component.id);
    }
  }
  return ids;
}

export type GradeSheetAssessmentWarning = {
  code: "STALE_ASSESSMENT_ID" | "NO_ASSESSMENT" | "ASSESSMENT_CAP";
  message: string;
  ids?: string[];
};

export type GradeSheetAssessmentPlan = {
  assessments: GradeSheetAssessment[];
  warnings: GradeSheetAssessmentWarning[];
};

/**
 * Decide which assessment columns a sheet shows and report why.
 * - SINGLE: only the assessment being viewed.
 * - MULTIPLE: the configured assessments, plus the current one if missing
 *   (so the sheet being viewed is never empty).
 * - Stored ids that no longer exist in the shape are honoured for one release
 *   with a STALE_ASSESSMENT_ID deprecation warning (Phase 7).
 */
export function resolveGradeSheetAssessmentPlan(opts: {
  settings: GradeSheetPeriodSettings;
  calendar?: GradeSheetCalendarLike;
  shape?: AcademicShape | null;
  currentAssessmentId?: string | null;
  grades: GradeSheetGradeRef[];
  /**
   * Append the assessment being viewed so a single sheet is never empty.
   * Bulk generation turns this off for an explicit MULTIPLE selection so the
   * school's choice is printed exactly.
   */
  includeCurrent?: boolean;
}): GradeSheetAssessmentPlan {
  const { settings, calendar, shape, currentAssessmentId, grades } = opts;
  const includeCurrent = opts.includeCurrent !== false;
  const warnings: GradeSheetAssessmentWarning[] = [];

  // Order derived lists by the shape's period order. An explicit stored list
  // keeps its own order (it is the school's choice), with unknown ids at the end.
  const knownOrder = orderedAssessmentIds(calendar, shape);
  const gradeIds = [...new Set(grades.map(gradeAssessmentKey))];
  const knownAny = new Set([...knownOrder, ...gradeIds]);

  const ids: string[] = [];
  if (settings.mode === "MULTIPLE" && settings.assessmentIds.length) {
    ids.push(...settings.assessmentIds);
  }
  if (includeCurrent && currentAssessmentId && !ids.includes(currentAssessmentId)) {
    // Only print a current assessment that can be labelled. A raw exam id is
    // not a calendar component and would render the "Assessment" placeholder.
    if (knownAny.has(currentAssessmentId) || knownAny.size === 0) {
      if (ids.length) ids.push(currentAssessmentId);
      else ids.unshift(currentAssessmentId);
    }
  }
  if (!ids.length) {
    // The calendar is the school's active assessment list: prefer all of its
    // components over the marks of one learner.
    const fallback = knownOrder.length ? knownOrder : gradeIds;
    for (const id of fallback) {
      if (!ids.includes(id)) ids.push(id);
    }
  }

  const orderOf = (id: string) => {
    const index = knownOrder.indexOf(id);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  if (!(settings.mode === "MULTIPLE" && settings.assessmentIds.length)) {
    ids.sort((a, b) => orderOf(a) - orderOf(b));
  }

  if (settings.mode === "MULTIPLE" && knownOrder.length) {
    const known = new Set(knownOrder);
    const stale = settings.assessmentIds.filter((id) => !known.has(id));
    if (stale.length) {
      warnings.push({
        code: "STALE_ASSESSMENT_ID",
        ids: stale,
        message:
          "Some stored grade sheet assessments are not part of this academic year; they are shown for one release and will be dropped. Re-save the settings to migrate.",
      });
    }
  }

  let capped = ids.slice(0, MAX_ASSESSMENTS);
  if (ids.length > MAX_ASSESSMENTS) {
    // Prefer assessments that still exist in this year's shape so stale
    // stored ids cannot crowd out real ones; keep the original order.
    const staleSet = new Set(
      settings.mode === "MULTIPLE"
        ? settings.assessmentIds.filter((id) => !knownOrder.includes(id))
        : []
    );
    const chosen = new Set(
      [...ids]
        .sort(
          (a, b) => Number(staleSet.has(a)) - Number(staleSet.has(b))
        )
        .slice(0, MAX_ASSESSMENTS)
    );
    capped = ids.filter((id) => chosen.has(id));
    warnings.push({
      code: "ASSESSMENT_CAP",
      ids: ids.filter((id) => !chosen.has(id)),
      message: `Only ${MAX_ASSESSMENTS} assessment columns fit on a grade sheet; extra assessments were hidden.`,
    });
  }
  // Never drop the assessment being viewed when the list is full.
  if (
    includeCurrent &&
    currentAssessmentId &&
    ids.includes(currentAssessmentId) &&
    !capped.includes(currentAssessmentId) &&
    capped.length
  ) {
    capped[capped.length - 1] = currentAssessmentId;
  }

  if (!capped.length) {
    warnings.push({
      code: "NO_ASSESSMENT",
      message: "No assessment is configured for this grade sheet.",
    });
  }

  return {
    assessments: capped.map(
      (id) =>
        fromCalendar(calendar, id) ||
        fromGrades(grades, id) || {
          id,
          label: "Assessment",
          shortLabel: "ASMT",
        }
    ),
    warnings,
  };
}

/** Back-compat wrapper: the assessment list without the warnings. */
export function resolveGradeSheetAssessments(
  opts: Parameters<typeof resolveGradeSheetAssessmentPlan>[0]
): GradeSheetAssessment[] {
  return resolveGradeSheetAssessmentPlan(opts).assessments;
}
