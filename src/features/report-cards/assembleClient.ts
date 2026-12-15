import { letterFromScore, legendGradeColors, scaleFromScore, pickLegendScales } from "../../lib/gradeLegend";
import {
  LIBERIA_EXAM_COLUMNS,
  LIBERIA_FAILING_THRESHOLD,
  LIBERIA_PERIOD_COLUMNS,
  LIBERIA_SENIOR_HIGH_SCALES,
  matchLiberiaColumnKey,
} from "./liberiaLegend";
import { IPREP_LEGEND_SCALES } from "./iprepLegend";
import { isIprepProgressTemplate } from "./iprepTemplates";
import { IPREP_TERM_COLUMNS, matchIprepTermKey } from "./iprepTermColumns";
import { getReportCardTemplateDef, resolveReportCardTemplateKey } from "./registry";
import type { AcademicShape } from "../academics-shared/calendar/academicShape";
import type {
  AssembleReportCardInput,
  ReportCardColumn,
  ReportCardPayload,
  ReportCardSubjectRow,
} from "./types";
import {
  canonicalSubjectName,
  reportGradeLabel,
} from "../academics-shared/gradeSubjectLabels";

const SEM1_KEYS = ["SEM1_P1", "SEM1_P2", "SEM1_P3", "SEM1_EX"] as const;
const SEM2_KEYS = ["SEM2_P4", "SEM2_P5", "SEM2_P6", "SEM2_EX"] as const;

function avg(nums: number[]): number | null {
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

/**
 * Normalize a grade to a 0–100 percentage before it is shown/weighted.
 * `score` is stored in the column's points, which may be out of 10/25/50.
 */
function gradePercent(g: any): number | null {
  const score = typeof g?.score === "number" ? g.score : null;
  if (score == null || Number.isNaN(score)) return null;
  const stored = typeof g?.scorePercent === "number" ? g.scorePercent : null;
  if (stored != null && Number.isFinite(stored)) return Math.round(stored * 10) / 10;
  const max = typeof g?.maxScore === "number" ? g.maxScore : null;
  if (max && max > 0) return Math.round((score / max) * 1000) / 10;
  // Legacy rows were entered directly as percentages.
  return score;
}

function scoresFromKeys(
  cells: ReportCardSubjectRow["cells"],
  keys: readonly string[]
): number[] {
  return keys
    .map((k) => cells[k]?.score)
    .filter((s): s is number => typeof s === "number");
}

/* --------------------------------------------------------------------------
 * Shape-driven columns (Phase 4)
 * ------------------------------------------------------------------------ */

function normalizeToken(value?: string | null): string {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

/** Period columns for the real shape; labels are school-authored. */
export function shapeReportColumns(shape: AcademicShape): ReportCardColumn[] {
  const columns: ReportCardColumn[] = [];
  shape.periods.forEach((period, index) => {
    const group = shape.groups.find((item) => item.periodIds.includes(period.id));
    const groupIndex = group ? group.index : 0;
    const groupKey =
      shape.kind === "SEMESTER" && group ? `SEM${groupIndex + 1}` : undefined;
    const key =
      shape.kind === "SEMESTER"
        ? `SEM${groupIndex + 1}_P${index + 1}`
        : shape.kind === "TERM"
          ? `T${index + 1}`
          : `P${index + 1}`;
    columns.push({
      key,
      label: period.shortLabel || period.label || `Period ${index + 1}`,
      groupKey,
      groupLabel: group?.label,
      periodId: period.id,
    });
  });
  return columns;
}

/** Component id -> period id, from the calendar payload. */
function componentPeriodMap(
  input: AssembleReportCardInput,
  warn: (code: string, message: string) => void
): Map<string, string> {
  const map = new Map<string, string>();
  for (const period of input.calendar?.periods || []) {
    if (!period.id) continue;
    for (const component of period.examComponents || []) {
      if (!component.id) continue;
      if (map.has(component.id)) {
        warn(
          "DUPLICATE_COMPONENT_ID",
          `Assessment id ${component.id} appears in more than one period; only the last period receives its marks.`
        );
        map.set(component.id, period.id);
      } else {
        map.set(component.id, period.id);
      }
    }
  }
  return map;
}

/**
 * Legacy alias fallback: map a short code / label onto a shape period.
 * Only an exact normalized match counts; two matches stay ambiguous.
 */
function matchShapePeriodAlias(
  shape: AcademicShape,
  columns: ReportCardColumn[],
  codeOrLabel?: string | null
): { column?: ReportCardColumn; ambiguous?: string[] } {
  const token = normalizeToken(codeOrLabel);
  if (!token) return {};
  const matches = shape.periods.filter((period) => {
    const tokens = [period.shortLabel, period.label, `P${period.number}`]
      .map(normalizeToken)
      .filter(Boolean);
    return tokens.includes(token);
  });
  if (matches.length === 1) {
    const column = columns.find((item) => item.periodId === matches[0].id);
    return column ? { column } : {};
  }
  if (matches.length > 1) return { ambiguous: matches.map((period) => period.id) };
  return {};
}

/** Progress-report title from grade label (matches filled class PDF style). */
export function liberianProgressReportTitle(gradeLabel?: string | null, fallback?: string): string {
  const g = (gradeLabel || "").trim();
  if (!g) return fallback || "PROGRESS REPORT CARD";
  const lower = g.toLowerCase();
  if (lower.startsWith("k") || lower.includes("kinderg")) {
    return "KINDERGARTEN PROGRESS REPORT CARD";
  }
  if (/\b(1|2|3|4|5|6)(st|nd|rd|th)?\b/i.test(g) || /elem|primary/i.test(g)) {
    return "ELEMENTARY PROGRESS REPORT CARD";
  }
  if (/junior|jhs|7|8|9/i.test(g)) {
    return "JUNIOR HIGH PROGRESS REPORT CARD";
  }
  if (/senior|shs|10|11|12/i.test(g)) {
    return "SENIOR HIGH PROGRESS REPORT CARD";
  }
  return `${g.toUpperCase()} PROGRESS REPORT CARD`;
}

/**
 * Client-side Liberian (and INTL fallback) payload from released grades.
 * Prefer Academic assembly API when Phase 2 lands; keep this for SPA + tests.
 *
 * With a shape, period columns come from the real calendar and grades map by
 * component id (then an exact legacy alias). Without one, the historic
 * quarter/term columns are kept unchanged.
 */
export function assembleReportCardPayload(input: AssembleReportCardInput): ReportCardPayload {
  const templateKey = resolveReportCardTemplateKey(input.templateKey);
  const def = getReportCardTemplateDef(templateKey);
  const useLiberia = def.region === "LR";
  const useIprepTerms = isIprepProgressTemplate(templateKey);
  const shape = input.shape?.periods.length ? input.shape : null;
  const warnings: Array<{ code: string; message: string }> = [];
  const warn = (code: string, message: string) => {
    if (!warnings.some((item) => item.code === code && item.message === message)) {
      warnings.push({ code, message });
    }
  };
  if (shape) {
    for (const warning of shape.warnings) warn(warning.code, warning.message);
  }

  const legends =
    input.gradeLegends && input.gradeLegends.length > 0
      ? input.gradeLegends
      : useLiberia
        ? [{ category: "CLASS", scales: LIBERIA_SENIOR_HIGH_SCALES }]
        : useIprepTerms
          ? [{ category: "CLASS", scales: IPREP_LEGEND_SCALES }]
          : null;

  const periodCols: ReportCardColumn[] = LIBERIA_PERIOD_COLUMNS.map((c) => ({
    key: c.key,
    label: c.label,
    roman: c.roman,
  }));
  const examCols: ReportCardColumn[] = LIBERIA_EXAM_COLUMNS.map((c) => ({
    key: c.key,
    label: c.label,
  }));
  const legacyColumns: ReportCardColumn[] = useLiberia
    ? [...periodCols, ...examCols]
    : useIprepTerms
      ? IPREP_TERM_COLUMNS.map((c) => ({ key: c.key, label: c.label }))
      : [{ key: "SCORE", label: "Mark" }];
  const columns: ReportCardColumn[] = shape
    ? shapeReportColumns(shape)
    : legacyColumns;

  const bySubject = new Map<string, ReportCardSubjectRow>();
  const componentToPeriod = shape
    ? componentPeriodMap(input, warn)
    : new Map<string, string>();
  const columnByPeriod = new Map(
    columns
      .filter((column) => column.periodId)
      .map((column) => [column.periodId as string, column.key])
  );
  // A period column can receive several component marks (e.g. CA + exam):
  // collect them and write the period mean instead of letting the last win.
  const shapeCells = new Map<
    string,
    {
      row: ReportCardSubjectRow;
      colKey: string;
      scores: number[];
      incomplete: boolean;
    }
  >();

  for (const g of input.grades) {
    const subjectId = g.subjectId || g.subject?.id || g.subject?.code || g.id;
    const name = canonicalSubjectName(g.subject?.name) || "Subject";
    const code = g.subject?.code || "";
    if (!bySubject.has(subjectId)) {
      bySubject.set(subjectId, {
        subjectId,
        name,
        code,
        cells: Object.fromEntries(columns.map((c) => [c.key, { score: null, letter: null }])),
        sem1Avg: null,
        sem2Avg: null,
        yearlyAvg: null,
        average: null,
        letter: null,
        remark: null,
      });
    }
    const row = bySubject.get(subjectId)!;
    const incomplete = Boolean((g as any).isIncomplete);
    const score = gradePercent(g);
    if (score == null && !incomplete) continue;

    if (shape) {
      const componentId = g.examComponent?.id || g.examComponentId || null;
      const periodId = componentId ? componentToPeriod.get(componentId) : null;
      let colKey = periodId ? columnByPeriod.get(periodId) : null;
      if (!colKey) {
        const alias = matchShapePeriodAlias(
          shape,
          columns,
          g.examComponent?.shortCode || g.examComponent?.label
        );
        if (alias.column) {
          colKey = alias.column.key;
          warn(
            "LEGACY_ALIAS",
            `"${g.examComponent?.shortCode || g.examComponent?.label}" matched a period by legacy alias instead of a component id.`
          );
        } else if (alias.ambiguous) {
          warn(
            "AMBIGUOUS_COLUMN",
            `"${g.examComponent?.shortCode || g.examComponent?.label}" matches ${alias.ambiguous.length} periods; it was not assigned.`
          );
        }
      }
      if (colKey && row.cells[colKey]) {
        const bucketKey = `${subjectId}|${colKey}`;
        const bucket = shapeCells.get(bucketKey) || {
          row,
          colKey,
          scores: [],
          incomplete: false,
        };
        if (incomplete) bucket.incomplete = true;
        else if (score != null) bucket.scores.push(score);
        shapeCells.set(bucketKey, bucket);
      } else {
        warn(
          "UNMAPPED_GRADE",
          `A ${name} mark (${g.examComponent?.label || g.examComponent?.shortCode || g.id}) does not match any period column.`
        );
      }
    } else if (useLiberia) {
      const colKey =
        matchLiberiaColumnKey(g.examComponent?.shortCode) ||
        matchLiberiaColumnKey(g.examComponent?.label) ||
        null;
      if (colKey && row.cells[colKey]) {
        row.cells[colKey] = {
          score: incomplete ? null : score,
          letter: incomplete ? "I" : score != null ? letterFromScore(score, legends) : null,
          incomplete,
        };
        warn(
          "LEGACY_ALIAS",
          `"${g.examComponent?.shortCode || g.examComponent?.label}" matched the legacy Liberian column ${colKey}; configure an academic shape to map by component id.`
        );
      } else if (!g.examComponent) {
        const empty = periodCols.find((c) => row.cells[c.key]?.score == null && !row.cells[c.key]?.incomplete);
        const target = empty?.key || "SEM1_EX";
        if (row.cells[target]?.score == null && !row.cells[target]?.incomplete) {
          row.cells[target] = {
            score: incomplete ? null : score,
            letter: incomplete ? "I" : score != null ? letterFromScore(score, legends) : null,
            incomplete,
          };
          warn(
            "LEGACY_ALIAS",
            "A mark without an exam component was placed in the first empty period column."
          );
        }
      }
    } else if (useIprepTerms) {
      const colKey =
        matchIprepTermKey(g.examComponent?.shortCode) ||
        matchIprepTermKey(g.examComponent?.label) ||
        IPREP_TERM_COLUMNS.find((c) => row.cells[c.key]?.score == null && !row.cells[c.key]?.incomplete)?.key ||
        "T1";
      if (row.cells[colKey]) {
        row.cells[colKey] = {
          score: incomplete ? null : score,
          letter: incomplete ? "INC" : score != null ? letterFromScore(score, legends) : null,
          incomplete,
        };
        warn(
          "LEGACY_ALIAS",
          `"${g.examComponent?.shortCode || g.examComponent?.label}" matched the legacy term column ${colKey}; configure an academic shape to map by component id.`
        );
      }
    } else {
      row.cells.SCORE = {
        score: incomplete ? null : score,
        letter: incomplete ? "I" : score != null ? letterFromScore(score, legends) : null,
        incomplete,
      };
    }
  }

  for (const bucket of shapeCells.values()) {
    const value = avg(bucket.scores);
    bucket.row.cells[bucket.colKey] = {
      score: bucket.incomplete ? null : value,
      letter: bucket.incomplete
        ? "I"
        : value != null
          ? letterFromScore(value, legends)
          : null,
      incomplete: bucket.incomplete,
    };
  }

  const subjects = Array.from(bySubject.values()).map((row) => {
    // Averages follow the columns actually printed, not a hard-coded
    // SEM1/SEM2 key list: one average per reporting group, then the year.
    const groupKeys = Array.from(
      new Set(
        columns
          .map((column) => column.groupKey)
          .filter((key): key is string => Boolean(key))
      )
    );
    const groupAvgs = groupKeys.length
      ? groupKeys.map((groupKey) =>
          avg(
            scoresFromKeys(
              row.cells,
              columns.filter((column) => column.groupKey === groupKey).map((c) => c.key)
            )
          )
        )
      : [
          avg(scoresFromKeys(row.cells, SEM1_KEYS)),
          avg(scoresFromKeys(row.cells, SEM2_KEYS)),
        ].filter((value): value is number => typeof value === "number");
    const allScores = Object.values(row.cells)
      .map((cell) => cell.score)
      .filter((score): score is number => typeof score === "number");
    const sem1Avg = groupAvgs[0] ?? null;
    const sem2Avg = groupAvgs[1] ?? null;
    const yearlyAvg = avg(groupAvgs) ?? avg(allScores);
    const average = useLiberia
      ? yearlyAvg ?? sem1Avg ?? sem2Avg
      : yearlyAvg ?? avg(allScores);
    const scale = average != null ? scaleFromScore(average, legends) : null;
    return {
      ...row,
      sem1Avg,
      sem2Avg,
      yearlyAvg,
      average,
      letter: scale?.gradeLetter ?? null,
      remark: scale?.remark ?? null,
    };
  });

  const overallAverage = avg(
    subjects
      .map((s) => (useLiberia ? s.yearlyAvg ?? s.average : s.average))
      .filter((a): a is number => typeof a === "number")
  );
  const legendScales = pickLegendScales(legends);
  const gpaScales = legendScales;
  let gpa: number | null = null;
  if (overallAverage != null) {
    const scale = gpaScales.find(
      (s) => overallAverage >= s.minScore && overallAverage <= s.maxScore
    );
    gpa = scale?.gpaPoints ?? null;
  }

  const classLabel =
    input.student.classLabel ||
    input.grades.find((g) => g.classroom?.name)?.classroom?.name ||
    "—";
  const gradeLevelLabel = reportGradeLabel(input.student.gradeLevelLabel, classLabel);
  if (!input.school.name) {
    warn(
      "MISSING_SCHOOL_NAME",
      "The school has no name configured; the document prints a dash."
    );
  }

  return {
    school: {
      ...input.school,
      name: input.school.name || "—",
    },
    student: {
      ...input.student,
      classLabel,
      gradeLevelLabel,
    },
    academicYear: {
      id: "CURRENT",
      label: input.academicYearLabel || new Date().getFullYear().toString(),
    },
    calendar: {
      patternType: shape?.patternType || input.patternType || (useLiberia ? "SEMESTER" : "ANY"),
      periods: shape
        ? shape.periods.map((period) => ({
            id: period.id,
            label: period.label,
            shortCode: period.shortLabel || period.label,
            orderIndex: period.orderIndex,
          }))
        : [],
    },
    columns,
    subjects,
    legend: legendScales.map((s) => ({
      letter: s.gradeLetter,
      min: s.minScore,
      max: s.maxScore,
      detail: s.remark || undefined,
      gpa: s.gpaPoints ?? undefined,
    })),
    aggregates: {
      overallAverage,
      gpa,
      classPosition: null,
      attendanceRate: null,
    },
    promotion: null,
    gradeColors: legendGradeColors(legends),
    templateKey,
    generatedAt: new Date().toISOString(),
    warnings,
  };
}

export function liberianScoreTone(score: number | null | undefined): "pass" | "fail" | "empty" {
  if (score == null || Number.isNaN(score)) return "empty";
  return score < LIBERIA_FAILING_THRESHOLD ? "fail" : "pass";
}
