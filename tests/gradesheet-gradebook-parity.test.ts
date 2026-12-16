/**
 * Gradebook <-> Gradesheet parity.
 * Run: npx tsx tests/gradesheet-gradebook-parity.test.ts
 *
 * The printed Midterm/Final total on a grade sheet must be the same number the
 * Gradebook's Total column shows for that student, subject and assessment.
 */
import { assembleGradeSheetData } from "../src/features/gradesheets/assembleGradeSheet.ts";
import { buildRosterGradeSheets } from "../src/features/gradesheets/documentSheet.ts";
import { computeAssessmentTotal } from "../src/lib/assessmentStructure.ts";
import { summarizeStudentOutcomes } from "../services/academic/src/lib/gradeReviewReportMath.ts";
import {
  assessmentCellsForStudent,
  assessmentExamColumn,
  assessmentTotalForStudent,
} from "../services/academic/src/lib/assessmentRollup.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" GRADEBOOK / GRADESHEET PARITY TESTS");
console.log("=========================================\n");

const structure = [
  { id: "hw", shortCode: "HW", weightPct: 40, maxScore: 10 },
  { id: "ex", shortCode: "EXAM", componentType: "EXAM", weightPct: 60, maxScore: 50 },
];

// --- duplicate rows: newest wins, never averaged ---------------------------
const duplicated = [
  { studentId: "s1", structureColumnId: "hw", score: 9 }, // newest (query order)
  { studentId: "s1", structureColumnId: "hw", score: 2 }, // stale duplicate
  { studentId: "s1", structureColumnId: "ex", score: 44 },
];
check(
  assessmentTotalForStudent({ entries: duplicated, columns: structure, studentId: "s1" }) === 88.8,
  "newest row per column wins (88.8, not an average with the stale 2)"
);

// --- legacy single score maps onto the exam column as raw points ----------
const legacyOnly = [{ studentId: "s1", structureColumnId: null, score: 40 }];
check(
  assessmentExamColumn(structure)?.id === "ex",
  "legacy score targets the exam column"
);
check(
  assessmentTotalForStudent({ entries: legacyOnly, columns: structure, studentId: "s1" }) === 80,
  "legacy score is normalized by the exam column max (40/50 = 80%)"
);

// --- legacy never overrides an entered exam score --------------------------
const bothExam = [
  { studentId: "s1", structureColumnId: "ex", score: 44 },
  { studentId: "s1", structureColumnId: null, score: 10 },
];
check(
  assessmentTotalForStudent({ entries: bothExam, columns: structure, studentId: "s1" }) === 88,
  "legacy score does not override an entered exam cell"
);

// --- the Gradebook formula and the shared helper agree --------------------
const cells = assessmentCellsForStudent({
  entries: duplicated,
  columns: structure,
  studentId: "s1",
});
const gradebookScores: Record<string, number | null> = {};
for (const column of structure) gradebookScores[column.id] = cells[column.id]?.score ?? null;
check(
  computeAssessmentTotal(gradebookScores, structure) ===
    assessmentTotalForStudent({ entries: duplicated, columns: structure, studentId: "s1" }),
  "shared helper equals the Gradebook's computeAssessmentTotal"
);

// --- the Gradesheet prints the Gradebook number ---------------------------
const sheetEntry = (overrides: Record<string, unknown>) => ({
  subject: { id: "subj-tech", name: "Technology", code: "TECH" },
  examComponentId: "comp-1",
  examComponent: { shortCode: "MID", componentType: "MIDTERM" },
  ...overrides,
});

const matched = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  grades: [
    sheetEntry({ score: 9, structureColumnId: "hw" }),
    sheetEntry({ score: 44, structureColumnId: "ex" }),
  ],
});
check(
  matched.subjects[0].assessmentTotals?.["comp-1"] === 88.8,
  `matching structure prints the Gradebook total (${matched.subjects[0].assessmentTotals?.["comp-1"]})`
);

const mismatched = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  grades: [
    sheetEntry({ score: 9, structureColumnId: "old-hw" }),
    sheetEntry({ score: 44, structureColumnId: "old-ex" }),
  ],
});
check(
  mismatched.subjects[0].assessmentTotals?.["comp-1"] === null,
  "unmatched structure prints a blank, not an average of raw points"
);
check(
  (mismatched.warnings || []).some((w) => w.code === "UNRESOLVED_ASSESSMENT_TOTAL"),
  "unmatched structure is reported as a warning"
);

const partial = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  grades: [
    sheetEntry({ score: 9, structureColumnId: "hw" }),
    sheetEntry({ score: 44, structureColumnId: "old-ex" }),
  ],
});
check(
  partial.subjects[0].assessmentTotals?.["comp-1"] === 90,
  `partially matched structure uses the matched columns only (${partial.subjects[0].assessmentTotals?.["comp-1"]})`
);

const serverTotal = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  gradebookTotals: { "comp-1": { "subj-tech": 88 } },
  grades: [
    sheetEntry({ score: 9, structureColumnId: "old-hw" }),
    sheetEntry({ score: 44, structureColumnId: "old-ex" }),
  ],
});
check(
  serverTotal.subjects[0].assessmentTotals?.["comp-1"] === 88,
  "the Gradebook total from the roster is printed verbatim"
);

// --- exact identity: never by code or position ----------------------------
const otherSubjectTotal = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  // Same subject CODE, different subject id: must not be applied.
  gradebookTotals: { "comp-1": { "subj-bio": 88 } },
  grades: [sheetEntry({ score: 9, structureColumnId: "old-hw" })],
});
check(
  otherSubjectTotal.subjects[0].assessmentTotals?.["comp-1"] !== 88,
  "a total keyed by another subject id is never applied"
);

const sameCode = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  grades: [
    sheetEntry({ score: 9, structureColumnId: "hw", subject: { id: "s1", name: "Technology", code: "TECH" } }),
    sheetEntry({ score: 44, structureColumnId: "ex", subject: { id: "s2", name: "Technology", code: "TECH" } }),
  ],
});
check(
  sameCode.subjects.length === 2,
  "two subjects sharing a code keep separate rows and marks"
);

const sameId = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  grades: [
    sheetEntry({ score: 9, structureColumnId: "hw", subject: { id: "s1", name: "Technology", code: "TECH" } }),
    sheetEntry({ score: 44, structureColumnId: "ex", subject: { id: "s1", name: "Technology", code: "TECH-OLD" } }),
  ],
});
check(
  sameId.subjects.length === 1 &&
    sameId.subjects[0].assessmentTotals?.["comp-1"] === 88.8,
  "one row per subject id even when its code differs between classes"
);

const strictMissing = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Midterm",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [{ id: "comp-1", label: "Midterm", shortLabel: "Midterm" }],
  gradebookTotals: {},
  grades: [sheetEntry({ score: 9, structureColumnId: "hw" })],
});
check(
  strictMissing.subjects[0].assessmentTotals?.["comp-1"] === 90,
  "a missing identity falls back to the matched-column total, never a raw average"
);

// --- the whole chain: roster item -> buildRosterGradeSheets ----------------
const rosterBuilt = buildRosterGradeSheets({
  roster: [
    {
      id: "s1",
      name: "Josephus",
      stream: null,
      assessmentTotals: { "comp-1": { "subj-tech": 88 } },
      grades: [
        {
          score: 9,
          structureColumnId: "old-hw",
          examComponentId: "comp-1",
          examId: "exam-1",
          subject: { id: "subj-tech", name: "Technology", code: "TECH" },
          classroom: { name: "Grade 12" },
        },
      ],
    },
  ],
  examId: "exam-1",
  exam: { id: "exam-1", title: "Midterm", startDate: "2026-03-01" },
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  periodSettings: { mode: "SINGLE", assessmentIds: [] },
  currentAssessmentId: "comp-1",
});
const builtData = rosterBuilt.sheets.get("s1")?.data;
check(
  builtData?.subjects[0]?.assessmentTotals?.["comp-1"] === 88,
  `buildRosterGradeSheets forwards the Gradebook total (${builtData?.subjects[0]?.assessmentTotals?.["comp-1"]})`
);

// --- one average rule across surfaces -------------------------------------
const twoAssessments = assembleGradeSheetData({
  studentName: "Josephus",
  examTitle: "Term 1",
  examDate: "2026-03-01T00:00:00.000Z",
  school: {
    name: "Test Academy",
    gradebookConfig: JSON.stringify({ categories: structure }),
    streamEnforcement: false,
  },
  assessments: [
    { id: "comp-1", label: "Midterm", shortLabel: "Midterm" },
    { id: "comp-2", label: "Final", shortLabel: "Final" },
  ],
  gradebookTotals: { "comp-1": { "subj-tech": 88 }, "comp-2": { "subj-tech": 90 } },
  grades: [
    sheetEntry({ score: 9, structureColumnId: "hw" }),
    sheetEntry({ score: 9, structureColumnId: "hw", examComponentId: "comp-2" }),
  ],
});
const reviewOutcome = summarizeStudentOutcomes([
  { studentId: "s1", subjectId: "subj-tech", componentId: "comp-1", weightPct: 40, percent: 88 },
  { studentId: "s1", subjectId: "subj-tech", componentId: "comp-2", weightPct: 60, percent: 90 },
]).get("s1")!;
check(
  twoAssessments.subjects[0].total === 89 &&
    reviewOutcome.subjectAverages["subj-tech"] === 89,
  `Grade Sheet and Grade Review print the same subject average ((88+90)/2 = 89; sheet ${twoAssessments.subjects[0].total}, review ${reviewOutcome.subjectAverages["subj-tech"]})`
);

if (failed) {
  console.error(`\n${failed} parity check(s) failed`);
  process.exit(1);
}
console.log("\nAll parity checks passed.");