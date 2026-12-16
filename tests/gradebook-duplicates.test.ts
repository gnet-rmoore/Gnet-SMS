/**
 * Gradebook duplicates - pure helpers.
 * Run: npx tsx tests/gradebook-duplicates.test.ts
 */
import { createAssert } from "./helpers/assert.ts";
import {
  CURRENT_YEAR_LITERAL,
  NO_ASSESSMENT,
  UNKNOWN_SUBJECT,
  UNKNOWN_YEAR,
  computeOverlap,
  duplicateIdentityKey,
  groupGradebooks,
  modeOf,
  newestBatchId,
  normalizeAssessmentKey,
  normalizeSchoolYearKey,
  planArchiveRestore,
  resolveBatchIdentity,
  slotKey,
  suggestedKeepBatchId,
  summarizeEntries,
  toJsonSafe,
  type GradebookBatchLite,
  type GradebookEntryLite,
  type GradebookIdentityRow,
} from "../services/academic/src/lib/gradebookDuplicates.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADEBOOK DUPLICATES - PURE HELPERS");
console.log("=========================================\n");

/* --------------------------- identity --------------------------- */

assert(
  normalizeAssessmentKey({ examComponentId: "c1", examId: "e1" }) === "c1",
  "assessment key prefers the component"
);
assert(
  normalizeAssessmentKey({
    examId: "e1",
    examComponentIdByExamId: new Map([["e1", "c1"]]),
  }) === "c1",
  "an exam-level row is normalized onto its exam component"
);
assert(
  normalizeAssessmentKey({ examId: "e1", examComponentIdByExamId: new Map() }) === "e1",
  "an exam without a component keeps its exam id"
);
assert(
  normalizeAssessmentKey({}) === NO_ASSESSMENT,
  "no ids falls back to the no-assessment sentinel"
);

assert(
  normalizeSchoolYearKey("CURRENT_YEAR", "year-1") === "year-1",
  "the legacy CURRENT_YEAR literal maps to the active year"
);
assert(
  normalizeSchoolYearKey("CURRENT_YEAR", null) === CURRENT_YEAR_LITERAL,
  "CURRENT_YEAR stays as-is when the school has no active year"
);
assert(
  normalizeSchoolYearKey("", null) === UNKNOWN_YEAR,
  "a missing year uses the unknown-year sentinel"
);

assert(
  modeOf(["a", "b", "b", "a", "c"], "z") === "a",
  "mode ties break on the smallest value (deterministic)"
);
assert(modeOf([], "z") === "z", "mode of an empty list is the fallback");

function batch(over: Partial<GradebookBatchLite> = {}): GradebookBatchLite {
  return {
    id: "batch-1",
    classId: "class-1",
    subjectId: "subject-1",
    examId: "exam-1",
    examComponentId: "component-1",
    teacherId: "teacher-1",
    status: "SUBMITTED",
    submittedAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function identityRow(over: Partial<GradebookIdentityRow> = {}): GradebookIdentityRow {
  return {
    submissionBatchId: "batch-1",
    schoolYearId: "year-1",
    subjectId: "subject-1",
    examId: "exam-1",
    examComponentId: "component-1",
    ...over,
  };
}

const identityA = resolveBatchIdentity(batch(), [identityRow()], {
  examComponentIdByExamId: new Map(),
  activeYearId: "year-1",
});
const identityB = resolveBatchIdentity(
  batch({ id: "batch-2", teacherId: "teacher-2" }),
  [identityRow({ submissionBatchId: "batch-2" })],
  { examComponentIdByExamId: new Map(), activeYearId: "year-1" }
);
assert(
  duplicateIdentityKey(identityA) === duplicateIdentityKey(identityB),
  "teacher is not part of the identity"
);
assert(
  duplicateIdentityKey(identityA) !==
    duplicateIdentityKey({ ...identityA, classId: "class-2" }),
  "different classes are different identities"
);
assert(
  duplicateIdentityKey(identityA) !==
    duplicateIdentityKey({ ...identityA, schoolYearId: "year-2" }),
  "different school years are different identities"
);

const nullSubjectBatch = batch({ id: "batch-3", subjectId: null, examId: null, examComponentId: null });
const nullSubjectIdentity = resolveBatchIdentity(
  nullSubjectBatch,
  [identityRow({ submissionBatchId: "batch-3", subjectId: "subject-9" })],
  { examComponentIdByExamId: new Map(), activeYearId: "year-1" }
);
assert(
  nullSubjectIdentity.subjectId === "subject-9",
  "a null batch subject falls back to the entries' subject"
);
assert(
  nullSubjectIdentity.assessmentKey === "component-1",
  "a null assessment falls back to the entries' component"
);
assert(
  resolveBatchIdentity(batch({ id: "batch-x", subjectId: null }), [], {
    examComponentIdByExamId: new Map(),
    activeYearId: null,
  }).subjectId === UNKNOWN_SUBJECT,
  "no subject anywhere uses the unknown-subject sentinel"
);

/* ---------------------------- overlap ---------------------------- */

function entry(over: Partial<GradebookEntryLite> = {}): GradebookEntryLite {
  return {
    submissionBatchId: "batch-1",
    studentId: "student-1",
    subjectId: "subject-1",
    examComponentId: "component-1",
    structureColumnId: "column-1",
    ...over,
  };
}

const identical = computeOverlap(
  new Map([
    ["batch-1", [entry(), entry({ studentId: "student-2" })]],
    ["batch-2", [entry(), entry({ studentId: "student-2" })]],
  ])
);
assert(identical.sharedCells === 2, "identical batches share every cell");
assert(identical.excessCopies === 2, "identical batches have one excess per cell");

const disjoint = computeOverlap(
  new Map([
    ["batch-1", [entry()]],
    ["batch-2", [entry({ studentId: "student-9" })]],
  ])
);
assert(disjoint.sharedCells === 0, "disjoint batches share nothing");
assert(disjoint.excessCopies === 0, "disjoint batches have no excess");

const triple = computeOverlap(
  new Map([
    ["batch-1", [entry()]],
    ["batch-2", [entry()]],
    ["batch-3", [entry()]],
  ])
);
assert(triple.excessCopies === 2, "three copies of one cell are two excess copies");
assert(
  triple.overlapByBatch.get("batch-1")?.get("batch-3") === 1,
  "pairwise overlap is symmetric and complete"
);

const internal = computeOverlap(new Map([["batch-1", [entry(), entry()]]]));
assert(
  internal.internalByBatch.get("batch-1") === 1,
  "a cell entered twice in one copy is an internal duplicate"
);
assert(internal.excessCopies === 1, "internal duplicates count as excess too");

/* ---------------------------- newest / keep ---------------------------- */

assert(
  newestBatchId([
    { id: "a", submittedAt: "2026-12-01T00:00:00.000Z" },
    { id: "b", submittedAt: "2026-12-03T00:00:00.000Z" },
    { id: "c", submittedAt: null },
  ]) === "b",
  "newest picks the latest submittedAt"
);
assert(newestBatchId([]) === null, "newest of an empty list is null");

const keepCards = [
  { batchId: "old-release", isReleased: true, acceptedCount: 0, submittedAt: "2026-01-01T00:00:00.000Z", gradeCount: 1 },
  { batchId: "new-approved", isReleased: false, acceptedCount: 40, submittedAt: "2026-12-01T00:00:00.000Z", gradeCount: 40 },
];
assert(
  suggestedKeepBatchId(keepCards) === "old-release",
  "a single released copy is suggested first"
);
assert(
  suggestedKeepBatchId(keepCards.slice(1)) === "new-approved",
  "without a release the most approved copy wins"
);
assert(
  suggestedKeepBatchId([
    { batchId: "a", isReleased: false, acceptedCount: 0, submittedAt: "2026-01-01T00:00:00.000Z", gradeCount: 1 },
    { batchId: "b", isReleased: false, acceptedCount: 0, submittedAt: "2026-02-01T00:00:00.000Z", gradeCount: 1 },
  ]) === "b",
  "without approvals the newest copy wins"
);

/* --------------------------- slot / restore --------------------------- */

const slot = {
  studentId: "student-1",
  subjectId: "subject-1",
  classId: "class-1",
  examId: null as string | null,
  examComponentId: "component-1" as string | null,
  structureColumnId: null as string | null,
};
assert(
  slotKey(slot) === slotKey({ ...slot }),
  "the logical slot key treats NULLs as equal"
);
assert(
  slotKey(slot) !== slotKey({ ...slot, structureColumnId: "column-1" }),
  "a concrete column is a different slot"
);

const relations = {
  subjectIds: new Set(["subject-1"]),
  examIds: new Set<string>(),
  examComponentIds: new Set(["component-1"]),
};
const freePlan = planArchiveRestore({
  snapshotEntries: [{ entry: { ...slot, id: "entry-1" } }],
  existingSlots: new Set(),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  freePlan.restorable.length === 1 && freePlan.restorable[0].useExistingId,
  "a free slot restores and keeps its id"
);

const differentColumnPlan = planArchiveRestore({
  snapshotEntries: [{ entry: { ...slot, id: "entry-1" } }],
  existingSlots: new Set([slotKey({ ...slot, structureColumnId: "other" })]),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  differentColumnPlan.restorable.length === 1,
  "a row in a different column is not the same slot"
);

const logicalConflict = planArchiveRestore({
  snapshotEntries: [{ entry: { ...slot, id: "entry-1" } }],
  existingSlots: new Set([slotKey(slot)]),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  logicalConflict.skipped[0]?.reason === "SLOT_OCCUPIED",
  "an existing row with the same logical slot is a conflict"
);

const missingSubject = planArchiveRestore({
  snapshotEntries: [{ entry: { ...slot, id: "entry-1", subjectId: "gone" } }],
  existingSlots: new Set(),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  missingSubject.skipped[0]?.reason === "MISSING_SUBJECT",
  "a deleted subject skips the entry"
);

const idTakenPlan = planArchiveRestore({
  snapshotEntries: [{ entry: { ...slot, id: "entry-1" } }],
  existingSlots: new Set(),
  existingEntryIds: new Set(["entry-1"]),
  availableRelationIds: relations,
});
assert(
  idTakenPlan.restorable[0]?.useExistingId === false,
  "a taken entry id restores with a new id"
);

const twicePlan = planArchiveRestore({
  snapshotEntries: [
    { entry: { ...slot, id: "entry-1" } },
    { entry: { ...slot, id: "entry-2" } },
  ],
  existingSlots: new Set(),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  twicePlan.restorable.length === 1 &&
    twicePlan.skipped[0]?.entryId === "entry-2" &&
    twicePlan.skipped[0]?.reason === "SLOT_OCCUPIED",
  "the second occurrence of a slot inside the snapshot is skipped"
);

const emptyPlan = planArchiveRestore({
  snapshotEntries: [],
  existingSlots: new Set(),
  existingEntryIds: new Set(),
  availableRelationIds: relations,
});
assert(
  emptyPlan.restorable.length === 0 && emptyPlan.skipped.length === 0,
  "an empty snapshot restores nothing"
);

/* --------------------------- summarize --------------------------- */

const summarized = summarizeEntries([
  { studentId: "s1", structureColumnId: "c1", status: "ACCEPTED", score: 8, maxScore: 10, scorePercent: null, updatedAt: "2026-12-01T00:00:00.000Z" },
  { studentId: "s1", structureColumnId: "c1", status: "SUBMITTED", score: null, maxScore: null, scorePercent: 50, updatedAt: "2026-12-02T00:00:00.000Z" },
  { studentId: "s2", structureColumnId: "c2", status: "REJECTED", score: 0, maxScore: null, scorePercent: null, updatedAt: null },
]);
assert(summarized.gradeCount === 3, "summary counts every mark");
assert(summarized.studentCount === 2, "summary counts distinct students");
assert(summarized.columnCount === 2, "summary counts distinct columns");
assert(
  summarized.statusCounts.ACCEPTED === 1 &&
    summarized.statusCounts.SUBMITTED === 1 &&
    summarized.statusCounts.REJECTED === 1,
  "summary counts each status"
);
assert(summarized.averagePercent === 65, "summary averages the percentage with fallbacks");
assert(
  summarized.internalDuplicateCells === 1,
  "summary flags a cell entered twice in the same copy"
);
assert(
  summarized.lastMarkUpdatedAt === "2026-12-02T00:00:00.000Z",
  "summary keeps the latest mark edit"
);
assert(
  summarizeEntries([]).averagePercent === null,
  "an empty summary has no average (never NaN)"
);

/* --------------------------- JSON safety --------------------------- */

const jsonSafe = toJsonSafe({
  when: new Date("2026-12-16T12:00:00.000Z"),
  missing: undefined,
  list: [{ at: new Date("2026-12-15T00:00:00.000Z") }],
  score: 10,
});
assert(
  jsonSafe.when === "2026-12-16T12:00:00.000Z" && typeof jsonSafe.when === "string",
  "dates become ISO strings for Prisma Json columns"
);
assert(!("missing" in jsonSafe), "undefined keys are dropped from Json values");
assert(
  jsonSafe.list[0].at === "2026-12-15T00:00:00.000Z",
  "nested dates are converted"
);

/* --------------------------- grouping --------------------------- */

const grouped = groupGradebooks({
  batches: [batch({ id: "batch-1" }), batch({ id: "batch-2", teacherId: "teacher-2" })],
  identityRows: [
    identityRow({ submissionBatchId: "batch-1" }),
    identityRow({ submissionBatchId: "batch-2" }),
  ],
  archives: [
    {
      id: "archive-1",
      classId: "class-1",
      subjectId: "subject-1",
      assessmentKey: "component-1",
      schoolYearId: "year-1",
    },
  ],
  examComponentIdByExamId: new Map(),
  activeYearId: "year-1",
});
assert(grouped.length === 1, "live and archived copies of one identity form one group");
assert(grouped[0].batches.length === 2, "the group keeps every live copy");
assert(grouped[0].archives.length === 1, "the group keeps archived copies");
assert(
  grouped[0].archives[0].id === "archive-1",
  "the generic archive shape is preserved for the caller"
);

summary("gradebook-duplicates");
