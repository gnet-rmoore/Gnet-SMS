/**
 * Grade Review Reports - formatted Excel export.
 * Run: npx tsx tests/grade-review-report-excel.test.ts
 */
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  buildExcelReport,
  excelReportBytes,
  safeSheetName,
} from "../src/features/grade-review/reports/lib/excelReport.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("sheet names stay valid for Excel", () => {
  assert.equal(safeSheetName("Pass/Fail: [draft]"), "Pass Fail   draft ");
  assert.ok(safeSheetName("x".repeat(60)).length <= 31);
  assert.equal(safeSheetName(""), "Sheet");
});

const scope = {
  schoolId: "s",
  schoolName: "Test Academy",
  schoolSlug: "test",
  schoolYearId: "y",
  schoolYearKey: "2026",
  schoolYearLabel: "2026-2027",
  patternType: "TERM",
  periodKindLabel: "Term",
  scopeType: "PERIOD" as const,
  periodId: "p1",
  periodLabel: "Term 1",
  examComponentId: null,
  componentLabel: null,
  dateFrom: null,
  dateTo: null,
  statusMode: "PROVISIONAL" as const,
  threshold: 60,
  filters: { subjectId: "subj-1" },
};

const sections = {
  submission: {
    expectedCells: 40,
    submittedCells: 30,
    unsubmittedCells: 10,
    missingCells: 4,
    draftCells: 6,
    returnedCells: 0,
    submittedPct: 75,
    unsubmittedPct: 25,
    studentsWithCompleteSubmissions: 2,
    studentsWithPartialSubmissions: 1,
    studentsWithNoSubmissions: 0,
    byComponent: [{ examComponentId: "c1", label: "Midterm", expected: 40, submitted: 30, pct: 75 }],
    byStream: [],
  },
  passFail: {
    threshold: 60,
    mode: "PROVISIONAL",
    definition: "OVERALL",
    roster: 10,
    graded: 8,
    passed: 6,
    failed: 2,
    ungraded: 2,
    incompleteOnly: 0,
    passPctOfGraded: 75,
    failPctOfGraded: 25,
    passPctOfRoster: 60,
    failPctOfRoster: 20,
    ungradedPctOfRoster: 20,
    averageScore: 71.5,
    medianScore: 72,
    highestScore: 95,
    lowestScore: 40,
    letterDistribution: [{ letter: "B", count: 4, pct: 50 }],
  },
  trend: [],
  breakdowns: {
    DIVISION: [
      { dimension: "DIVISION", key: "d1", label: "Primary", roster: 10, graded: 8, passed: 6, failed: 2, ungraded: 2, passPctOfGraded: 75, failPctOfGraded: 25, averageScore: 71.5, smallGroup: false },
    ],
  },
  performers: { qualifications: { minSubjects: 1, minAverage: 0 }, schoolWide: [], byDivision: {}, byClass: {} },
  honorRoll: [],
  doublePromotion: [],
  teacherPerformance: [],
  audit: {
    summary: {
      studentsAudited: 10,
      expectedCells: 40,
      noGradeStudents: 1,
      zeroOnlyStudents: 1,
      hasZeroStudents: 2,
      partialStudents: 3,
      completeStudents: 5,
      draftOnlyStudents: 0,
      incompleteMarkedStudents: 0,
      orphanColumnEntries: 0,
      invalidScoreEntries: 0,
      duplicateSlotEntries: 0,
      lateDraftEntries: 0,
      noGradePct: 10,
      zeroOnlyPct: 10,
      completePct: 50,
    },
    rows: [],
    total: 0,
    page: 1,
    pageSize: 25,
  },
  recommendations: [],
};

check("the workbook has one well-formed sheet per section", () => {
  const workbook = buildExcelReport({ scope, sections, generatedAt: "2026-12-18T10:00:00.000Z" });
  const names = workbook.SheetNames;
  for (const expected of ["Summary", "Submission", "Pass Fail", "Letters", "Trend", "DIVISION", "Performers", "Honor Roll", "Promotion", "Teacher Perf.", "Audit", "Recommendations"]) {
    assert.ok(names.includes(expected), `sheet ${expected}`);
  }
});

check("sheets carry a title row, headers and an auto-filter", () => {
  const workbook = buildExcelReport({ scope, sections });
  const sheet = workbook.Sheets["Pass Fail"];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
  assert.equal(rows[0][0], "Pass / fail overview");
  assert.deepEqual(rows[2].slice(0, 3), ["Outcome", "Students", "%"]);
  assert.ok(sheet["!autofilter"], "auto-filter is set");
  assert.ok(sheet["!cols"], "column widths are set");
});

check("values survive a real xlsx round-trip", () => {
  const bytes = excelReportBytes({ scope, sections });
  const workbook = XLSX.read(bytes, { type: "array" });
  const summary = XLSX.utils.sheet_to_json(workbook.Sheets["Summary"], { header: 1 }) as unknown[][];
  assert.ok(summary.some((row) => row[0] === "Passed" && row[1] === 6));
  assert.ok(summary.some((row) => row[0] === "Scope" && row[1] === "Term 1"));
  assert.ok(summary.some((row) => row[0] === "Filter · subjectId" && row[1] === "subj-1"));
});

check("empty sections still produce a readable sheet", () => {
  const workbook = buildExcelReport({ scope, sections: {} });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["Performers"], { header: 1 });
  assert.equal(rows.length, 3, "title, spacer, header only");
});

console.log("\n=====================================");
console.log(`report excel export: ${passed} passed, 0 failed`);
console.log("=====================================");
