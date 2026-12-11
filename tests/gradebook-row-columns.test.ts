/**
 * Per-student gradebook column resolution (Arts/Science streams).
 * Run: npx tsx tests/gradebook-row-columns.test.ts
 */
import type { AssessmentStructureColumn } from "../src/lib/assessmentStructure.ts";
import { columnsForStudentRow } from "../src/features/gradebook/lib/rowColumns.ts";
import { isMissingGrade } from "../src/features/gradebook/lib/missingGrades.ts";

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
console.log(" GRADEBOOK ROW COLUMNS TESTS");
console.log("=========================================\n");

const col = (
  id: string,
  maxScore: number,
  weightPct: number,
  isActive = true
): AssessmentStructureColumn => ({
  id,
  shortCode: id.toUpperCase(),
  weightPct,
  maxScore,
  isActive,
});

// Merged display list (first stream wins per id), as the API returns it.
const merged = [
  col("hw", 6, 50),
  col("qz", 6, 25),
  col("lab", 10, 25),
  col("exam", 50, 50),
];
const streamStructures = {
  ARTS: [col("hw", 6, 50), col("qz", 6, 25), col("lab", 10, 25)],
  SCIENCE: [col("hw", 10, 20), col("qz", 10, 30), col("exam", 50, 50)],
};

const science = columnsForStudentRow(
  { stream: "SCIENCE", structureColumnIds: ["hw", "qz", "exam"] },
  merged,
  streamStructures,
  true
);
assert(
  science.map((c) => c.id).join(",") === "hw,qz,exam",
  "science row only gets science columns"
);
assert(
  science.find((c) => c.id === "hw")?.maxScore === 10 &&
    science.find((c) => c.id === "hw")?.weightPct === 20,
  "science row uses science max/weight, not the merged arts values"
);

const arts = columnsForStudentRow(
  { stream: "ARTS", structureColumnIds: ["hw", "qz", "lab"] },
  merged,
  streamStructures,
  true
);
assert(
  arts.find((c) => c.id === "hw")?.maxScore === 6 &&
    arts.find((c) => c.id === "hw")?.weightPct === 50,
  "arts row keeps arts max/weight"
);

const noIds = columnsForStudentRow({ stream: "SCIENCE" }, merged, streamStructures, true);
assert(noIds.length === 3, "row without ids gets the whole stream structure");

const notEnforced = columnsForStudentRow(
  { stream: "SCIENCE", structureColumnIds: ["hw"] },
  merged,
  streamStructures,
  false
);
assert(
  notEnforced.length === merged.length && notEnforced[0].maxScore === 6,
  "without stream enforcement the merged list is used"
);

const missingTrack = columnsForStudentRow(
  { stream: "SCIENCE", structureColumnIds: ["hw"] },
  merged,
  {},
  true
);
assert(missingTrack.length === 1 && missingTrack[0].maxScore === 6, "missing track falls back to merged");

const inactive = columnsForStudentRow(
  { stream: "ARTS", structureColumnIds: ["hw", "qz"] },
  merged,
  { ARTS: [col("hw", 6, 50), col("qz", 6, 25, false)] },
  true
);
assert(inactive.map((c) => c.id).join(",") === "hw", "inactive columns are filtered");

assert(isMissingGrade(null), "missing filter: null is missing");
assert(isMissingGrade(undefined), "missing filter: undefined is missing");
assert(isMissingGrade(""), "missing filter: empty string is missing");
assert(isMissingGrade(" "), "missing filter: whitespace is missing");
assert(isMissingGrade(0), "missing filter: zero is missing");
assert(isMissingGrade("0"), "missing filter: string zero is missing");
assert(!isMissingGrade(5), "missing filter: a real score is not missing");
assert(!isMissingGrade("85"), "missing filter: a numeric string score is not missing");

// Shared "All students" subject: the sheet passes no stream structures, so an
// Arts and a Science student in the same class both get exactly the Default list.
const sharedDefault = [col("hw", 10, 40), col("qz", 10, 60)];
const sharedArts = columnsForStudentRow(
  { stream: "ARTS", structureColumnIds: ["hw", "qz"] },
  sharedDefault,
  undefined,
  true
);
const sharedScience = columnsForStudentRow(
  { stream: "SCIENCE", structureColumnIds: ["hw", "qz"] },
  sharedDefault,
  undefined,
  true
);
assert(
  sharedArts.map((c) => c.id).join(",") === "hw,qz" &&
    sharedScience.map((c) => c.id).join(",") === "hw,qz",
  "a shared subject shows the same Default columns for both streams"
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All gradebook row column tests passed");
console.log("=========================================\n");
