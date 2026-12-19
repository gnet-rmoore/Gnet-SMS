/**
 * Exam result rollup (G-03).
 * Run: npx tsx tests/exam-results.test.ts
 */
import {
  computeExamResults,
  type ExamResultGradeEntry,
} from "../services/academic/src/lib/examResults.ts";
import type { AssessmentStructureColumn } from "../services/academic/src/lib/assessmentStructure.ts";
import type { ScoreScale } from "../services/academic/src/lib/resultsSummaryMath.ts";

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
console.log(" EXAM RESULTS ROLLUP TESTS");
console.log("=========================================\n");

const columns: AssessmentStructureColumn[] = [
  { id: "hw", shortCode: "HW", weightPct: 50, maxScore: 10, componentType: "ASSIGNMENT", isActive: true },
  { id: "exam", shortCode: "EXAM", weightPct: 50, maxScore: 50, componentType: "EXAM", isActive: true },
];
const columnsFor = () => columns;

const scales: ScoreScale[] = [
  { minScore: 90, maxScore: 100, gradeLetter: "A" },
  { minScore: 80, maxScore: 89, gradeLetter: "B" },
  { minScore: 70, maxScore: 79, gradeLetter: "C" },
  { minScore: 60, maxScore: 69, gradeLetter: "D" },
  { minScore: 0, maxScore: 59, gradeLetter: "F" },
];

// Newest-first, as the service query returns them.
let clock = Date.parse("2026-01-01T00:00:00Z");
function entry(
  over: Partial<ExamResultGradeEntry> &
    Pick<ExamResultGradeEntry, "studentId" | "subjectId" | "structureColumnId" | "score">
): ExamResultGradeEntry {
  clock -= 60_000;
  return {
    examComponentId: "comp-1",
    subjectName: over.subjectId,
    updatedAt: new Date(clock),
    ...over,
  };
}

const students = new Map(
  ["A", "B", "C", "D"].map((id) => [
    id,
    { id, name: `Student ${id}`, email: `${id.toLowerCase()}@school.test`, photoUrl: null },
  ])
);

const entries: ExamResultGradeEntry[] = [
  // C Math: exam column left empty -> excluded, not a zero, and incomplete.
  entry({ studentId: "C", subjectId: "Math", structureColumnId: "hw", score: 10 }),
  entry({ studentId: "C", subjectId: "Math", structureColumnId: "exam", score: null }),
  entry({ studentId: "C", subjectId: "English", structureColumnId: "hw", score: 10 }),
  entry({ studentId: "C", subjectId: "English", structureColumnId: "exam", score: 50 }),
  entry({ studentId: "C", subjectId: "Science", structureColumnId: "hw", score: 10 }),
  entry({ studentId: "C", subjectId: "Science", structureColumnId: "exam", score: 50 }),

  // B Math: duplicate HW rows -> newest (9/10) wins, never averaged.
  entry({ studentId: "B", subjectId: "Math", structureColumnId: "hw", score: 9 }),
  entry({ studentId: "B", subjectId: "Math", structureColumnId: "hw", score: 1 }),
  entry({ studentId: "B", subjectId: "Math", structureColumnId: "exam", score: 45 }),
  entry({ studentId: "B", subjectId: "English", structureColumnId: "hw", score: 7 }),
  entry({ studentId: "B", subjectId: "English", structureColumnId: "exam", score: 35 }),
  entry({ studentId: "B", subjectId: "Science", structureColumnId: "hw", score: 8 }),
  entry({ studentId: "B", subjectId: "Science", structureColumnId: "exam", score: 40 }),

  // A and B tie on 80 overall.
  entry({ studentId: "A", subjectId: "Math", structureColumnId: "hw", score: 8 }),
  entry({ studentId: "A", subjectId: "Math", structureColumnId: "exam", score: 40 }),
  entry({ studentId: "A", subjectId: "English", structureColumnId: "hw", score: 8 }),
  entry({ studentId: "A", subjectId: "English", structureColumnId: "exam", score: 40 }),
  entry({ studentId: "A", subjectId: "Science", structureColumnId: "hw", score: 8 }),
  entry({ studentId: "A", subjectId: "Science", structureColumnId: "exam", score: 40 }),

  entry({ studentId: "D", subjectId: "Math", structureColumnId: "hw", score: 5 }),
  entry({ studentId: "D", subjectId: "Math", structureColumnId: "exam", score: 25 }),
  entry({ studentId: "D", subjectId: "English", structureColumnId: "hw", score: 5 }),
  entry({ studentId: "D", subjectId: "English", structureColumnId: "exam", score: 25 }),
  entry({ studentId: "D", subjectId: "Science", structureColumnId: "hw", score: 5 }),
  entry({ studentId: "D", subjectId: "Science", structureColumnId: "exam", score: 25 }),
];

const rows = computeExamResults({ entries, columnsFor, students, scales });
const byId = new Map(rows.map((row) => [row.studentId, row]));

// Normalization across different maxima: (80% * 50 + 80% * 50) / 100 = 80.
assert(byId.get("A")!.subjects.find((s) => s.subjectId === "Math")!.percent === 80,
  "different column maxima are normalized, not summed (Math A = 80)");
assert(byId.get("A")!.average === 80, "overall average is the mean of subject percentages");

// Null score is excluded from the rollup, not treated as zero.
const cMath = byId.get("C")!.subjects.find((s) => s.subjectId === "Math")!;
assert(cMath.percent === 100, "null column is excluded instead of counting as 0");
assert(cMath.incomplete && cMath.scoredColumns === 1 && cMath.expectedColumns === 2,
  "null column is reported as incomplete with its denominator");
assert(byId.get("C")!.incompleteCount === 1, "incomplete subjects are counted on the student row");

// One row per student × subject, newest duplicate wins.
assert(byId.get("A")!.subjects.length === 3, "one subject row per student × subject");
assert(byId.get("B")!.subjects.find((s) => s.subjectId === "Math")!.percent === 90,
  "duplicate slot rows use the newest entry (9/10), never an average of 9 and 1");

// Legend letters.
assert(byId.get("C")!.grade === "A", "letter comes from the school legend (100 -> A)");
assert(byId.get("A")!.grade === "B" && byId.get("B")!.grade === "B", "ties share the same letter (80 -> B)");
assert(byId.get("D")!.grade === "F", "low average gets the legend's F band (50)");

// Competition ranking with ties: 100 -> 1, 80, 80 -> 2, 2, 50 -> 4.
assert(
  rows.map((row) => `${row.studentId}:${row.position}`).join(",") === "C:1,A:2,B:2,D:4",
  "competition ranking shares tied positions and skips the next (1,2,2,4)"
);
assert(
  rows.filter((row) => row.average === 80).map((row) => row.studentId).join(",") === "A,B",
  "tied students are ordered by name for a stable secondary sort"
);

// No legend configured: fall back to the default banding instead of a blank grade.
const noLegend = computeExamResults({ entries, columnsFor, students });
assert(noLegend.find((row) => row.studentId === "D")!.grade === "D",
  "without a legend the default banding is used (50 -> D)");

if (failed) {
  console.error(`\n${failed} exam-results assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam-results tests passed.");
