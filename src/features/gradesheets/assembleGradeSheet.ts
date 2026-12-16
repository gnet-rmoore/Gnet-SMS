import { format } from "date-fns";
import { resolveGradebookCategories } from "../../lib/gradebookConfig";
import {
  computeAssessmentTotal,
  defaultMaxScoreForColumn,
  resolveEffectiveAssessmentStructure,
  scoreToPercent,
  type AssessmentStructureColumn,
} from "../../lib/assessmentStructure";
import {
  DEFAULT_PASS_THRESHOLD,
  legendGradeColors,
  letterFromScore,
  passThresholdFromScales,
  pickLegendScales,
  type GradeLegendLike,
} from "../../lib/gradeLegend";
import type { GradeSheetData, GradeSheetSubject, GradeSheetColumn, GradeSheetLegendBand, GradeSheetAssessment, GradeSheetWarning } from "./types";
import {
  canonicalSubjectName,
  reportGradeLabel,
} from "../academics-shared/gradeSubjectLabels";
import {
  deriveGradebookColumnRole,
  type ColumnRole,
} from "../academics-shared/documentTemplates/columnRoles";
import type { AcademicShape } from "../academics-shared/calendar/academicShape";
import { resolveGradeSheetAssessmentPlan, deriveGradeSheetPeriodSettings, parseGradeSheetPeriodSettings, type GradeSheetPeriodSettings } from "./assessments";


export type AssembleGradeEntry = {
  score: number | null | undefined;
  structureColumnId?: string | null;
  examComponentId?: string | null;
  subject: { id?: string; name: string; code: string };
  classroom?: { name?: string } | null;
  exam?: { id?: string; title?: string; startDate?: string } | null;
  examComponent?: {
    shortCode?: string | null;
    componentType?: string | null;
    label?: string | null;
    gradebookStructure?: string | null;
    gradebookStructureCustom?: boolean | null;
  } | null;
};

export type AssembleGradeSheetInput = {
  studentName: string;
  examTitle: string;
  examDate: string;
  grades: AssembleGradeEntry[];
  /** Assessment columns to show (totals only). Derived from grades when absent. */
  assessments?: GradeSheetAssessment[];
  /**
   * Gradebook totals shipped by the academic service, keyed by exact identity:
   * `[assessmentId][subjectId]`. When present they are printed verbatim; the
   * sheet never re-derives a different number for the same marks.
   */
  gradebookTotals?: Record<string, Record<string, number | null>> | null;
  school: {
    name?: string | null;
    address?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    logoUrl?: string | null;
    motto?: string | null;
    gradebookConfig?: string | null;
    streamEnforcement?: boolean;
    /** 0–100 transparency percent for the logo watermark (null = default). */
    gradeSheetWatermarkOpacity?: number | null;
    /** 10–100 width percent for the logo watermark (null = default). */
    gradeSheetWatermarkSize?: number | null;
  } | null;
  /** Overrides the "Issued" date (defaults to the generation date). */
  issuedOn?: string | null;
  gradeLegends?: GradeLegendLike[] | null;
  /** ARTS | SCIENCE - the viewed student's stream, when streams are enforced. */
  studentStream?: string | null;
  /** Resolved academic shape (semesters / terms / custom periods). */
  shape?: AcademicShape | null;
  /** Calendar periods (ordered by the shape) used to resolve assessments. */
  calendar?: {
    patternType?: string | null;
    periods?: Array<{
      id: string;
      label?: string;
      shortCode?: string;
      examComponents?: Array<{ id: string; label?: string; shortCode?: string; componentType?: string }>;
    }>;
  } | null;
  /** Stored assessment-column setting; reconciled against the shape. */
  periodSettings?: GradeSheetPeriodSettings | string | null;
  admissionNo?: string | null;
  classLabel?: string | null;
  section?: string | null;
  dob?: string | null;
  guardian?: string | null;
  academicYearLabel?: string | null;
  attendancePresent?: number | null;
  attendanceTotal?: number | null;
  classPosition?: string | null;
  classSize?: number | null;
  gpa?: number | null;
  teacherComment?: string | null;
  principalComment?: string | null;
  conduct?: string | null;
  promotionStatus?: string | null;
  nextTermStart?: string | null;
  signatures?: GradeSheetData["signatures"];
};

function crestFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SC";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}
function dash(v: string | null | undefined): string {
  const t = (v || "").trim();
  return t || "—";
}
function formatIssueDate(iso: string): string {
  try { return format(new Date(iso), "dd MMM yyyy"); } catch { return dash(iso); }
}

function bandFor(p: number | null, legend: GradeSheetLegendBand[]): GradeSheetLegendBand | undefined {
  if (p == null) return undefined;
  // Exact band first, then the rounded score so a decimal mark still lands in
  // the legend's integer ranges. One band feeds grade, GPA and remark together.
  return (
    legend.find((b) => p >= b.min && p <= b.max) ??
    legend.find((b) => Math.round(p) >= b.min && Math.round(p) <= b.max)
  );
}

function resolveStructureForComponent(
  comp: AssembleGradeEntry["examComponent"],
  schoolConfigRaw: string | null | undefined,
  stream: string | null | undefined
): AssessmentStructureColumn[] {
  return resolveEffectiveAssessmentStructure({
    componentStructureRaw: comp?.gradebookStructure,
    schoolGradebookConfigRaw: schoolConfigRaw,
    structureCustom: Boolean(comp?.gradebookStructureCustom),
    stream,
    componentType: comp?.componentType ?? null,
    componentShortCode: comp?.shortCode ?? null,
  }).columns;
}

const DEFAULT_COLUMNS: GradeSheetColumn[] = [
  { code: "CA", name: "Continuous Assessment", weightPct: 40 },
  { code: "EXAM", name: "Examination", weightPct: 60 },
];
/** Faint logo watermark used when the school never set its transparency. */
const DEFAULT_WATERMARK_OPACITY = 0.08;
/** Default watermark width, as a percent of the sheet. */
const DEFAULT_WATERMARK_SIZE = 72;
const DEFAULT_LEGEND: GradeSheetLegendBand[] = [
  { min: 90, max: 100, letter: "A", remark: "Excellent" },
  { min: 80, max: 89, letter: "B", remark: "Very good" },
  { min: 70, max: 79, letter: "C", remark: "Good" },
  { min: 60, max: 69, letter: "D", remark: "Satisfactory" },
  { min: 0, max: 59, letter: "F", remark: "Needs improvement" },
];

type LegacyEntry = {
  score: number;
  shortCode?: string;
  componentType?: string;
};

type AssessmentAcc = {
  byColumn: Record<string, number[]>;
  /**
   * Entries with no structureColumnId: scores are already percentages and must
   * keep their original column identity (CW/FIN/...) instead of being merged.
   */
  legacyEntries: LegacyEntry[];
  component?: AssembleGradeEntry["examComponent"];
};

type SubjectAcc = {
  name: string; code: string; classroomName: string;
  /** Exact subject identity - totals are matched by id, never by code. */
  subjectId?: string;
  byCol: Record<string, number[]>;
  byAssessment: Record<string, AssessmentAcc>;
};

function assessmentKey(g: AssembleGradeEntry): string {
  return g.examComponentId || g.exam?.id || "__exam__";
}

function deriveAssessments(grades: AssembleGradeEntry[]): GradeSheetAssessment[] {
  const out: GradeSheetAssessment[] = [];
  const seen = new Set<string>();
  for (const g of grades) {
    const id = assessmentKey(g);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = g.examComponent?.label || g.exam?.title || "Assessment";
    out.push({ id, label, shortLabel: label });
  }
  return out;
}

/**
 * Same weighting as `computeAssessmentTotal`, but entries without a structure
 * column are treated as an already-normalized percentage for their matching
 * column (by short code) instead of being divided by the column max score.
 */
function computeTotalWithLegacy(
  rawScores: Record<string, number | null>,
  columns: AssessmentStructureColumn[],
  legacyByColumn: Record<string, number[]>,
  legacyUnmapped: number[],
  examColumnId?: string
): number | null {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const col of columns) {
    if (col.isActive === false) continue;
    const w = Number(col.weightPct) || 0;
    if (w <= 0) continue;
    let pct: number | null = null;
    const raw = rawScores[col.id] as number | string | null | undefined;
    if (raw != null && raw !== "" && Number.isFinite(Number(raw))) {
      pct = scoreToPercent(Number(raw), defaultMaxScoreForColumn(col));
    } else {
      const legacy = legacyByColumn[col.id];
      if (legacy && legacy.length) pct = avg(legacy);
      else if (col.id === examColumnId && legacyUnmapped.length) pct = avg(legacyUnmapped);
    }
    if (pct == null) continue;
    pct = Math.min(100, Math.max(0, pct));
    weightedSum += pct * (w / 100);
    weightTotal += w;
  }
  if (weightTotal <= 0) return null;
  return Math.round((weightedSum / weightTotal) * 1000) / 10;
}

/**
 * Match a legacy entry to a structure column.
 *
 * Roles win (componentType first, then category), then an exact short code as
 * a last-resort legacy alias. Every fallback is reported, never silent.
 */
function matchLegacyColumn(
  structure: AssessmentStructureColumn[],
  entry: LegacyEntry
): { column?: AssessmentStructureColumn; warning?: GradeSheetWarning } {
  const comp = String(entry.shortCode || entry.componentType || "").toUpperCase();
  if (!comp) return {};
  const codeOf = (c: AssessmentStructureColumn) =>
    String(c.shortCode || c.code || "").toUpperCase();

  const roleOf = (c: AssessmentStructureColumn): ColumnRole | null =>
    deriveGradebookColumnRole({
      id: c.id,
      componentType: c.componentType,
      categoryName: c.label || c.name,
      shortCode: c.shortCode || c.code,
      label: c.label || c.name,
    }).role;

  const role = deriveGradebookColumnRole({
    id: comp,
    componentType: entry.componentType,
    shortCode: entry.shortCode,
  }).role;
  if (role) {
    const candidates = structure.filter((c) => roleOf(c) === role);
    if (candidates.length === 1) return { column: candidates[0] };
    if (candidates.length > 1) {
      const exact = structure.find((c) => codeOf(c) === comp);
      if (exact) {
        return {
          column: exact,
          warning: {
            code: "AMBIGUOUS_COLUMN",
            message: `${candidates.length} gradebook columns share the ${role} role; "${comp}" was matched by its legacy short code.`,
          },
        };
      }
      return {
        warning: {
          code: "AMBIGUOUS_COLUMN",
          message: `${candidates.length} gradebook columns share the ${role} role; "${comp}" was not assigned.`,
        },
      };
    }
  }

  // Legacy alias: exact short-code equality only, and always reported.
  const exact = structure.find((c) => codeOf(c) === comp);
  if (exact) {
    return {
      column: exact,
      warning: {
        code: "LEGACY_SHORT_CODE",
        message: `"${comp}" matched by legacy short code instead of a column role.`,
      },
    };
  }
  // Fuzzy only for multi-character codes to avoid "A" matching "CA".
  if (comp.length < 2) return {};
  const fuzzy = structure.find((c) => {
    const code = codeOf(c);
    return code.length >= 2 && (comp.includes(code) || code.includes(comp));
  });
  return fuzzy
    ? {
        column: fuzzy,
        warning: {
          code: "LEGACY_SHORT_CODE",
          message: `"${comp}" matched "${codeOf(fuzzy)}" by a fuzzy legacy alias.`,
        },
      }
    : {};
}

/** First configured score whose column derives the requested role. */
function scoreForRole(
  scores: Record<string, number | null>,
  columns: GradeSheetColumn[],
  role: ColumnRole
): number | null {
  for (const column of columns) {
    const derived = deriveGradebookColumnRole({
      id: column.code,
      shortCode: column.code,
      categoryName: column.name,
      label: column.name,
    }).role;
    if (derived !== role) continue;
    const value = scores[column.code];
    if (value != null) return value;
  }
  return null;
}

export function assembleGradeSheetData(input: AssembleGradeSheetInput): GradeSheetData {
  const warnings: GradeSheetWarning[] = [];
  const warn = (code: string, message: string) => {
    if (!warnings.some((w) => w.code === code && w.message === message)) {
      warnings.push({ code, message });
    }
  };
  const schoolName = input.school?.name?.trim() || "—";
  if (!input.school?.name?.trim()) {
    warn("MISSING_SCHOOL_NAME", "The school has no name configured; the document prints a dash.");
  }
  const examTitle = input.examTitle?.trim() || "—";
  if (!input.examTitle?.trim()) {
    warn("MISSING_ASSESSMENT_LABEL", "The assessment has no label; the document prints a dash.");
  }
  const schoolConfigRaw = input.school?.gradebookConfig;
  const effectiveStream = input.school?.streamEnforcement ? input.studentStream : null;
  const parsedCols = resolveGradebookCategories(schoolConfigRaw, effectiveStream).filter(
    (c) => c.isActive !== false
  );
  const columns: GradeSheetColumn[] = parsedCols.length
    ? parsedCols.map((c) => ({
        code: (c.code || c.shortCode || c.label || c.name || "").toUpperCase(),
        name: c.label || c.name || c.shortCode || c.code || "",
        weightPct: c.weightPct,
      }))
    : DEFAULT_COLUMNS;
  if (!parsedCols.length) {
    warn(
      "GRADEBOOK_STRUCTURE_MISSING",
      "No gradebook structure is configured; default assessment columns are shown."
    );
  }
  if (new Set(columns.map((column) => column.code)).size !== columns.length) {
    warn(
      "DUPLICATE_COLUMN_CODE",
      "Two gradebook columns share a short code; their marks are combined in the sheet."
    );
  }
  const columnWeightTotal = columns.reduce((sum, c) => sum + (Number(c.weightPct) || 0), 0);
  if (columns.length && Math.abs(columnWeightTotal - 100) > 0.01) {
    warn(
      "WEIGHTS_NOT_100",
      `Gradebook column weights total ${Math.round(columnWeightTotal * 100) / 100}% instead of 100%; shown as configured.`
    );
  }
  const colCodes = new Set(columns.map((c) => c.code));

  if (input.shape) {
    for (const warning of input.shape.warnings) warn(warning.code, warning.message);
  }

  let assessments: GradeSheetAssessment[] = input.assessments?.length
    ? input.assessments
    : [];
  if (!assessments.length) {
    if (input.shape && input.calendar) {
      const components = (input.calendar.periods || []).flatMap(
        (period) => period.examComponents || []
      );
      const settings: GradeSheetPeriodSettings =
        input.periodSettings != null
          ? parseGradeSheetPeriodSettings(input.periodSettings)
          : deriveGradeSheetPeriodSettings(components);
      const plan = resolveGradeSheetAssessmentPlan({
        settings,
        calendar: input.calendar,
        shape: input.shape,
        grades: input.grades,
      });
      assessments = plan.assessments;
      for (const warning of plan.warnings) warn(warning.code, warning.message);
    } else {
      assessments = deriveAssessments(input.grades);
    }
  }

  // Legacy entries can be keyed by exam id while the sheet is keyed by exam
  // component id. With a single assessment there is no ambiguity: fold them in
  // so their marks are never silently dropped.
  const assessmentKeyFor = (g: AssembleGradeEntry): string => {
    const key = assessmentKey(g);
    if (
      assessments.length === 1 &&
      !assessments.some((a) => a.id === key)
    ) {
      return assessments[0].id;
    }
    return key;
  };

  const legendScales = input.gradeLegends?.length
    ? pickLegendScales(input.gradeLegends)
    : null;
  const legend: GradeSheetLegendBand[] = legendScales
    ? legendScales.map((s) => ({
        min: Number(s.minScore ?? 0),
        max: Number(s.maxScore ?? 100),
        letter: String(s.gradeLetter || ""),
        remark: s.remark || undefined,
        gpaPoints: typeof s.gpaPoints === "number" ? s.gpaPoints : undefined,
      }))
    : DEFAULT_LEGEND;
  const gradeColors = legendGradeColors(input.gradeLegends);
  const passThreshold = legendScales
    ? passThresholdFromScales(legendScales)
    : DEFAULT_PASS_THRESHOLD;

  const map = new Map<string, SubjectAcc>();
  for (const g of input.grades) {
    const code = g.subject?.code || g.subject?.name || "UNK";
    // The subject id is the identity when present (same subject, any code);
    // the code is only a fallback for callers that do not send ids.
    const subjectKey = g.subject?.id ? `id:${g.subject.id}` : `code:${code}`;
    if (!map.has(subjectKey)) map.set(subjectKey, { name: canonicalSubjectName(g.subject?.name) || code, code, classroomName: g.classroom?.name || "", subjectId: g.subject?.id, byCol: {}, byAssessment: {} });
    const row = map.get(subjectKey)!;
    if (typeof g.score !== "number" || Number.isNaN(g.score)) continue;

    // Per-assessment accumulation (totals-only grade sheet).
    const aKey = assessmentKeyFor(g);
    if (!row.byAssessment[aKey]) {
      row.byAssessment[aKey] = { byColumn: {}, legacyEntries: [], component: g.examComponent };
    }
    const aAcc = row.byAssessment[aKey];
    if (!aAcc.component && g.examComponent) aAcc.component = g.examComponent;
    if (g.structureColumnId) {
      (aAcc.byColumn[g.structureColumnId] ||= []).push(g.score);
    } else {
      aAcc.legacyEntries.push({
        score: g.score,
        shortCode: g.examComponent?.shortCode || undefined,
        componentType: g.examComponent?.componentType || undefined,
      });
    }

    // structure-based -> compute component rollup as total
    if (g.structureColumnId && g.examComponent) {
      const key = `__STRUCT__${g.examComponent.shortCode || g.examComponent.label || "ASSESS"}`;
      if (!row.byCol[key]) row.byCol[key] = [];
      row.byCol[key].push(g.score);
      // also store per-structure-column for possible detailed rollup
      const sKey = `__SC__${key}__${g.structureColumnId}`;
      if (!row.byCol[sKey]) row.byCol[sKey] = [];
      row.byCol[sKey].push(g.score);
      continue;
    }
    const comp = (g.examComponent?.shortCode || g.examComponent?.componentType || "EXAM").toUpperCase();
    let finalKey: string | null = colCodes.has(comp) ? comp : null;
    if (!finalKey) {
      const role = deriveGradebookColumnRole({
        id: comp,
        componentType: g.examComponent?.componentType,
        shortCode: g.examComponent?.shortCode,
      }).role;
      const candidates = role
        ? columns.filter(
            (c) =>
              deriveGradebookColumnRole({
                id: c.code,
                shortCode: c.code,
                categoryName: c.name,
                label: c.name,
              }).role === role
          )
        : [];
      if (candidates.length === 1) finalKey = candidates[0].code;
      else if (candidates.length > 1) {
        warn(
          "AMBIGUOUS_COLUMN",
          `${candidates.length} gradebook columns share the ${role} role for "${comp}"; it was not assigned.`
        );
      }
    }
    if (!finalKey) {
      finalKey = columns[0]?.code || comp;
      warn(
        "UNMAPPED_COLUMN",
        `"${comp}" does not match a gradebook column; it was placed in "${finalKey}".`
      );
    }
    if (!row.byCol[finalKey]) row.byCol[finalKey] = [];
    row.byCol[finalKey].push(g.score);
  }

  const subjects: GradeSheetSubject[] = [];
  let obtainedSum = 0;
  let gradedCount = 0;
  let gpaPointsSum = 0, gpaCount = 0;

  for (const acc of map.values()) {
    // compute per-column averages (legacy view, kept for compatibility)
    const scores: Record<string, number | null> = {};
    for (const c of columns) scores[c.code] = avg(acc.byCol[c.code] || []);

    // Assessment totals: one percent per assessment column.
    const assessmentTotals: Record<string, number | null> = {};
    const assessmentValues: number[] = [];
    for (const a of assessments) {
      const aa = acc.byAssessment[a.id];
      if (!aa) {
        assessmentTotals[a.id] = null;
        continue;
      }
      const structure = resolveStructureForComponent(
        aa.component,
        schoolConfigRaw,
        effectiveStream
      );
      const subjectId = acc.subjectId;
      const totalsProvided = input.gradebookTotals != null;
      const gradebookTotal = subjectId
        ? input.gradebookTotals?.[a.id]?.[subjectId]
        : undefined;
      let v: number | null = null;
      if (gradebookTotal !== undefined) {
        // Computed by the academic service for this exact (student, subject,
        // class, assessment) identity with the Gradebook's own rules; print it
        // verbatim (null = dash, never a guess).
        v = gradebookTotal;
      } else if (totalsProvided) {
        // The roster is authoritative: a missing identity is a dash, never a
        // locally re-derived number that could disagree with the Gradebook.
        warn(
          "GRADEBOOK_TOTAL_MISSING",
          `The gradebook has no total for "${aa.component?.shortCode || aa.component?.label || a.label}"; the mark is left blank.`
        );
      } else if (structure.length) {
        const rawScores: Record<string, number | null> = {};
        for (const col of structure) rawScores[col.id] = avg(aa.byColumn[col.id] || []);
        const legacyByColumn: Record<string, number[]> = {};
        const legacyUnmapped: number[] = [];
        for (const entry of aa.legacyEntries) {
          const matched = matchLegacyColumn(structure, entry);
          if (matched.warning) warn(matched.warning.code, matched.warning.message);
          if (matched.column) (legacyByColumn[matched.column.id] ||= []).push(entry.score);
          else legacyUnmapped.push(entry.score);
        }
        const examCol =
          structure.find(
            (c) =>
              deriveGradebookColumnRole({
                id: c.id,
                componentType: c.componentType,
                categoryName: c.label || c.name,
                shortCode: c.shortCode || c.code,
              }).role === "EXAM"
          ) || structure[structure.length - 1];
        v = computeTotalWithLegacy(
          rawScores,
          structure,
          legacyByColumn,
          legacyUnmapped,
          examCol?.id
        );
        if (v == null) v = computeAssessmentTotal(rawScores, structure);
      }
      if (v == null && !totalsProvided) {
        // Never print an average of raw points and percentages as if it were a
        // percentage: an unresolved assessment is a dash plus a warning.
        warn(
          "UNRESOLVED_ASSESSMENT_TOTAL",
          `No gradebook column matched the marks of "${aa.component?.shortCode || aa.component?.label || a.label}"; the total is left blank.`
        );
      }
      assessmentTotals[a.id] = v;
      if (v != null) assessmentValues.push(v);
    }

    let total: number | null = assessmentValues.length
      ? Math.round(
          (assessmentValues.reduce((s, x) => s + x, 0) / assessmentValues.length) * 10
        ) / 10
      : null;
    if (total == null) {
      let w = 0, t = 0;
      for (const c of columns) { const x = scores[c.code]; if (x != null) { t += x * c.weightPct; w += c.weightPct; } }
      if (w > 0) total = Math.round((t / w) * 10) / 10;
      else {
        const flat = Object.entries(acc.byCol).filter(([k]) => !k.startsWith("__")).flatMap(([, v]) => v);
        total = avg(flat);
      }
    }

    const b = bandFor(total, legend);
    // Grade, GPA and remark come from the same legend band, never from
    // different lookups that could disagree on a decimal mark.
    const letter = b?.letter || (total != null ? letterFromScore(total, input.gradeLegends) : null);
    const remark = b?.remark?.trim() || null;
    if (typeof b?.gpaPoints === "number" && total != null) { gpaPointsSum += b.gpaPoints; gpaCount++; }

    subjects.push({
      name: acc.name, code: acc.code, scores, assessmentTotals, total, letter, remark, position: null,
      max: 100, obtained: total ?? 0, classAvg: null, grade: letter || "—",
      ca: scoreForRole(scores, columns, "CA"),
      exam: scoreForRole(scores, columns, "EXAM"),
    });
    if (total != null) { obtainedSum += total; gradedCount += 1; }
  }

  // Missing totals are blank, never a zero that drags the average down.
  const average = gradedCount
    ? Math.round((obtainedSum / gradedCount) * 10) / 10
    : null;
  const overallBand = bandFor(average, legend);
  const overallGrade = overallBand?.letter ?? (average != null ? letterFromScore(average, input.gradeLegends) : "—");

  const present = input.attendancePresent ?? null;
  const totalDays = input.attendanceTotal ?? null;
  const absent = present != null && totalDays != null && totalDays >= present ? totalDays - present : null;
  const attPct = present != null && totalDays != null && totalDays > 0 ? Math.round((present / totalDays) * 1000) / 10 : null;

  const contactParts = [input.school?.contactPhone, input.school?.contactEmail].filter(Boolean);
  const classFromGrades = input.classLabel || [...map.values()].find((m) => m.classroomName)?.classroomName || "";
  const gradeLevelLabel = reportGradeLabel(input.classLabel, classFromGrades);
  const examIso = input.examDate?.trim() || "";
  // "Issued" is when the document is produced, not when the exam started.
  const issueIso = input.issuedOn?.trim() || new Date().toISOString();
  let yearLabel = input.academicYearLabel?.trim() || "";
  if (!yearLabel && examIso) {
    try {
      yearLabel = String(new Date(examIso).getFullYear());
    } catch {
      yearLabel = "";
    }
  }
  const computedGpa = input.gpa != null ? input.gpa : gpaCount > 0 ? Math.round((gpaPointsSum / gpaCount) * 10) / 10 : null;
  // Accept both a plain rank ("3") and a label ("3 of 40") so every surface
  // feeds the same summary fields.
  const positionText = input.classPosition?.trim() || "";
  const positionMatch = /^(\d+)\s*(?:of|\/)\s*(\d+)$/i.exec(positionText);
  const parsedRank = positionMatch
    ? Number(positionMatch[1])
    : /^\d+$/.test(positionText)
      ? Number(positionText)
      : null;
  // A zero (or negative) position is not a rank; never print it.
  const rankNum = parsedRank != null && parsedRank > 0 ? parsedRank : null;
  // The printed label is authoritative for its own denominator.
  const parsedSize = positionMatch
    ? Number(positionMatch[2])
    : input.classSize ?? null;
  const classSize =
    parsedSize != null && parsedSize > 0 ? parsedSize : null;
  const rankLabel =
    rankNum == null
      ? "—"
      : classSize != null
        ? `${rankNum} of ${classSize}`
        : String(rankNum);

  // Keep every planned assessment column, even when this learner has no mark
  // for it yet: an empty column prints a dash, never a silently missing one.
  const finalAssessments = assessments;

  // Official sheets list subjects alphabetically, not in grade-entry order.
  subjects.sort(
    (a, b) => a.name.localeCompare(b.name) || (a.code || "").localeCompare(b.code || "")
  );

  // Logo watermark: the school's transparency percent (0-100), clamped; a
  // school that never configured it gets a faint default.
  const rawWatermark = input.school?.gradeSheetWatermarkOpacity;
  const watermarkOpacity =
    rawWatermark == null || String(rawWatermark).trim() === "" || !Number.isFinite(Number(rawWatermark))
      ? DEFAULT_WATERMARK_OPACITY
      : Math.min(100, Math.max(0, Number(rawWatermark))) / 100;
  const rawWatermarkSize = input.school?.gradeSheetWatermarkSize;
  const watermarkSize =
    rawWatermarkSize == null || String(rawWatermarkSize).trim() === "" || !Number.isFinite(Number(rawWatermarkSize))
      ? DEFAULT_WATERMARK_SIZE
      : Math.min(100, Math.max(10, Number(rawWatermarkSize)));

  // The printed period is the term, not the assessment: "Term 1", never
  // "Mid-Term Exam". The assessment still prints as `examName`.
  const termLabel =
    [
      ...new Set(
        finalAssessments
          .map((assessment) => (assessment.periodLabel || "").trim())
          .filter(Boolean)
      ),
    ].join(" · ") || examTitle;

  return {
    school: {
      name: schoolName, address: dash(input.school?.address), contact: contactParts.join(" · ") || "—",
      phone: input.school?.contactPhone || undefined, email: input.school?.contactEmail || undefined,
      motto: input.school?.motto || undefined, crestInitials: schoolName === "—" ? "" : crestFromName(schoolName), logoUrl: input.school?.logoUrl,
      watermarkOpacity, watermarkSize,
    },
    term: {
      label: yearLabel ? `${examTitle} — ${yearLabel}` : examTitle,
      periodLabel: termLabel === "—" ? undefined : termLabel, examName: examTitle,
      issueDate: formatIssueDate(issueIso), nextTermStart: dash(input.nextTermStart),
      academicYear: yearLabel || "—", schoolYear: yearLabel || undefined,
    },
    student: {
      name: input.studentName || "—", id: dash(input.admissionNo), admissionNo: dash(input.admissionNo),
      classLabel: dash(classFromGrades), gradeLevel: dash(gradeLevelLabel), section: dash(input.section),
      dob: dash(input.dob), guardian: dash(input.guardian),
    },
    columns, assessments: finalAssessments,
    shape: input.shape
      ? {
          kind: input.shape.kind,
          groupLabels: input.shape.groups.map((group) => group.label),
          periodLabels: input.shape.periods.map(
            (period, index) => period.label || `Period ${index + 1}`
          ),
        }
      : undefined,
    warnings,
    legend, gradeColors, passThreshold, subjects,
    summary: {
      average, rank: rankNum, classSize, gpa: computedGpa,
      promotionStatus: input.promotionStatus?.trim() || null,
      maxTotal: gradedCount * 100, obtainedTotal: Math.round(obtainedSum * 10) / 10,
      percentage: average, overallGrade, rankLabel, conduct: dash(input.conduct),
    },
    attendance: (present == null && totalDays == null) ? null : { present, total: totalDays, absent, percentage: attPct },
    remarks: { educator: input.teacherComment?.trim() || null, principal: input.principalComment?.trim() || null, teacher: input.teacherComment?.trim() || "" },
    signatures: input.signatures,
    issuedOn: formatIssueDate(issueIso),
  };
}

export function fmtNum(n: number | null | undefined, fallback = "—"): string {
  if (n == null || Number.isNaN(n)) return fallback;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
export function masteryTier(grade: string): "tier-a" | "tier-b" | "tier-c" | "tier-d" {
  const g = (grade||"").toUpperCase();
  if (g.startsWith("A")) return "tier-a"; if (g.startsWith("B")) return "tier-b"; if (g.startsWith("C")) return "tier-c"; return "tier-d";
}
export function officialGradeClass(grade: string): "grade-a" | "grade-b" | "grade-c" {
  const g = (grade||"").toUpperCase(); if (g.startsWith("A")) return "grade-a"; if (g.startsWith("B")) return "grade-b"; return "grade-c";
}
export function passFailClass(obtained: number): "pass" | "fail" { return obtained >= 50 ? "pass" : "fail"; }
