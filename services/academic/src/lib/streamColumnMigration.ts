/**
 * Pure planning helpers for migrating grade entries when a stream's gradebook
 * structure is replaced (for example: delete every Science column, then build
 * a brand-new Science structure).
 *
 * Grade entries are keyed by `structureColumnId`. Once the old columns are
 * removed from the school document, their entries become unreachable unless
 * they are moved to the matching new column. This module never touches the DB.
 */
import { gradeSlotKey } from "./columnFork";

export type StreamMigrationColumn = {
  id: string;
  shortCode?: string | null;
  code?: string | null;
  label?: string | null;
  name?: string | null;
  componentType?: string | null;
};

export type StreamMigrationGradeRow = {
  id: string;
  studentId: string;
  examId: string | null;
  subjectId: string;
  classId: string;
  examComponentId: string | null;
  structureColumnId: string | null;
  score: number | null;
  status: string;
};

export type StreamColumnMapping = {
  fromColumnId: string;
  toColumnId: string;
};

export type MigratableStreamGradeRow = StreamMigrationGradeRow & {
  toColumnId: string;
};

export type StreamColumnMigrationPlan = {
  /** Entries sitting on a mapped source column. */
  total: number;
  /** Of those, entries whose student is in the stream being migrated. */
  inStream: number;
  /** Entries that pass the student filter (before conflict checks). */
  eligible: number;
  migratable: MigratableStreamGradeRow[];
  /** Eligible entries skipped because the target slot is already occupied. */
  conflicts: number;
  /** Entries whose student has no stream. */
  unassigned: number;
  /** Entries belonging to the other stream. */
  otherStream: number;
};

export type StreamColumnMatchResult = {
  mappings: StreamColumnMapping[];
  unmappedColumnIds: string[];
  ambiguousColumnIds: string[];
};

function columnCode(column: StreamMigrationColumn): string {
  return String(column.shortCode || column.code || "")
    .trim()
    .toUpperCase();
}

/** Old ids were often suffixed when a stream was forked: `hw-science`. */
function orphanBaseId(id: string, stream: "ARTS" | "SCIENCE"): string {
  let value = String(id || "").trim().toUpperCase();
  value = value.replace(new RegExp(`[-_ ]${stream}$`), "");
  value = value.replace(/[-_ ](ARTS|SCIENCE)$/, "");
  return value;
}

/**
 * Suggest old → new column mappings. Matching is by exact old id or by the old
 * id with its stream suffix removed against the new column code. A target is
 * used at most once; ambiguous candidates are reported instead of guessed.
 */
export function matchStreamColumns(input: {
  orphanColumnIds: string[];
  targetColumns: StreamMigrationColumn[];
  stream: "ARTS" | "SCIENCE";
}): StreamColumnMatchResult {
  const byCode = new Map<string, StreamMigrationColumn[]>();
  for (const column of input.targetColumns) {
    const code = columnCode(column);
    if (!code) continue;
    const list = byCode.get(code) || [];
    list.push(column);
    byCode.set(code, list);
  }

  const usedTargets = new Set<string>();
  const mappings: StreamColumnMapping[] = [];
  const unmappedColumnIds: string[] = [];
  const ambiguousColumnIds: string[] = [];

  for (const oldId of [...new Set(input.orphanColumnIds.map(String))]) {
    const candidates = [
      ...(byCode.get(oldId.toUpperCase()) || []),
      ...(byCode.get(orphanBaseId(oldId, input.stream)) || []),
    ];
    const unique = [
      ...new Map(
        candidates
          .filter((candidate) => !usedTargets.has(candidate.id))
          .map((candidate) => [candidate.id, candidate])
      ).values(),
    ];

    if (unique.length === 1) {
      mappings.push({ fromColumnId: oldId, toColumnId: unique[0].id });
      usedTargets.add(unique[0].id);
    } else if (unique.length > 1) {
      ambiguousColumnIds.push(oldId);
    } else {
      unmappedColumnIds.push(oldId);
    }
  }

  return { mappings, unmappedColumnIds, ambiguousColumnIds };
}

/**
 * Decide which grade entries can move. Only students in `stream` are moved;
 * the other stream and students without a stream are reported and untouched.
 * A target slot that is already occupied (or claimed by an earlier entry in
 * this plan) is a conflict, never an overwrite.
 */
export function planStreamColumnMigration(input: {
  entries: StreamMigrationGradeRow[];
  /** Existing entries on any target column. */
  targetRows: StreamMigrationGradeRow[];
  /** Student id → ARTS | SCIENCE | null. */
  studentStreams: Map<string, "ARTS" | "SCIENCE" | null>;
  stream: "ARTS" | "SCIENCE";
  mappings: StreamColumnMapping[];
  /** Move other-stream and unassigned entries too (explicit cleanup runs). */
  includeAllStudents?: boolean;
}): StreamColumnMigrationPlan {
  const mapping = new Map(
    input.mappings
      .filter(
        (item) =>
          item.fromColumnId &&
          item.toColumnId &&
          item.fromColumnId !== item.toColumnId
      )
      .map((item) => [item.fromColumnId, item.toColumnId])
  );
  const targetIds = new Set(mapping.values());
  const taken = new Set(
    input.targetRows
      .filter(
        (entry) =>
          entry.structureColumnId && targetIds.has(entry.structureColumnId)
      )
      .map((entry) => gradeSlotKey(entry, entry.structureColumnId!))
  );

  let total = 0;
  let inStream = 0;
  let eligible = 0;
  let conflicts = 0;
  let unassigned = 0;
  let otherStream = 0;
  const migratable: MigratableStreamGradeRow[] = [];

  for (const entry of input.entries) {
    const fromColumnId = entry.structureColumnId;
    if (!fromColumnId) continue;
    const toColumnId = mapping.get(fromColumnId);
    if (!toColumnId) continue;

    total++;
    const studentStream = input.studentStreams.get(entry.studentId) ?? null;
    if (!studentStream) unassigned++;
    else if (studentStream !== input.stream) otherStream++;
    else inStream++;

    if (!input.includeAllStudents && studentStream !== input.stream) continue;
    eligible++;

    const slot = gradeSlotKey(entry, toColumnId);
    if (taken.has(slot)) {
      conflicts++;
      continue;
    }
    taken.add(slot);
    migratable.push({ ...entry, toColumnId });
  }

  return { total, inStream, eligible, migratable, conflicts, unassigned, otherStream };
}
