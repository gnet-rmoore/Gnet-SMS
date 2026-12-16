/**
 * Gradebook duplicates - pure helpers.
 *
 * A "gradebook" is one GradeSubmissionBatch. Two gradebooks are copies of the
 * same thing when their normalized identity matches:
 *
 *   classId | subjectId | assessmentKey | schoolYearId
 *
 * `assessmentKey` normalizes an exam-level row onto its exam component, and
 * `subjectId`/`schoolYearId` fall back to the entries when the batch columns
 * are null. Teacher and structure column are deliberately not part of the
 * identity: two teachers can submit the same class/subject, and one gradebook
 * spans many columns.
 *
 * No runtime imports: unit tests import this file directly with tsx.
 */

/** Identity sentinels keep the grouping key a non-empty string. */
export const UNKNOWN_SUBJECT = "unknown-subject";
export const NO_ASSESSMENT = "no-assessment";
export const UNKNOWN_YEAR = "unknown-year";

/** Legacy literal stored on old GradeEntry rows (see resultsService). */
export const CURRENT_YEAR_LITERAL = "CURRENT_YEAR";

export type GradebookIdentity = {
  classId: string;
  subjectId: string;
  assessmentKey: string;
  schoolYearId: string;
};

export type GradebookBatchLite = {
  id: string;
  classId: string;
  subjectId: string | null;
  examId: string | null;
  examComponentId: string | null;
  teacherId: string;
  status: string;
  submittedAt: Date | string | null;
  reviewedAt?: Date | string | null;
  reviewedBy?: string | null;
};

/** One distinct identity combination of a batch's entries (usually 1). */
export type GradebookIdentityRow = {
  submissionBatchId: string;
  schoolYearId: string;
  subjectId: string;
  examId: string | null;
  examComponentId: string | null;
};

/** Minimal entry shape used for overlap / internal-duplicate detection. */
export type GradebookEntryLite = {
  submissionBatchId: string | null;
  studentId: string;
  subjectId: string;
  examComponentId: string | null;
  structureColumnId: string | null;
};

/** Archive columns needed to place a deleted copy in its group. */
export type ArchiveIdentityLite = {
  id: string;
  classId: string;
  subjectId: string;
  assessmentKey: string;
  schoolYearId: string;
};

/** Deterministic mode: highest count wins, ties break on the smallest value. */
export function modeOf<T extends string>(values: T[], fallback: T): T {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (
      count > bestCount ||
      (count === bestCount && best !== null && value < best)
    ) {
      best = value;
      bestCount = count;
    }
  }
  return (best as T | null) ?? fallback;
}

export function normalizeAssessmentKey(input: {
  examComponentId?: string | null;
  examId?: string | null;
  examComponentIdByExamId?: ReadonlyMap<string, string | null>;
}): string {
  const component = String(input.examComponentId || "").trim();
  if (component) return component;
  const examId = String(input.examId || "").trim();
  if (!examId) return NO_ASSESSMENT;
  const fromExam = input.examComponentIdByExamId?.get(examId) || "";
  // An exam that exists but has no component still groups under its exam id.
  return fromExam || examId;
}

export function normalizeSchoolYearKey(
  value: string | null | undefined,
  activeYearId: string | null
): string {
  const raw = String(value || "").trim();
  if (!raw) return UNKNOWN_YEAR;
  if (raw === CURRENT_YEAR_LITERAL && activeYearId) return activeYearId;
  return raw;
}

export function resolveBatchIdentity(
  batch: GradebookBatchLite,
  identityRows: GradebookIdentityRow[],
  opts: {
    examComponentIdByExamId: ReadonlyMap<string, string | null>;
    activeYearId: string | null;
  }
): GradebookIdentity {
  const rows = identityRows.filter((row) => row.submissionBatchId === batch.id);
  const subjectId =
    batch.subjectId ||
    modeOf(rows.map((row) => row.subjectId), UNKNOWN_SUBJECT);
  const schoolYearId = modeOf(
    rows.map((row) => normalizeSchoolYearKey(row.schoolYearId, opts.activeYearId)),
    UNKNOWN_YEAR
  );
  const rowComponent = modeOf(
    rows.map((row) => row.examComponentId || "").filter(Boolean) as string[],
    ""
  );
  const rowExam = modeOf(
    rows.map((row) => row.examId || "").filter(Boolean) as string[],
    ""
  );
  const assessmentKey = normalizeAssessmentKey({
    examComponentId: batch.examComponentId || rowComponent || null,
    examId: batch.examId || rowExam || null,
    examComponentIdByExamId: opts.examComponentIdByExamId,
  });
  return { classId: batch.classId, subjectId, assessmentKey, schoolYearId };
}

export function duplicateIdentityKey(identity: GradebookIdentity): string {
  return [
    identity.classId,
    identity.subjectId,
    identity.assessmentKey,
    identity.schoolYearId,
  ].join("|");
}

/** A display id is null when the identity only had a sentinel. */
export function displayIdentityId(
  value: string | null | undefined,
  sentinels: string[]
): string | null {
  const raw = String(value || "").trim();
  if (!raw || sentinels.includes(raw)) return null;
  return raw;
}

/** Logical cell: one student's mark in one column of one assessment/subject. */
export function cellKey(
  entry: Pick<
    GradebookEntryLite,
    "studentId" | "subjectId" | "examComponentId" | "structureColumnId"
  >
): string {
  return [
    entry.studentId,
    entry.subjectId,
    entry.examComponentId || "",
    entry.structureColumnId || "",
  ].join("|");
}

/**
 * Per-cell ownership across copies.
 *
 * - `sharedCells`: cells that occur in at least two entries (across copies or
 *   inside one copy).
 * - `excessCopies`: sum of (occurrences - 1): how many marks are redundant.
 * - `overlapByBatch`: pairwise shared cell counts (batch -> other batch -> n).
 * - `internalByBatch`: cells one batch contributes more than once.
 */
export function computeOverlap(
  entriesByBatch: ReadonlyMap<string, GradebookEntryLite[]>
): {
  sharedCells: number;
  excessCopies: number;
  overlapByBatch: Map<string, Map<string, number>>;
  internalByBatch: Map<string, number>;
} {
  const occurrences = new Map<string, number>();
  const cellsByBatch = new Map<string, Set<string>>();
  const internalByBatch = new Map<string, number>();

  for (const [batchId, entries] of entriesByBatch) {
    const localCounts = new Map<string, number>();
    const cells = new Set<string>();
    for (const entry of entries) {
      const key = cellKey(entry);
      cells.add(key);
      localCounts.set(key, (localCounts.get(key) || 0) + 1);
      occurrences.set(key, (occurrences.get(key) || 0) + 1);
    }
    cellsByBatch.set(batchId, cells);
    let internal = 0;
    for (const count of localCounts.values()) {
      if (count > 1) internal += count - 1;
    }
    internalByBatch.set(batchId, internal);
  }

  let sharedCells = 0;
  let excessCopies = 0;
  for (const count of occurrences.values()) {
    if (count > 1) {
      sharedCells += 1;
      excessCopies += count - 1;
    }
  }

  const batchIds = [...cellsByBatch.keys()];
  const overlapByBatch = new Map<string, Map<string, number>>();
  for (let i = 0; i < batchIds.length; i++) {
    for (let j = i + 1; j < batchIds.length; j++) {
      const a = batchIds[i];
      const b = batchIds[j];
      const cellsA = cellsByBatch.get(a)!;
      const cellsB = cellsByBatch.get(b)!;
      let shared = 0;
      for (const key of cellsA) if (cellsB.has(key)) shared += 1;
      if (!overlapByBatch.has(a)) overlapByBatch.set(a, new Map());
      if (!overlapByBatch.has(b)) overlapByBatch.set(b, new Map());
      overlapByBatch.get(a)!.set(b, shared);
      overlapByBatch.get(b)!.set(a, shared);
    }
  }

  return { sharedCells, excessCopies, overlapByBatch, internalByBatch };
}

/** Latest submitted copy; deterministic on equal timestamps (higher id wins). */
export function newestBatchId(
  batches: Array<{ id: string; submittedAt: Date | string | null }>
): string | null {
  let best: { id: string; time: number } | null = null;
  for (const batch of batches) {
    const time = batch.submittedAt ? new Date(batch.submittedAt).getTime() : NaN;
    const value = Number.isFinite(time) ? time : 0;
    if (!best || value > best.time || (value === best.time && batch.id > best.id)) {
      best = { id: batch.id, time: value };
    }
  }
  return best?.id ?? null;
}

/**
 * Informational "keep this one" hint:
 * 1. the only released copy;
 * 2. else the approved copy with the most accepted marks;
 * 3. else the newest submitted copy.
 */
export function suggestedKeepBatchId(
  cards: Array<{
    batchId: string;
    isReleased: boolean;
    acceptedCount: number;
    submittedAt: string | null;
    gradeCount: number;
  }>
): string | null {
  if (!cards.length) return null;
  const released = cards.filter((card) => card.isReleased);
  if (released.length === 1) return released[0].batchId;

  const ranked = [...cards].sort((a, b) => {
    if (b.acceptedCount !== a.acceptedCount) return b.acceptedCount - a.acceptedCount;
    const timeA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
    const timeB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
    if (timeB !== timeA) return timeB - timeA;
    if (b.gradeCount !== a.gradeCount) return b.gradeCount - a.gradeCount;
    return a.batchId.localeCompare(b.batchId);
  });
  return ranked[0].batchId;
}

const SLOT_SEPARATOR = "\u001f";
const SLOT_NULL = "\u0000";

/**
 * LOGICAL unique key of a grade row: NULLs compare equal.
 *
 * This is intentionally stricter than the database constraint, which treats
 * NULLs as distinct. A restore must never re-introduce a logical duplicate
 * that the DB would happily accept.
 */
export function slotKey(entry: {
  studentId: string;
  subjectId: string;
  classId: string;
  examId: string | null;
  examComponentId: string | null;
  structureColumnId: string | null;
}): string {
  const part = (value: string | null | undefined) =>
    value == null || value === "" ? SLOT_NULL : String(value);
  return [
    entry.studentId,
    entry.subjectId,
    entry.classId,
    part(entry.examId),
    part(entry.examComponentId),
    part(entry.structureColumnId),
  ].join(SLOT_SEPARATOR);
}

export type SnapshotEntrySlot = {
  id: string;
  studentId: string;
  subjectId: string;
  classId: string;
  examId: string | null;
  examComponentId: string | null;
  structureColumnId: string | null;
};

export type RestoreSkipReason =
  | "SLOT_OCCUPIED"
  | "MISSING_SUBJECT"
  | "MISSING_EXAM"
  | "MISSING_COMPONENT";

/**
 * Decide what a restore can re-insert.
 *
 * Never overwrites: a slot that is already represented by any live row is
 * skipped, including a second occurrence inside the snapshot itself. Entry ids
 * are kept only when free; the caller creates a new uuid otherwise.
 */
export function planArchiveRestore(input: {
  snapshotEntries: Array<{ entry: SnapshotEntrySlot }>;
  existingSlots: ReadonlySet<string>;
  existingEntryIds: ReadonlySet<string>;
  availableRelationIds: {
    subjectIds: ReadonlySet<string>;
    examIds: ReadonlySet<string>;
    examComponentIds: ReadonlySet<string>;
  };
}): {
  restorable: Array<{ entryId: string; useExistingId: boolean }>;
  skipped: Array<{ entryId: string; reason: RestoreSkipReason }>;
} {
  const slots = new Set(input.existingSlots);
  const usedIds = new Set(input.existingEntryIds);
  const restorable: Array<{ entryId: string; useExistingId: boolean }> = [];
  const skipped: Array<{ entryId: string; reason: RestoreSkipReason }> = [];
  const relations = input.availableRelationIds;

  for (const { entry } of input.snapshotEntries) {
    if (!relations.subjectIds.has(entry.subjectId)) {
      skipped.push({ entryId: entry.id, reason: "MISSING_SUBJECT" });
      continue;
    }
    if (entry.examId && !relations.examIds.has(entry.examId)) {
      skipped.push({ entryId: entry.id, reason: "MISSING_EXAM" });
      continue;
    }
    if (entry.examComponentId && !relations.examComponentIds.has(entry.examComponentId)) {
      skipped.push({ entryId: entry.id, reason: "MISSING_COMPONENT" });
      continue;
    }
    const key = slotKey(entry);
    if (slots.has(key)) {
      skipped.push({ entryId: entry.id, reason: "SLOT_OCCUPIED" });
      continue;
    }
    slots.add(key);
    const useExistingId = !usedIds.has(entry.id);
    usedIds.add(entry.id);
    restorable.push({ entryId: entry.id, useExistingId });
  }

  return { restorable, skipped };
}

/**
 * Summarize one copy's entries (live rows or a snapshot's entries).
 * `averagePercent` is null when nothing is scorable - never NaN.
 */
export function summarizeEntries(
  entries: Array<{
    studentId: string;
    structureColumnId: string | null;
    status: string;
    score: number | null;
    maxScore: number | null;
    scorePercent: number | null;
    updatedAt: Date | string | null;
  }>
): {
  gradeCount: number;
  studentCount: number;
  columnCount: number;
  statusCounts: Record<string, number>;
  averagePercent: number | null;
  lastMarkUpdatedAt: string | null;
  internalDuplicateCells: number;
} {
  const students = new Set<string>();
  const columns = new Set<string>();
  const statusCounts: Record<string, number> = {};
  const localCounts = new Map<string, number>();
  let percentSum = 0;
  let percentCount = 0;
  let lastUpdated = 0;

  for (const entry of entries) {
    students.add(entry.studentId);
    columns.add(entry.structureColumnId || "none");
    const status = String(entry.status || "UNKNOWN").toUpperCase();
    statusCounts[status] = (statusCounts[status] || 0) + 1;

    const cell = [
      entry.studentId,
      entry.structureColumnId || "",
    ].join("|");
    localCounts.set(cell, (localCounts.get(cell) || 0) + 1);

    let percent: number | null = null;
    if (Number.isFinite(entry.scorePercent as number)) {
      percent = Number(entry.scorePercent);
    } else if (
      Number.isFinite(entry.score as number) &&
      Number.isFinite(entry.maxScore as number) &&
      (entry.maxScore as number) > 0
    ) {
      percent = ((entry.score as number) / (entry.maxScore as number)) * 100;
    }
    if (percent != null && Number.isFinite(percent)) {
      percentSum += percent;
      percentCount += 1;
    }

    const time = entry.updatedAt ? new Date(entry.updatedAt).getTime() : NaN;
    if (Number.isFinite(time) && time > lastUpdated) lastUpdated = time;
  }

  let internalDuplicateCells = 0;
  for (const count of localCounts.values()) {
    if (count > 1) internalDuplicateCells += count - 1;
  }

  return {
    gradeCount: entries.length,
    studentCount: students.size,
    columnCount: columns.size,
    statusCounts,
    averagePercent: percentCount
      ? Math.round((percentSum / percentCount) * 10) / 10
      : null,
    lastMarkUpdatedAt: lastUpdated ? new Date(lastUpdated).toISOString() : null,
    internalDuplicateCells,
  };
}

/** Group live batches and archived copies by the same identity. */
export function groupGradebooks<T extends ArchiveIdentityLite>(input: {
  batches: GradebookBatchLite[];
  identityRows: GradebookIdentityRow[];
  archives: T[];
  examComponentIdByExamId: ReadonlyMap<string, string | null>;
  activeYearId: string | null;
}): Array<{
  identity: GradebookIdentity;
  batches: GradebookBatchLite[];
  archives: T[];
}> {
  const groups = new Map<
    string,
    {
      identity: GradebookIdentity;
      batches: GradebookBatchLite[];
      archives: T[];
    }
  >();
  const ensure = (identity: GradebookIdentity) => {
    const key = duplicateIdentityKey(identity);
    let group = groups.get(key);
    if (!group) {
      group = { identity, batches: [], archives: [] };
      groups.set(key, group);
    }
    return group;
  };

  for (const batch of input.batches) {
    const identity = resolveBatchIdentity(batch, input.identityRows, {
      examComponentIdByExamId: input.examComponentIdByExamId,
      activeYearId: input.activeYearId,
    });
    ensure(identity).batches.push(batch);
  }
  for (const archive of input.archives) {
    ensure({
      classId: archive.classId,
      subjectId: archive.subjectId,
      assessmentKey: archive.assessmentKey,
      schoolYearId: archive.schoolYearId,
    }).archives.push(archive);
  }

  return [...groups.values()].sort((a, b) =>
    duplicateIdentityKey(a.identity).localeCompare(duplicateIdentityKey(b.identity))
  );
}

/**
 * JSON-safe copy for Prisma `Json` columns: Dates become ISO strings,
 * `undefined` becomes absent (never written), arrays/objects recurse.
 * Prisma rejects Date and undefined inside Json inputs.
 */
export function toJsonSafe<T>(value: T): any {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => toJsonSafe(item));
  if (typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item === undefined) continue;
      out[key] = toJsonSafe(item);
    }
    return out;
  }
  return value;
}
