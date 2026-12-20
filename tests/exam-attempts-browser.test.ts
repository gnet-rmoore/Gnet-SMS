/**
 * E-02/E-03: staff attempt browser and audited rescore wiring.
 * Run: npx tsx tests/exam-attempts-browser.test.ts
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

console.log("=========================================");
console.log(" EXAM ATTEMPTS BROWSER TESTS");
console.log("=========================================\n");

const service = read("services/academic/src/services/onlineExamService.ts");
const routes = read("services/academic/src/routes/onlineExamRoutes.ts");
const app = read("src/App.tsx");
const page = read("src/features/online-exam/AttemptsPage.tsx");
const listAttempts = service.slice(
  service.indexOf("async listAttemptsForExam"),
  service.indexOf("async getLiveAttempts")
);

check(
  listAttempts.includes("assertTeacherClassAccess") &&
    listAttempts.includes("exam.classId"),
  "the staff attempts list is class-scoped for teachers (P-01/E-02)"
);
check(listAttempts.includes("studentName"), "attempts carry student names");
check(
  app.includes("online-exams/:examId/attempts") &&
    page.includes("listExamAttempts") &&
    page.includes("export") &&
    page.includes("proctor"),
  "the Attempts page is routed with proctor/script/export actions (E-02)"
);
check(
  page.includes("pendingCount") &&
    page.includes("violationCount") &&
    page.includes("setStatus"),
  "the browser filters by status, pending essays and violations (E-02)"
);

check(
  routes.includes("/api/exams/:id/rescore") &&
    service.includes("async rescoreExamAttempts"),
  "the rescore endpoint is registered and implemented (E-03)"
);
const rescore = service.slice(
  service.indexOf("async rescoreExamAttempts"),
  service.indexOf("async getResults")
);
check(
  rescore.includes("REASON_REQUIRED") && rescore.includes("reason.length < 10"),
  "a rescore requires a reason (E-03)"
);
check(
  rescore.includes("computeAttemptTotals") && rescore.includes('status: "DRY_RUN"'),
  "the dry run computes without writing (E-03)"
);
check(
  rescore.includes("this.rescoreAttempt") && rescore.includes("attemptId: attempt.id"),
  "applying goes through the audited per-attempt rescore (E-03)"
);
check(
  page.includes("rescoreExam") && page.includes("dryRun: true"),
  "the UI previews the rescore before applying (E-03)"
);

if (failed) {
  console.error(`\n${failed} attempts-browser assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam attempts browser tests passed.");
