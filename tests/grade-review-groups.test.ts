/**
 * Grade Review grouping helpers (stream tabs + column groups).
 * Run: npx tsx tests/grade-review-groups.test.ts
 */
import {
  displayScore,
  filterByStreamTab,
  groupGradesByColumn,
  reviewStreamTabs,
  type ReviewGrade,
} from "../src/features/grade-review/types.ts";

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
console.log(" GRADE REVIEW GROUPS TESTS");
console.log("=========================================\n");

const grade = (over: Partial<ReviewGrade>): ReviewGrade => ({
  id: over.id || "g",
  status: "SUBMITTED",
  enteredAt: "2026-01-01T00:00:00.000Z",
  studentId: "s",
  classId: "c",
  ...over,
});

const hw = {
  id: "hw",
  shortCode: "HW",
  label: "Homework",
  maxScore: 10,
  weightPct: 20,
};

const grades: ReviewGrade[] = [
  grade({ id: "1", student: { id: "s1", name: "A", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw, score: 5 }),
  grade({ id: "2", student: { id: "s2", name: "B", stream: "SCIENCE" }, structureColumnId: "lab", structureColumn: { ...hw, id: "lab", shortCode: "LAB", maxScore: 20 }, score: 15 }),
  grade({ id: "3", student: { id: "s3", name: "C", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw, score: 10 }),
  grade({ id: "4", student: { id: "s4", name: "D" }, structureColumnId: null, score: 88 }),
];

const tabs = reviewStreamTabs(grades);
assert(tabs[0].key === "ALL" && tabs[0].count === 4, "ALL tab counts every row");
assert(tabs.find((t) => t.key === "ARTS")?.count === 2, "Arts tab counts arts rows");
assert(tabs.find((t) => t.key === "SCIENCE")?.count === 1, "Science tab counts science rows");
assert(tabs.find((t) => t.key === "UNASSIGNED")?.count === 1, "unassigned tab counts rows without a stream");

assert(filterByStreamTab(grades, "ARTS").length === 2, "stream tab filters rows");
assert(filterByStreamTab(grades, "UNASSIGNED")[0].id === "4", "unassigned includes missing streams");
assert(filterByStreamTab(grades, "ALL").length === 4, "ALL does not filter");

const groups = groupGradesByColumn(filterByStreamTab(grades, "ARTS"));
assert(groups.length === 1 && groups[0].grades.length === 2, "same column is one group");
assert(groups[0].column?.shortCode === "HW", "group carries the column metadata");

const mixedGroups = groupGradesByColumn(grades);
assert(mixedGroups.length === 3, "different columns are separate groups");
assert(
  mixedGroups[0].columnId === "hw" && mixedGroups[1].columnId === "lab",
  "groups keep first-seen order"
);
assert(mixedGroups[0].grades.length === 2, "same column and semantics merge");

const sharedGroups = groupGradesByColumn([
  grade({ id: "x1", student: { id: "a", name: "A", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw }),
  grade({ id: "x2", student: { id: "b", name: "B", stream: "SCIENCE" }, structureColumnId: "hw", structureColumn: { ...hw, maxScore: 6, weightPct: 50 } }),
]);
assert(sharedGroups.length === 2, "a shared column id with different stream semantics splits");
assert(sharedGroups[0].key !== sharedGroups[1].key, "split groups have distinct keys");

assert(displayScore(grades[0]) === "5/10 (50%)", "points display with column max");
assert(displayScore(grades[3]) === "88%", "legacy score stays a percentage");
assert(
  displayScore(grade({ score: 7, structureColumnId: "hw" })) === "7% · hw",
  "a structure id without metadata is shown without inventing a max"
);
assert(displayScore(grade({ score: null })) === "—", "missing score shows a dash");

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All grade review group tests passed");
console.log("=========================================\n");
