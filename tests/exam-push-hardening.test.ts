/**
 * G-10: gradebook push hardening (pending essays, manual entries, real dry
 * run, paged bulk). Source-level because the paths are Prisma-bound.
 * Run: npx tsx tests/exam-push-hardening.test.ts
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
console.log(" EXAM PUSH HARDENING TESTS");
console.log("=========================================\n");

const service = read("services/academic/src/services/onlineExamService.ts");
const single = service.slice(
  service.indexOf("async pushToGradebook("),
  service.indexOf("async bulkPushToGradebook(")
);
const bulk = service.slice(
  service.indexOf("async bulkPushToGradebook("),
  service.indexOf("async getResults(")
);

check(
  single.includes("PENDING_ESSAYS") && single.includes("pendingCount ?? 0) > 0 && !opts.force"),
  "a push with unmarked essays is refused unless forced (G-10)"
);
check(
  single.includes("REASON_REQUIRED") && single.includes("reason.length < 10"),
  "forcing a push requires a reason (G-10)"
);
check(
  single.includes("skipManualEntry: !opts.force"),
  "a manual push no longer clobbers human grades by default (G-10)"
);
check(
  service.includes("Reason: ${String(opts.reason)"),
  "the force reason is recorded in the grade history"
);
check(
  bulk.includes("opts.dryRun") &&
    bulk.includes("prisma.$transaction(async (tx)") &&
    bulk.includes("DRY_RUN_ROLLBACK") &&
    bulk.includes("pushOnce(tx, chosen, studentId)"),
  "the dry run executes the real resolution inside a rolled-back transaction (G-10)"
);
check(
  bulk.includes("nextCursor") && bulk.includes("opts.cursor") && bulk.includes("opts.limit"),
  "bulk push is paged so a large cohort cannot time out (G-10)"
);
const proctor = read("src/features/online-exam/ProctorPage.tsx");
check(
  proctor.includes("nextCursor") && proctor.includes("for (let round = 0; round < 50"),
  "the proctor UI follows nextCursor to completion"
);

// D-08: finalize cannot fail after the attempt is already final.
const finalize = service.slice(
  service.indexOf("async function finalizeAttempt"),
  service.indexOf("async function notifyProctorViolationEmail")
);
check(
  finalize.includes("try {") &&
    finalize.includes("post-finalization side effects failed") &&
    finalize.lastIndexOf("return prisma.examAttempt.findUnique") > finalize.indexOf("} catch"),
  "post-finalization side effects are best effort and the attempt is still returned"
);
check(
  service.includes("async listUngradedFinalizedAttempts") &&
    read("services/academic/src/routes/onlineExamRoutes.ts").includes(
      "/api/schools/:schoolId/exam-ungraded-attempts"
    ),
  "the admin repair list for ungraded finalized attempts is exposed"
);

// P-10: essay marks cannot diverge from a released/locked gradebook.
const essay = service.slice(
  service.indexOf("async markEssayAnswer"),
  service.indexOf("async getScreenCaptureConfig")
);
check(
  essay.includes("assertScopeNotReleased") && essay.includes("GRADES_RELEASED"),
  "marking is refused once the scope is released (P-10)"
);
check(
  essay.includes("GRADE_LOCKED") && essay.includes("linked.isLocked"),
  "marking is refused when the gradebook mark is locked (P-10)"
);
check(
  essay.includes("re-review required") && essay.includes('status: "DRAFT"'),
  "a mark that could not be posted marks the gradebook row stale (P-10)"
);

if (failed) {
  console.error(`\n${failed} push-hardening assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam push hardening tests passed.");
