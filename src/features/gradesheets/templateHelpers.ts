import type {
  GradeSheetAssessment,
  GradeSheetData,
  GradeSheetLegendBand,
  GradeSheetSubject,
} from "./types";
import { fmtNum } from "./assembleGradeSheet";
import { gradeSheetDensityClass } from "./density";
import { DEFAULT_GRADE_COLORS, DEFAULT_PASS_THRESHOLD } from "../../lib/gradeLegend";

export const DASH = "—";

/** True when a string carries real content (not empty, not a placeholder). */
export const has = (value?: string | null): value is string => {
  const text = value?.trim();
  if (!text || text === DASH) return false;
  const lower = text.toLowerCase();
  return lower !== "nan" && lower !== "undefined" && lower !== "null";
};

/** Finite number guard: missing, NaN, and Infinity are all "no value". */
export const isNum = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Density tiers shared by the new templates:
 * dense (10+ subjects), wide (5+ assessment columns), ultra (capacity tier:
 * 20+ subjects, or a long list combined with a wide table).
 */
export function sheetDensityClass(subjectCount: number, assessmentCount: number): string {
  const dense = subjectCount >= 10;
  const wide = dense && assessmentCount >= 5;
  const ultra = subjectCount >= 20 || (subjectCount >= 14 && assessmentCount >= 5);
  return [
    gradeSheetDensityClass(subjectCount),
    wide ? "gs-wide" : "",
    ultra ? "gs-ultra" : "",
  ].filter(Boolean).join(" ");
}

export function bandFor(
  score: number | null | undefined,
  legend: GradeSheetLegendBand[],
): GradeSheetLegendBand | undefined {
  if (!isNum(score)) return undefined;
  // Same rule as assembly: exact band first, then the rounded score.
  return (
    legend.find((band) => score >= band.min && score <= band.max) ??
    legend.find((band) => Math.round(score) >= band.min && Math.round(score) <= band.max)
  );
}

/** Assessment columns (max 6). Falls back to gradebook columns when none exist. */
export function resolveAssessments(data: GradeSheetData): GradeSheetAssessment[] {
  const list: GradeSheetAssessment[] = data.assessments?.length
    ? data.assessments
    : (data.columns || []).map((column) => ({
        id: column.code,
        label: column.name || column.code,
        shortLabel: column.code,
      }));
  // Every planned column prints, even when one learner has no mark yet: the
  // sheet must show all active assessments (Midterm AND Finals), with a dash
  // for a missing score, instead of silently dropping a column.
  return list.slice(0, 6);
}

export function assessmentScore(
  subject: GradeSheetSubject,
  assessmentId: string,
): number | null {
  const fromTotals = subject.assessmentTotals?.[assessmentId];
  if (fromTotals !== undefined) return isNum(fromTotals) ? fromTotals : null;
  const fromScores = subject.scores?.[assessmentId];
  return isNum(fromScores) ? fromScores : null;
}

/** Unique term labels of the printed assessment columns, in calendar order. */
export function assessmentPeriodLabels(
  assessments: GradeSheetAssessment[],
): string[] {
  return [
    ...new Set(
      assessments
        .map((assessment) => (assessment.periodLabel || "").trim())
        .filter((label) => has(label)),
    ),
  ];
}

/**
 * The year span inside a label: "2025-2026 Term Plan" -> "2025-2026".
 * Falls back to the original text when no year is present.
 */
export function academicYearSpan(label: string): string {
  const text = (label || "").trim();
  if (!text || text === DASH) return text;
  const span = text.match(/(\d{4})\s*[\/\-–]\s*(\d{4})/);
  if (span) return `${span[1]}-${span[2]}`;
  const single = text.match(/\b(\d{4})\b/);
  return single ? single[1] : text;
}

/**
 * "2025-2026 Term Plan" -> "2025-2026 Academic Year".
 * The masthead names the academic year, never the calendar's internal plan
 * name; a bare year span gets the same suffix.
 */
export function academicYearTitle(label: string): string {
  const text = (label || "").trim();
  if (!text || text === DASH) return text;
  const span = academicYearSpan(text);
  // No year found: keep the original wording rather than inventing one.
  if (!/\d{4}/.test(span)) return text;
  return `${span} Academic Year`;
}

/** Prefer `total`; otherwise a weighted average over graded columns only. */
export function subjectTotal(
  subject: GradeSheetSubject,
  columns: GradeSheetData["columns"],
): number | null {
  if (isNum(subject.total)) return subject.total;
  let weight = 0;
  let sum = 0;
  for (const column of columns) {
    const value = subject.scores?.[column.code];
    if (isNum(value) && isNum(column.weightPct)) {
      sum += value * column.weightPct;
      weight += column.weightPct;
    }
  }
  return weight > 0 ? sum / weight : null;
}

export interface PreparedRow {
  subject: GradeSheetSubject;
  total: number | null;
  scores: (number | null)[];
  letter: string | null;
  remark: string | null;
  position: number | null;
}

export interface Kpi {
  key: string;
  label: string;
  value: string;
  sub?: string;
}

export interface PreparedSheet {
  assessments: GradeSheetAssessment[];
  /** Per-assessment average across subjects, aligned with `assessments`. */
  assessmentAverages: (number | null)[];
  legend: GradeSheetLegendBand[];
  rows: PreparedRow[];
  hasPosition: boolean;
  hasRemark: boolean;
  average: number | null;
  overallGrade: string | null;
  /** Legend remark for the overall average (footer summary row). */
  overallRemark: string | null;
  kpis: Kpi[];
  abbreviations: GradeSheetAssessment[];
  learnerId: string;
  periodTitle: string;
  yearLabel: string;
  educatorRemark: string | null;
  principalRemark: string | null;
  passThreshold: number;
  toneFor: (score: number | null) => string | undefined;
}

export function prepareSheet(data: GradeSheetData): PreparedSheet {
  const { summary, legend, subjects, columns, gradeColors, passThreshold } = data;
  const assessments = resolveAssessments(data);
  // The masthead names the term(s), never the assessment being printed.
  const periodLabels = assessmentPeriodLabels(assessments);
  // Ignore malformed bands: they can never match a score and would print "NaN".
  const sortedLegend = legend
    .filter((band) => isNum(band.min) && isNum(band.max))
    .sort((a, b) => b.min - a.min);
  const threshold = isNum(passThreshold) ? passThreshold : DEFAULT_PASS_THRESHOLD;
  const colors = gradeColors ?? DEFAULT_GRADE_COLORS;

  const rows: PreparedRow[] = subjects.map((subject) => {
    const total = subjectTotal(subject, columns);
    const band = bandFor(total, sortedLegend);
    return {
      subject,
      total,
      // Defensive: never index an assessment that is not in the list.
      scores: assessments.map((a) => assessmentScore(subject, a.id)),
      letter: has(subject.letter)
        ? subject.letter
        : has(band?.letter)
          ? band.letter
          : has(subject.grade)
            ? subject.grade
            : null,
      remark: has(subject.remark) ? subject.remark : has(band?.remark) ? band.remark : null,
      position: isNum(subject.position) ? subject.position : null,
    };
  });

  // Per-assessment averages across subjects: same rule as the overall average,
  // only real marks count, so a missing mark never drags a column down.
  const assessmentAverages = assessments.map((_, index) => {
    const marks = rows
      .map((row) => row.scores[index])
      .filter((value): value is number => isNum(value));
    if (!marks.length) return null;
    return (
      Math.round(
        (marks.reduce((sum, value) => sum + value, 0) / marks.length) * 10
      ) / 10
    );
  });

  const rawAverage = summary.average ?? summary.percentage ?? null;
  const average = isNum(rawAverage) ? rawAverage : null;
  const overallBand = bandFor(average, sortedLegend);
  const overallGrade = has(summary.overallGrade)
    ? summary.overallGrade
    : (overallBand?.letter ?? null);
  // The legend's remark for the overall average, printed in the footer.
  const overallRemark = overallBand?.remark?.trim() || null;

  // Position: only when a real rank exists (or a meaningful label).
  let positionText: string | null = null;
  if (has(summary.rankLabel)) positionText = summary.rankLabel;
  else if (isNum(summary.rank))
    positionText = `${summary.rank}${isNum(summary.classSize) ? ` of ${summary.classSize}` : ""}`;

  const kpis: Kpi[] = [
    {
      key: "average",
      label: "Overall average",
      value: average == null ? DASH : `${fmtNum(average)}%`,
    },
    { key: "grade", label: "Overall grade", value: overallGrade ?? DASH },
  ];
  if (positionText) kpis.push({ key: "position", label: "Rank in class", value: positionText });
  if (isNum(summary.gpa)) kpis.push({ key: "gpa", label: "GPA", value: fmtNum(summary.gpa) });

  const att = data.attendance;
  const attPct = isNum(att?.percentage) ? att.percentage : null;
  const attPresent = isNum(att?.present) ? att.present : null;
  const attTotal = isNum(att?.total) ? att.total : null;
  if (attPct != null || (attPresent != null && attTotal != null)) {
    const days =
      attPresent != null && attTotal != null ? `${attPresent} of ${attTotal} days` : undefined;
    kpis.push({
      key: "attendance",
      label: "Attendance",
      value: attPct != null ? `${fmtNum(attPct)}%` : (days as string),
      sub: attPct != null ? days : undefined,
    });
  }
  if (has(summary.conduct)) kpis.push({ key: "conduct", label: "Conduct", value: summary.conduct });
  if (has(summary.promotionStatus))
    kpis.push({ key: "promotion", label: "Promotion", value: summary.promotionStatus });

  const educator = data.remarks.educator || data.remarks.teacher || null;

  return {
    assessments,
    assessmentAverages,
    legend: sortedLegend,
    rows,
    hasPosition: rows.some((r) => r.position != null),
    hasRemark: rows.some((r) => has(r.remark)) || has(overallRemark),
    average,
    overallGrade,
    overallRemark,
    kpis,
    abbreviations: assessments.filter((a) => has(a.shortLabel) && a.shortLabel !== a.label),
    learnerId: has(data.student.admissionNo)
      ? data.student.admissionNo
      : has(data.student.id)
        ? data.student.id
        : DASH,
    periodTitle: periodLabels.length
      ? periodLabels.join(" · ")
      : data.term.periodLabel || data.term.examName || data.term.label || DASH,
    yearLabel: data.term.schoolYear || data.term.academicYear || DASH,
    educatorRemark: has(educator) ? educator : null,
    principalRemark: has(data.remarks.principal) ? data.remarks.principal : null,
    passThreshold: threshold,
    toneFor: (score) =>
      !isNum(score) ? undefined : score < threshold ? colors.fail : colors.pass,
  };
}
