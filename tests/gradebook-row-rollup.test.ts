/**
 * One-student gradebook rollup (points + weighted total).
 * Run: npx tsx tests/gradebook-row-rollup.test.ts
 */
import type { AssessmentGradeCell } from "../src/features/gradebook/api.ts";
import { computeRowRollup } from "../src/features/gradebook/lib/rowRollup.ts";
import {
  DEFAULT_ASSESSMENT_STRUCTURE,
  parseAssessmentStructure,
} from "../src/lib/assessmentStructure.ts";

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
console.log(" GRADEBOOK ROW ROLLUP TESTS");
console.log("=========================================\n");

const cell = (grade: number | null): AssessmentGradeCell => ({
  grade,
  status: "DRAFT",
  isLocked: false,
  isIncomplete: false,
  incompleteNote: null,
  entryId: null,
});

// Default structure: HW 20% /10, QZ 20% /10, CW 10% /10, EXAM 50% /50.
const rollup = computeRowRollup(
  { hw: cell(5), qz: cell(6), cw: cell(6) },
  DEFAULT_ASSESSMENT_STRUCTURE
);
assert(rollup.earned === 17 && rollup.possible === 30, "5,6,6 counts as 17/30 points");
assert(rollup.total === 56, "5,6,6 weighted total is 56%");
assert(rollup.entered === 3 && rollup.columnCount === 4, "3 of 4 columns entered");

// The reported case: max 6 with 60/15/15 weights shows 88.9%.
const weightedCols = parseAssessmentStructure(
  JSON.stringify([
    { id: "a", shortCode: "A", weightPct: 60, maxScore: 6, isActive: true },
    { id: "b", shortCode: "B", weightPct: 15, maxScore: 6, isActive: true },
    { id: "c", shortCode: "C", weightPct: 15, maxScore: 6, isActive: true },
  ])
).columns;
const reported = computeRowRollup({ a: cell(5), b: cell(6), c: cell(6) }, weightedCols);
assert(reported.total === 88.9, "the reported weighted value is 88.9%");
assert(reported.earned === 17 && reported.possible === 18, "the same row shows 17/18, not 88.9");

// Blocked rows (stream enforcement on, student has no stream).
const blocked = computeRowRollup(
  { hw: cell(5) },
  DEFAULT_ASSESSMENT_STRUCTURE,
  true
);
assert(blocked.total === null && blocked.earned === 0, "blocked row has no total");

// Empty / cleared cells do not count as zero.
const empty = computeRowRollup({ hw: cell(null), qz: undefined }, DEFAULT_ASSESSMENT_STRUCTURE);
assert(empty.total === null && empty.earned === 0 && empty.entered === 0, "empty cells are ignored");

const cleared = computeRowRollup(
  { hw: cell("" as unknown as number), qz: cell(10) },
  DEFAULT_ASSESSMENT_STRUCTURE
);
assert(cleared.total === 100 && cleared.earned === 10, "empty string is not counted as 0");

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All gradebook row rollup tests passed");
console.log("=========================================\n");
