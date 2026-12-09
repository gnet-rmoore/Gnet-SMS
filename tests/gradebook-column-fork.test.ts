/**
 * Column fork planning + shared-id conflict detection.
 * Run: npx tsx tests/gradebook-column-fork.test.ts
 */
import { planForkEntries, type ForkGradeRow } from "../services/academic/src/lib/columnFork.ts";
import {
  sharedGradebookIdConflicts,
  type GradebookDocument,
} from "../src/lib/gradebookConfig.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" GRADEBOOK COLUMN FORK TESTS");
console.log("=========================================\n");

const entry = (over: Partial<ForkGradeRow>): ForkGradeRow => ({
  id: over.id || "e",
  studentId: "s",
  examId: "exam",
  subjectId: "sub",
  classId: "class",
  examComponentId: "comp",
  structureColumnId: "hw",
  score: 5,
  status: "SUBMITTED",
  ...over,
});

const entries: ForkGradeRow[] = [
  entry({ id: "a1", studentId: "arts1" }),
  entry({ id: "a2", studentId: "arts2" }),
  entry({ id: "s1", studentId: "sci1" }),
  entry({ id: "u1", studentId: "none1" }),
];
const studentStreams = new Map<string, "ARTS" | "SCIENCE" | null>([
  ["arts1", "ARTS"],
  ["arts2", "ARTS"],
  ["sci1", "SCIENCE"],
  ["none1", null],
]);
const targetRows = [
  { id: "t1", studentId: "arts1", examId: "exam", subjectId: "sub", classId: "class", examComponentId: "comp", structureColumnId: "hw-arts" },
];

const plan = planForkEntries({
  entries,
  studentStreams,
  targetRows,
  fromColumnId: "hw",
  stream: "ARTS",
});
assert(plan.total === 4, "all entries on the old column are counted");
assert(plan.inStream.length === 2, "only arts entries are in the forked stream");
assert(plan.migratable.length === 1 && plan.migratable[0].id === "a2", "the conflicting slot is skipped");
assert(plan.conflicts === 1, "conflicts are reported");
assert(plan.unassigned === 1, "students without a stream are counted separately");
assert(plan.otherStream === 1, "the other stream is never migrated");

const otherComponent = planForkEntries({
  entries,
  studentStreams,
  targetRows: [{ ...targetRows[0], examComponentId: "other" }],
  fromColumnId: "hw",
  stream: "ARTS",
});
assert(otherComponent.migratable.length === 2, "a different assessment slot is not a conflict");

const noStreams = planForkEntries({
  entries,
  studentStreams: new Map(),
  targetRows: [],
  fromColumnId: "hw",
  stream: "SCIENCE",
});
assert(noStreams.migratable.length === 0 && noStreams.unassigned === 4, "unknown streams are never migrated");

const document: GradebookDocument = {
  default: [{ id: "hw", shortCode: "HW", weightPct: 20, maxScore: 10, isActive: true }],
  tracks: {
    ARTS: [{ id: "hw", shortCode: "HW", weightPct: 50, maxScore: 6, isActive: true }],
    SCIENCE: [{ id: "hw", shortCode: "HW", weightPct: 20, maxScore: 10, isActive: true }],
  },
};
assert(sharedGradebookIdConflicts(document, "ARTS").has("hw"), "arts sees the shared id as conflicting");
assert(sharedGradebookIdConflicts(document, "SCIENCE").has("hw"), "science sees the shared id as conflicting");
assert(sharedGradebookIdConflicts(document, "DEFAULT").has("hw"), "default sees the shared id as conflicting");

const same: GradebookDocument = {
  default: [{ id: "hw", shortCode: "HW", weightPct: 20, maxScore: 10, isActive: true }],
  tracks: {
    ARTS: [{ id: "hw", shortCode: "HW", weightPct: 20, maxScore: 10, isActive: true }],
  },
};
assert(sharedGradebookIdConflicts(same, "ARTS").size === 0, "identical semantics are not a conflict");

const unique: GradebookDocument = {
  default: [{ id: "hw", shortCode: "HW", weightPct: 20, maxScore: 10, isActive: true }],
  tracks: { ARTS: [{ id: "qz", shortCode: "QZ", weightPct: 50, maxScore: 6, isActive: true }] },
};
assert(sharedGradebookIdConflicts(unique, "ARTS").size === 0, "different ids are not a conflict");

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All gradebook column fork tests passed");
console.log("=========================================\n");


