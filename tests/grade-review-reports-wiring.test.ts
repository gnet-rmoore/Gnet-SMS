/**
 * Grade Review → Reports wiring.
 * Run: npx tsx tests/grade-review-reports-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";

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

console.log("");
if (failed) {
  console.error(`${failed} reports wiring assertion(s) failed`);
  process.exit(1);
}
console.log("All Grade Review reports wiring checks passed");
