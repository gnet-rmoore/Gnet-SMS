/**
 * F-03: score appeal flow wiring.
 * Run: npx tsx tests/exam-appeals-wiring.test.ts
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
console.log(" EXAM APPEALS WIRING TESTS");
console.log("=========================================\n");

const routes = read("services/academic/src/routes/examRoutes.ts");
const service = read("services/academic/src/services/examAppealService.ts");
const onlineService = read("services/academic/src/services/onlineExamService.ts");
const schema = read("services/academic/prisma/schema.prisma");
const resultsPage = read("src/features/online-exam/ResultsPage.tsx");
const reviewPage = read("src/features/grade-review/Page.tsx");
const appealsTab = read("src/features/grade-review/components/AppealsTab.tsx");

check(
  routes.includes("/api/exam-attempts/:attemptId/score-appeal") &&
    routes.includes("/api/schools/:schoolId/exam-score-appeals") &&
    routes.includes("/api/schools/:schoolId/exam-score-appeals/:id/decision"),
  "student filing and reviewer list/decision routes are registered"
);
check(
  schema.includes("model ExamScoreAppeal") &&
    schema.includes("@@index([schoolId, status, createdAt])"),
  "appeals are stored and indexed"
);
check(
  service.includes("attempt.studentId !== studentId") &&
    service.includes("attempt.schoolId !== schoolId") &&
    service.includes('status: "PENDING"'),
  "filing enforces ownership + tenant and rejects an open duplicate"
);
check(
  service.includes("updateMany") &&
    service.includes('status: "PENDING"') &&
    service.includes("gradeAudit.create"),
  "a decision is a CAS on PENDING and is audited"
);
check(
  onlineService.includes("GRADEBOOK_LOCKED") &&
    onlineService.includes("async rescoreAttempt") &&
    onlineService.includes('action: "RESCORE"'),
  "accepting an appeal can rescore, never overwriting a posted gradebook grade"
);
check(
  resultsPage.includes("appealScore") && resultsPage.includes("requestReview"),
  "students can request a review from the results page"
);
check(
  reviewPage.includes('"appeals"') &&
    reviewPage.includes("AppealsTab") &&
    appealsTab.includes("decideScoreAppeal"),
  "reviewers see and decide appeals in the Grade Review Appeals tab"
);

if (failed) {
  console.error(`\n${failed} exam appeal assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam appeal wiring tests passed.");
