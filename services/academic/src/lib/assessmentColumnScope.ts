/**
 * Pure planning rules for assessment-scoped gradebook columns.
 *
 * Kept free of Prisma so the classification order (which decides whether a
 * grade moves or is skipped) can be unit tested exactly.
 */

export type ScopeSnapshotColumn = {
  id?: string | null;
  shortCode?: string | null;
  code?: string | null;
  appliesTo?: string[] | null;
};

export type ScopeSnapshot = {
  default: ScopeSnapshotColumn[];
  tracks: Record<string, ScopeSnapshotColumn[]>;
};

export type RemovedScope = {
  track: string;
  columnId: string;
  beforeScope: string[];
  afterScope: string[];
};

export function normalizeScopeKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[-\s]+/g, "_");
}

function columnId(column: ScopeSnapshotColumn): string {
  return String(column.id || column.shortCode || column.code || "").trim();
}

function columnScopes(column: ScopeSnapshotColumn): string[] {
  return [...new Set((column.appliesTo || []).map(normalizeScopeKey).filter(Boolean))].sort();
}

/** Does a scope apply to an assessment with these keys? Empty scope = all. */
export function scopeApplies(
  scope: string[] | null | undefined,
  assessmentKeys: string[]
): boolean {
  const keys = (scope || []).map(normalizeScopeKey).filter(Boolean);
  if (!keys.length || keys.includes("ALL")) return true;
  return keys.some((key) => assessmentKeys.includes(key));
}

/**
 * Columns whose effective scope changed between the saved and next document.
 *
 * Empty scope means "every assessment", so a legacy column narrowed to
 * Mid-Term is a change even though it had no explicit keys before.
 */
export function removedColumnScopes(
  before: ScopeSnapshot,
  after: ScopeSnapshot
): RemovedScope[] {
  const tracks = ["DEFAULT", ...Object.keys(before.tracks || {}), ...Object.keys(after.tracks || {})];
  const uniqueTracks = [...new Set(tracks)];
  const result: RemovedScope[] = [];
  for (const track of uniqueTracks) {
    const beforeColumns =
      track === "DEFAULT" ? before.default : before.tracks[track] || [];
    const afterColumns =
      track === "DEFAULT" ? after.default : after.tracks[track] || [];
    const afterById = new Map(afterColumns.map((column) => [columnId(column), column]));
    for (const column of beforeColumns) {
      const id = columnId(column);
      const next = afterById.get(id);
      if (!id || !next) continue;
      const beforeScope = columnScopes(column);
      const afterScope = columnScopes(next);
      if (beforeScope.join("|") !== afterScope.join("|")) {
        result.push({ track, columnId: id, beforeScope, afterScope });
      }
    }
  }
  return result;
}

export type MigrationAction =
  | "MIGRATE"
  | "CLAMP_AND_MIGRATE"
  | "SKIP";

export type MigrationDecision = {
  action: MigrationAction;
  reason?: string;
  score?: number | null;
};

/**
 * Decide what happens to one grade row.
 *
 * Order matters: a released scope always wins, and an occupied target is
 * never overwritten.
 */
export function classifyScopeMigration(input: {
  toColumnId: string | null;
  assessmentKey: string | null;
  targetExists: boolean;
  targetMaxScore: number | null;
  score: number | null;
  targetOccupied: boolean;
  released: boolean;
  clamp?: boolean;
}): MigrationDecision {
  if (!input.toColumnId) return { action: "SKIP", reason: "NO_MAPPING" };
  if (!input.assessmentKey) return { action: "SKIP", reason: "UNCLASSIFIED" };
  if (input.released) return { action: "SKIP", reason: "GRADES_RELEASED" };
  if (!input.targetExists) return { action: "SKIP", reason: "TARGET_NOT_IN_STRUCTURE" };
  if (input.targetOccupied) return { action: "SKIP", reason: "TARGET_OCCUPIED" };

  if (input.score != null && input.targetMaxScore != null && input.targetMaxScore > 0) {
    if (input.score > input.targetMaxScore) {
      if (!input.clamp) return { action: "SKIP", reason: "SCORE_EXCEEDS_TARGET_MAX" };
      return {
        action: "CLAMP_AND_MIGRATE",
        score: input.targetMaxScore,
      };
    }
  }
  return { action: "MIGRATE", score: input.score };
}

export function gradeSlotKey(entry: {
  studentId: string;
  subjectId: string;
  classId: string;
  examId?: string | null;
  examComponentId?: string | null;
  structureColumnId?: string | null;
}, columnId: string): string {
  return [
    entry.examId || "",
    entry.studentId,
    entry.subjectId,
    entry.classId,
    entry.examComponentId || "",
    columnId,
  ].join("|");
}
