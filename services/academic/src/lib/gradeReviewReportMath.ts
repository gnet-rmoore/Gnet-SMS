/**
 * Pure math and shared types for Grade Review reports.
 *
 * No Prisma, no fetch: the report service loads data and hands plain rows to
 * these helpers so every percentage, pass rule, rank and audit class can be
 * unit tested without a database.
 */

export type ReportStatusMode = "OFFICIAL" | "PROVISIONAL";

export const SUBMITTED_STATUSES = ["SUBMITTED", "ACCEPTED", "RELEASED"] as const;
export const OFFICIAL_STATUSES = ["ACCEPTED", "RELEASED"] as const;
export const PROVISIONAL_STATUSES = ["SUBMITTED", "ACCEPTED", "RELEASED"] as const;
export const RETURNED_STATUSES = ["REJECTED"] as const;
export const REVIEW_STATUSES = ["DRAFT", "SUBMITTED", "ACCEPTED", "REJECTED"] as const;

export const DEFAULT_PASS_THRESHOLD = 60;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Percentage with one decimal, clamped to 0–100; an empty denominator is 0. */
export function pct(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0) return 0;
  const value = Math.round((numerator / denominator) * 1000) / 10;
  return Math.max(0, Math.min(100, value));
}

export function normalizeGender(value: unknown): "MALE" | "FEMALE" | "OTHER" | "UNKNOWN" {
  const key = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/\s+/g, " ");
  if (!key) return "UNKNOWN";
  if (["M", "MALE", "BOY", "MAN", "MASCULINE"].includes(key)) return "MALE";
  if (["F", "FEMALE", "GIRL", "WOMAN", "FEMININE"].includes(key)) return "FEMALE";
  if (["OTHER", "NON-BINARY", "NONBINARY", "X"].includes(key)) return "OTHER";
  return "UNKNOWN";
}

export function normalizeStream(value: unknown): "ARTS" | "SCIENCE" | null {
  const key = String(value ?? "").trim().toUpperCase();
  return key === "ARTS" || key === "SCIENCE" ? key : null;
}

export type StudentDimension = {
  studentId: string;
  name: string;
  gender: "MALE" | "FEMALE" | "OTHER" | "UNKNOWN";
  stream: "ARTS" | "SCIENCE" | null;
  gradeLevelId: string | null;
  gradeLevelName: string;
  divisionId: string | null;
  divisionName: string;
  classId: string | null;
  className: string;
  homeroomId: string | null;
  homeroomName: string;
  isActive: boolean;
};

export type ExpectedCell = {
  studentId: string;
  subjectId: string;
  classId: string;
  homeroomId: string | null;
  examComponentId: string;
  periodId: string;
  structureColumnId: string;
  maxScore: number;
  weightPct: number;
  stream: "ARTS" | "SCIENCE" | null;
};

export type OutcomeGradeRow = {
  studentId: string;
  subjectId: string;
  componentId: string;
  weightPct: number | null;
  percent: number | null;
};

export type StudentOutcome = {
  studentId: string;
  overallAverage: number;
  subjectsGraded: number;
  subjectAverages: Record<string, number>;
  lowestSubjectAverage: number | null;
  passed: boolean;
  allSubjectsPassed: boolean;
  letter: string | null;
};

/**
 * Subject averages then a mean of subjects.
 *
 * One average rule for the whole app (same as the printed Grade Sheet): every
 * assessment counts as a full 100% mark, so components are averaged equally -
 * (88 + 90) / 2 = 89 - never weighted by weightPct.
 */
export function summarizeStudentOutcomes(rows: OutcomeGradeRow[]): Map<string, StudentOutcome> {
  // student -> subject -> component -> percents[]
  type Bucket = { percents: number[] };
  const byStudent = new Map<string, Map<string, Map<string, Bucket>>>();

  for (const row of rows) {
    if (row.percent == null || !Number.isFinite(row.percent)) continue;
    const percent = Math.max(0, Math.min(100, row.percent));
    let subjects = byStudent.get(row.studentId);
    if (!subjects) {
      subjects = new Map();
      byStudent.set(row.studentId, subjects);
    }
    let components = subjects.get(row.subjectId);
    if (!components) {
      components = new Map();
      subjects.set(row.subjectId, components);
    }
    const componentId = row.componentId || `${row.subjectId}:__unweighted`;
    let bucket = components.get(componentId);
    if (!bucket) {
      bucket = { percents: [] };
      components.set(componentId, bucket);
    }
    bucket.percents.push(percent);
  }

  const outcomes = new Map<string, StudentOutcome>();
  for (const [studentId, subjects] of byStudent) {
    const subjectAverages: Record<string, number> = {};
    for (const [subjectId, components] of subjects) {
      const componentAverages = [...components.values()].map(
        (bucket) =>
          bucket.percents.reduce((sum, value) => sum + value, 0) / bucket.percents.length
      );
      if (componentAverages.length) {
        subjectAverages[subjectId] = round2(
          componentAverages.reduce((sum, value) => sum + value, 0) /
            componentAverages.length
        );
      }
    }
    const values = Object.values(subjectAverages);
    if (!values.length) continue;
    const overallAverage = round2(values.reduce((sum, value) => sum + value, 0) / values.length);
    outcomes.set(studentId, {
      studentId,
      overallAverage,
      subjectsGraded: values.length,
      subjectAverages,
      lowestSubjectAverage: Math.min(...values),
      passed: overallAverage >= DEFAULT_PASS_THRESHOLD,
      allSubjectsPassed: values.every((value) => value >= DEFAULT_PASS_THRESHOLD),
      letter: null,
    });
  }
  return outcomes;
}

/** Apply the school threshold/definition to the raw summaries. */
export function applyPassPolicy(
  outcomes: Map<string, StudentOutcome>,
  threshold: number,
  definition: "OVERALL" | "ALL_SUBJECTS"
): Map<string, StudentOutcome> {
  const next = new Map<string, StudentOutcome>();
  for (const [id, outcome] of outcomes) {
    const allSubjectsPassed = Object.values(outcome.subjectAverages).every(
      (value) => value >= threshold
    );
    next.set(id, {
      ...outcome,
      allSubjectsPassed,
      passed:
        definition === "ALL_SUBJECTS"
          ? allSubjectsPassed
          : outcome.overallAverage >= threshold,
    });
  }
  return next;
}

export type AuditClassification =
  | "NO_GRADES"
  | "ZERO_ONLY"
  | "HAS_ZERO"
  | "PARTIAL"
  | "COMPLETE"
  | "DRAFT_ONLY"
  | "INVALID";

export type AuditClassResult = {
  classification: AuditClassification;
  completeness: "NONE" | "PARTIAL" | "COMPLETE";
  zeroProfile: "NONE" | "SOME" | "ALL";
  flags: string[];
};

export function classifyAudit(input: {
  expectedCells: number;
  scoredCells: number;
  missingCells: number;
  zeroCells: number;
  draftOnly: boolean;
  hasInvalid: boolean;
  hasOrphan: boolean;
  hasDuplicate: boolean;
  hasIncomplete?: boolean;
  hasLateDraft?: boolean;
  hasEmptySubject?: boolean;
  hasOutOfScope?: boolean;
  hasUnattached?: boolean;
}): AuditClassResult {
  const flags: string[] = [];
  if (input.hasInvalid) flags.push("INVALID_SCORE");
  if (input.hasOrphan) flags.push("ORPHAN_COLUMN");
  if (input.hasOutOfScope) flags.push("OUT_OF_SCOPE_COLUMN");
  if (input.hasUnattached) flags.push("UNATTACHED_ENTRY");
  if (input.hasDuplicate) flags.push("DUPLICATE_SLOT");
  if (input.hasIncomplete) flags.push("INCOMPLETE");
  if (input.hasLateDraft) flags.push("LATE_DRAFT");
  if (input.hasEmptySubject) flags.push("SUBJECT_EMPTY");
  if (input.zeroCells > 0) flags.push("HAS_ZERO");
  if (input.scoredCells > 0 && input.zeroCells === input.scoredCells) flags.push("ZERO_ONLY");
  if (input.scoredCells === 0) flags.push("NO_GRADES");
  if (input.missingCells > 0) flags.push("PARTIAL");
  if (input.draftOnly) flags.push("DRAFT_ONLY");

  const completeness: AuditClassResult["completeness"] =
    input.scoredCells === 0
      ? "NONE"
      : input.missingCells > 0
        ? "PARTIAL"
        : "COMPLETE";
  const zeroProfile: AuditClassResult["zeroProfile"] =
    input.scoredCells === 0 || input.zeroCells === 0
      ? "NONE"
      : input.zeroCells === input.scoredCells
        ? "ALL"
        : "SOME";

  let classification: AuditClassification = "PARTIAL";
  if (input.hasInvalid || input.hasOrphan || input.hasDuplicate) classification = "INVALID";
  else if (input.scoredCells === 0) classification = "NO_GRADES";
  else if (input.zeroCells === input.scoredCells) classification = "ZERO_ONLY";
  else if (input.draftOnly) classification = "DRAFT_ONLY";
  else if (input.missingCells === 0) classification = "COMPLETE";
  else classification = "PARTIAL";

  return { classification, completeness, zeroProfile, flags };
}

/**
 * Dense-rank rows inside groups. Ties share a rank; topN extends to include
 * every row tied with the last included rank.
 */
export function rankGroups<T extends { overallAverage: number; subjectsGraded: number }>(
  rows: T[],
  groupKey: (row: T) => string,
  opts: { minSubjects?: number; topN?: number; tieBreak?: (a: T, b: T) => number } = {}
): Map<string, Array<T & { rank: number }>> {
  const minSubjects = opts.minSubjects ?? 0;
  const topN = Math.max(1, opts.topN ?? 10);
  const tieBreak = opts.tieBreak;
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (row.subjectsGraded < minSubjects) continue;
    const key = groupKey(row);
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }

  const result = new Map<string, Array<T & { rank: number }>>();
  for (const [key, list] of groups) {
    const sorted = [...list].sort(
      (a, b) =>
        b.overallAverage - a.overallAverage || (tieBreak ? tieBreak(a, b) : 0)
    );
    let rank = 0;
    let lastScore: number | null = null;
    const ranked = sorted.map((row) => {
      if (lastScore === null || row.overallAverage < lastScore) {
        rank += 1;
        lastScore = row.overallAverage;
      }
      return { ...row, rank };
    });
    const cutoff = ranked[Math.min(topN, ranked.length) - 1]?.rank ?? 0;
    result.set(
      key,
      ranked.filter((row) => row.rank <= cutoff)
    );
  }
  return result;
}

/* --------------------------------------------------------------------------
 * Grade ladder (promotion targets)
 * ------------------------------------------------------------------------ */

export type GradeLadderLevel = {
  id: string;
  name: string;
  sortOrder?: number | null;
  nextGradeLevelId?: string | null;
};

/** Ordered grade ladder: sortOrder, then name (same order as the promotion run). */
export function orderGradeLadder<T extends GradeLadderLevel>(levels: T[]): T[] {
  return [...levels].sort(
    (a, b) =>
      (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) ||
      a.name.localeCompare(b.name)
  );
}

/**
 * One promotion step: an explicit nextGradeLevelId wins, otherwise the next
 * rung. Mirrors `promotionService.createRun`, so a report can never propose a
 * different normal next grade than the promotion run would.
 */
export function nextGradeLevelIn<T extends GradeLadderLevel>(
  ladder: T[],
  currentId: string | null | undefined
): T | null {
  if (!currentId) return null;
  const index = ladder.findIndex((level) => level.id === currentId);
  if (index < 0) return null;
  const explicitId = ladder[index].nextGradeLevelId;
  const explicit = explicitId
    ? ladder.find((level) => level.id === explicitId) || null
    : null;
  return explicit || ladder[index + 1] || null;
}

/**
 * The normal promotion target and the double-promotion target (one extra
 * step): Grade 4 → normally Grade 5 → double promotion to Grade 6.
 */
export function doublePromotionPath<T extends GradeLadderLevel>(
  levels: T[],
  currentId: string | null | undefined
): { ladder: T[]; current: T | null; next: T | null; proposed: T | null } {
  const ladder = orderGradeLadder(levels);
  const current = currentId
    ? ladder.find((level) => level.id === currentId) || null
    : null;
  const next = nextGradeLevelIn(ladder, currentId);
  const proposed = nextGradeLevelIn(ladder, next?.id);
  return { ladder, current, next, proposed };
}

export type HonorBand = "PRINCIPALS_LIST" | "HONOR_ROLL" | "MERIT" | "NEAR_MISS";

export const HONOR_BANDS: Array<{
  band: HonorBand;
  minAverage: number;
  minLowestSubject: number;
}> = [
  { band: "PRINCIPALS_LIST", minAverage: 90, minLowestSubject: 80 },
  { band: "HONOR_ROLL", minAverage: 85, minLowestSubject: 75 },
  { band: "MERIT", minAverage: 80, minLowestSubject: 70 },
];

export function honorBandFor(
  overallAverage: number,
  lowestSubjectAverage: number | null
): HonorBand | null {
  const lowest = lowestSubjectAverage ?? overallAverage;
  for (const band of HONOR_BANDS) {
    if (overallAverage >= band.minAverage && lowest >= band.minLowestSubject) {
      return band.band;
    }
  }
  if (overallAverage >= HONOR_BANDS[HONOR_BANDS.length - 1].minAverage - 2) {
    return "NEAR_MISS";
  }
  return null;
}

export type SchoolRecommendation = {
  id: string;
  code: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  title: string;
  detail: string;
  evidence: Record<string, number | string>;
  affected: Array<{ type: string; id: string; label: string }>;
  action: { label: string; href: string };
  rank: number;
};

const SEVERITY_ORDER: Record<SchoolRecommendation["severity"], number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

export function sortRecommendations(
  recommendations: SchoolRecommendation[]
): SchoolRecommendation[] {
  return [...recommendations]
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.rank - b.rank
    )
    .map((item, index) => ({ ...item, rank: index + 1 }));
}
