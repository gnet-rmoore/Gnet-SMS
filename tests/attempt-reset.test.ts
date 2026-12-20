/**
 * Proctor reset rules: window decision + second-approver rules.
 * Run: npx tsx tests/attempt-reset.test.ts
 */
import { canResetAutoSubmittedAttempt } from "../services/academic/src/lib/attemptReset.ts";
import {
  applyScorePenalty,
  canApproveAttemptReset,
  normalizePenaltyPoints,
} from "../services/academic/src/lib/attemptResetApproval.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const now = new Date("2026-12-20T10:00:00.000Z");
const inOneHour = new Date(now.getTime() + 3600_000);
const oneHourAgo = new Date(now.getTime() - 3600_000);

const base = {
  status: "AUTO_SUBMITTED",
  submitReason: "MAX_VIOLATIONS:TAB_BLUR",
  now,
  endsAt: inOneHour,
  examEndDate: inOneHour,
  canForce: false,
};

console.log("=========================================");
console.log(" ATTEMPT RESET TESTS");
console.log("=========================================\n");

// --- window decision ---
assert(canResetAutoSubmittedAttempt(base).ok, "auto-submitted within the window can reopen");
assert(
  !canResetAutoSubmittedAttempt({ ...base, status: "SUBMITTED" }).ok,
  "a normal submission is not reopened"
);
assert(
  !canResetAutoSubmittedAttempt({ ...base, submitReason: "STUDENT_SUBMIT" }).ok,
  "a non-violation submit is not reopened"
);
assert(
  canResetAutoSubmittedAttempt({ ...base, endsAt: oneHourAgo, examEndDate: inOneHour }).code ===
    "WINDOW_CLOSED",
  "past the attempt deadline without force is rejected"
);
assert(
  canResetAutoSubmittedAttempt({
    ...base,
    endsAt: oneHourAgo,
    examEndDate: inOneHour,
    canForce: true,
    extraMinutes: 10,
  }).ok,
  "admin force with extra minutes reopens inside the exam window"
);
assert(
  canResetAutoSubmittedAttempt({
    ...base,
    endsAt: oneHourAgo,
    examEndDate: inOneHour,
    canForce: true,
    extraMinutes: 0,
  }).code === "WINDOW_CLOSED",
  "force without extra time is rejected"
);
assert(
  canResetAutoSubmittedAttempt({
    ...base,
    endsAt: oneHourAgo,
    examEndDate: oneHourAgo,
    canForce: true,
    extraMinutes: 10,
  }).code === "WINDOW_CLOSED",
  "force cannot reopen after the exam window ended"
);

// --- penalty ---
assert(normalizePenaltyPoints(5) === 5, "penalty kept");
assert(normalizePenaltyPoints(-3) === 0, "negative penalty becomes 0");
assert(normalizePenaltyPoints("abc") === 0, "garbage penalty becomes 0");
assert(normalizePenaltyPoints(500, 20) === 20, "penalty capped at max points");
assert(normalizePenaltyPoints(1.234) === 1.23, "penalty rounds to 2 decimals");
assert(applyScorePenalty(80, 5) === 75, "penalty deducted");
assert(applyScorePenalty(3, 5) === 0, "score never goes negative");
assert(applyScorePenalty(null, 5) === 0, "null score becomes 0");
assert(applyScorePenalty(80, 0) === 80, "zero penalty is a no-op");

// --- second approver ---
const approvalBase = {
  status: "PENDING",
  requestedBy: "proctor-1",
  approverId: "proctor-2",
  approverRole: "TEACHER",
  staffRoles: ["TEACHER", "SCHOOL_ADMIN", "PRINCIPAL", "VPI"],
};
assert(canApproveAttemptReset(approvalBase).ok, "a different proctor can approve");
assert(
  canApproveAttemptReset({ ...approvalBase, approverId: "proctor-1" }).code ===
    "SECOND_APPROVER_REQUIRED",
  "the requester cannot approve their own reset"
);
assert(
  canApproveAttemptReset({ ...approvalBase, approverId: null }).code === "APPROVER_REQUIRED",
  "an approver is required"
);
assert(
  canApproveAttemptReset({ ...approvalBase, status: "APPROVED" }).code === "NOT_PENDING",
  "a decided request cannot be re-approved"
);
assert(
  canApproveAttemptReset({ ...approvalBase, approverRole: "STUDENT" }).code === "FORBIDDEN",
  "students cannot approve"
);
assert(
  canApproveAttemptReset({ ...approvalBase, approverRole: "SUPER_ADMIN" }).ok,
  "super admin can approve"
);

if (failed > 0) {
  console.error(`\n${failed} attempt-reset assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll attempt-reset checks passed");
