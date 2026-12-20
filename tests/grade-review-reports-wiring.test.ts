/**
 * Grade Review → Reports wiring.
 * Run: npx tsx tests/grade-review-reports-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { csvCell } from "../src/features/grade-review/reports/lib/reportCsv";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const page = read("src/features/grade-review/Page.tsx");
const tab = read("src/features/grade-review/reports/ReportsTab.tsx");
const route = read("services/academic/src/routes/examRoutes.ts");
const service = read("services/academic/src/services/gradeReviewReportService.ts");
const controller = read("services/academic/src/controllers/gradeReviewReportController.ts");
const apiErrorHelper = read("services/shared/src/lib/apiError.ts");
const reportsHook = read(
  "src/features/grade-review/reports/useGradeReviewReportsQuery.ts"
);

check(page.includes("ReportsTab") && page.includes('"reports"'), "Grade Review exposes the Reports tab");
check(
  tab.includes("ReportChartFrame") &&
    tab.includes("SubmissionCompositionChart") &&
    tab.includes("PassFailDonut") &&
    tab.includes("TeacherScatter"),
  "Reports tab renders the chart system"
);
check(
  tab.includes("ReportPrintDocument") &&
    tab.includes("requestPdf") &&
    reportsHook.includes("exportPdf"),
  "Reports tab wires the PDF print document"
);
check(
  reportsHook.includes("REPORT_SECTION_QUEUE") &&
    reportsHook.includes("index < enabledCount"),
  "Reports load one section at a time from top to bottom"
);
check(
  route.includes("/grade-review/reports/:section") &&
    route.includes("/grade-review/reports/export"),
  "academic routes expose report sections and export"
);
check(
  service.includes("isStreamAllowedByScope") &&
    service.includes("GRADE_REVIEW_REPORT_MAX_CELLS"),
  "expected-cell matrix is stream-scoped and the size guard is configurable"
);
check(
  controller.includes("sendApiError") && apiErrorHelper.includes("err?.details"),
  "report errors use the shared envelope and carry scope details"
);
check(
  controller.includes("neutralizeFormula") &&
    csvCell("=1+1") === "'=1+1" &&
    csvCell("+1") === "'+1" &&
    csvCell("-1") === "'-1" &&
    csvCell("@SUM(A1)") === "'@SUM(A1)",
  "CSV exports neutralize spreadsheet formulas"
);
check(
  csvCell("Alice, Bob") === '"Alice, Bob"' && csvCell("plain") === "plain",
  "CSV export keeps comma quoting and plain text"
);
check(
  service.includes("context.reportRosterIds.has(studentId)"),
  "pass/fail stats are restricted to the reported roster (R-03)"
);
check(
  service.includes("scoredCells++") &&
    !service.includes("scoredCells: numericEntries.length"),
  "audit counts distinct expected cells, not raw entries (R-06)"
);
check(
  service.includes("attendance ? attendance.attendanceRate >= context.attendanceMin : false"),
  "missing attendance is unknown/unmet, never an automatic pass (R-04)"
);
check(
  service.includes("lastSubmittedAt > new Date(closesAt!)") &&
    !service.includes("firstSubmittedAt > new Date(closesAt!)"),
  "lateness uses the last submission, not the first (R-02)"
);
check(
  !service.includes("hit.expiresAt =") &&
    service.includes("invalidateGradeReviewReports") &&
    read("services/academic/src/services/examService.ts").includes(
      "invalidateGradeReviewReports(schoolId)"
    ) &&
    read("services/academic/src/services/gradeReleaseService.ts").includes(
      "invalidateGradeReviewReports(user.schoolId)"
    ),
  "the report cache has a fixed TTL and is invalidated by grade/review/release writes (R-01)"
);

console.log("");
if (failed) {
  console.error(`${failed} reports wiring assertion(s) failed`);
  process.exit(1);
}
console.log("All Grade Review reports wiring checks passed");
