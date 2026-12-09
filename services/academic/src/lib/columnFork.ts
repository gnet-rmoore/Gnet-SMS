/**
 * Pure planning helpers for forking a shared gradebook column id.
 *
 * A column id can be shared by the Arts and Science structures. When their
 * meaning diverges, the admin forks it for one stream: entries for that
 * stream move to a new id, the other stream keeps the old one.
 */

export type ForkGradeRow = {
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

export type ForkTargetRow = Pick<
  ForkGradeRow,
  "id" | "studentId" | "examId" | "subjectId" | "classId" | "examComponentId" | "structureColumnId"
>;

export type ForkPlan = {
  /** All entries on the old column (both streams). */
  total: number;
  /** Entries whose student is in the stream being forked. */
  inStream: ForkGradeRow[];
  /** Entries that can safely move (no target entry in the same slot). */
  migratable: ForkGradeRow[];
  /** In-stream entries skipped because the target slot already exists. */
  conflicts: number;
  /** Entries whose student has no stream (never moved). */
  unassigned: number;
  /** Entries belonging to the other stream (never moved). */
  otherStream: number;
};

/** The unique GradeEntry slot, with the column id parameterized. */
export function gradeSlotKey(entry: ForkTargetRow, columnId: string): string {
  return [
    entry.examId ?? "",
    entry.studentId,
    entry.subjectId,
    entry.classId,
    entry.examComponentId ?? "",
    columnId,
  ].join("|");
}

export function planForkEntries(input: {
  entries: ForkGradeRow[];
  /** Student id → ARTS | SCIENCE | null. */
  studentStreams: Map<string, "ARTS" | "SCIENCE" | null>;
  /** Existing entries on the target column (for conflict detection). */
  targetRows: ForkTargetRow[];
  fromColumnId: string;
  stream: "ARTS" | "SCIENCE";
}): ForkPlan {
  const { entries, studentStreams, targetRows, fromColumnId, stream } = input;
  const inStream: ForkGradeRow[] = [];
  let unassigned = 0;
  for (const entry of entries) {
    const studentStream = studentStreams.get(entry.studentId) ?? null;
    if (studentStream === stream) inStream.push(entry);
    else if (!studentStream) unassigned++;
  }
  const taken = new Set(targetRows.map((entry) => gradeSlotKey(entry, fromColumnId)));
  const migratable = inStream.filter(
    (entry) => !taken.has(gradeSlotKey(entry, fromColumnId))
  );
  return {
    total: entries.length,
    inStream,
    migratable,
    conflicts: inStream.length - migratable.length,
    unassigned,
    otherStream: entries.length - inStream.length - unassigned,
  };
}
