/**
 * Grade Review Reports - styled HTML export.
 * Run: npx tsx tests/grade-review-report-html.test.ts
 */
import assert from "node:assert/strict";
import { buildHtmlReport, escapeHtml } from "../src/features/grade-review/reports/lib/htmlReport.ts";

let passed = 0;
function check(label: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check("html is escaped, never injected", () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
  assert.equal(escapeHtml("O'Brien & Sons"), "O&#39;Brien &amp; Sons");
});

const html = buildHtmlReport({
  scope: {
    schoolId: "s",
    schoolName: "Test Academy",
    schoolSlug: "test",
    schoolYearId: "y",
    schoolYearKey: "2026",
    schoolYearLabel: "2026-2027",
    patternType: "TERM",
    periodKindLabel: "Term",
    scopeType: "PERIOD",
    periodId: "p1",
    periodLabel: "Term 1",
    examComponentId: null,
    componentLabel: null,
    dateFrom: null,
    dateTo: null,
    statusMode: "PROVISIONAL",
    threshold: 60,
    filters: { subjectId: "subj-1", classId: null },
  },
  generatedAt: "2026-12-18T10:00:00.000Z",
  sections: {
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
      byComponent: [{ examComponentId: "c1", label: "Midterm <Grade>", expected: 40, submitted: 30, pct: 75 }],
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
      letterDistribution: [
        { letter: "B", count: 4, pct: 50 },
        { letter: "F", count: 2, pct: 25 },
      ],
    },
    trend: [
      { periodId: "p1", label: "Term 1", shortCode: "T1", roster: 10, graded: 8, passed: 6, failed: 2, ungraded: 2, passPct: 75, averageScore: 71.5, expectedCells: 40, submittedCells: 30, submittedPct: 75 },
    ],
    breakdowns: {
      DIVISION: [
        { dimension: "DIVISION", key: "d1", label: "Primary", roster: 10, graded: 8, passed: 6, failed: 2, ungraded: 2, passPctOfGraded: 75, failPctOfGraded: 25, averageScore: 71.5, smallGroup: false },
      ],
    },
    performers: {
      qualifications: { minSubjects: 1, minAverage: 0 },
      schoolWide: [
        { rank: 1, studentId: "s1", name: "Ada <Best>", overallAverage: 95, letter: "A", subjectsGraded: 1, classId: null, className: "Grade 12", divisionId: null, divisionName: "Primary", stream: null, gender: "FEMALE" },
      ],
      byDivision: {},
      byClass: {},
    },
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
  },
});

check("it is a complete standalone document", () => {
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(html.includes("<title>Grade Review Report · Test Academy</title>"));
  assert.ok(html.includes("Grade Review Report"));
  assert.ok(html.includes("2026-2027"));
  assert.ok(html.includes("subjectId: subj-1"), "active filters are printed");
});

check("sections carry a chart/table toggle with both representations", () => {
  assert.ok(html.includes('class="switch"'));
  assert.ok(html.includes("<svg"), "inline SVG chart");
  assert.ok(html.includes("<table>"), "table view");
  assert.ok(html.includes("Submission compliance"));
  assert.ok(html.includes("Pass / fail overview"));
  assert.ok(html.includes("Period trend"));
  assert.ok(html.includes("Breakdown · division"));
  assert.ok(html.includes("Top performers"));
  assert.ok(html.includes("Gradebook audit"));
});

check("data is rendered and escaped, never raw or undefined", () => {
  assert.ok(html.includes("&lt;Best&gt;"), "student name escaped");
  assert.ok(html.includes("&lt;Grade&gt;"), "component label escaped");
  assert.ok(!html.includes("<Best>"), "no raw tag");
  assert.ok(!html.includes("undefined"), "no undefined leaks");
});

console.log("\n=====================================");
console.log(`report html export: ${passed} passed, 0 failed`);
console.log("=====================================");
