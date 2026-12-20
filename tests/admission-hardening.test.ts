/**
 * Admission hardening regression tests (domain-level).
 * Run: npx tsx tests/admission-hardening.test.ts
 */
import {
  ALLOWED,
  assertTransition,
  canTransition,
  resolveApprovalPath,
} from "../services/lifecycle/src/domain/admissionStates.ts";
import {
  canEnrollNow,
  nextActionFor,
} from "../services/lifecycle/src/domain/admissionFunnel.ts";
import {
  allowRequest,
  applicationsToCsv,
  _resetPublicApplyRateLimit,
} from "../services/lifecycle/src/domain/admissionReporting.ts";
import {
  mergeAdmissionPolicy,
  parseAdmissionPolicy as parseIdentityPolicy,
} from "../services/identity/src/lib/admissionPolicy.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=== admission-hardening ===\n");

// --- ADM-45: withdrawal is reachable from every non-terminal status ---
for (const status of ["PENDING", "UNDER_REVIEW", "APPROVED", "FEE_PENDING", "DOCS_PENDING", "WAITLISTED", "REJECTED"]) {
  assert(canTransition(status, "WITHDRAWN"), `withdraw allowed from ${status}`);
}
assert(!canTransition("ENROLLED", "WITHDRAWN"), "withdraw blocked after enrollment");
assert(!canTransition("WITHDRAWN", "UNDER_REVIEW"), "withdrawn is terminal");
assert(canTransition("UNDER_REVIEW", "UNDER_REVIEW"), "no-op transition is representable");
try {
  assertTransition("APPROVED", "WITHDRAWN");
  assert(true, "assertTransition accepts APPROVED -> WITHDRAWN");
} catch {
  assert(false, "assertTransition accepts APPROVED -> WITHDRAWN");
}

// --- ADM-02: review path is still resolvable but explicit ---
const path = resolveApprovalPath("PENDING");
assert(Array.isArray(path) && path.join(",") === "UNDER_REVIEW,APPROVED", "pending approval path is explicit");
assert(resolveApprovalPath("REJECTED") === null, "rejected has no auto approval path");

// --- ADM-46: next action never contradicts blockers ---
const feePolicy = { requireEntranceFee: true, entranceFeeAmount: 100, requireClassroomOnEnroll: false };
const docsUnpaid = nextActionFor({
  status: "DOCS_PENDING",
  feePaymentId: "fee-1",
  fee: { id: "fee-1", status: "PENDING", balance: 100 },
  policy: feePolicy,
});
assert(docsUnpaid.action === "PAY_FEE", "docs pending + unpaid fee -> PAY_FEE");
assert(!canEnrollNow({
  status: "DOCS_PENDING",
  feePaymentId: "fee-1",
  fee: { id: "fee-1", status: "PENDING", balance: 100 },
  policy: feePolicy,
}), "canEnrollNow false while fee is unpaid");

const docsPaid = nextActionFor({
  status: "DOCS_PENDING",
  feePaymentId: "fee-1",
  fee: { id: "fee-1", status: "PAID", balance: 0 },
  policy: feePolicy,
});
assert(docsPaid.action === "ENROLL" && docsPaid.blockedBy.length === 0, "docs pending + paid fee -> ENROLL");

const classMissing = nextActionFor({
  status: "APPROVED",
  policy: { requireEntranceFee: false, entranceFeeAmount: 0, requireClassroomOnEnroll: true },
});
assert(classMissing.action === "ASSIGN_CLASS", "missing classroom -> ASSIGN_CLASS");

// No status/policy combination may return ENROLL with an active blocker.
for (const status of ["APPROVED", "FEE_PENDING", "DOCS_PENDING"]) {
  for (const fee of [null, { status: "PENDING" }, { status: "PAID" }]) {
    for (const classroom of [null, "class-1"]) {
      const step = nextActionFor({
        status,
        feePaymentId: fee ? "fee-1" : null,
        fee,
        classroomId: classroom,
        policy: { requireEntranceFee: true, entranceFeeAmount: 10, requireClassroomOnEnroll: true },
      });
      assert(
        step.action !== "ENROLL" || step.blockedBy.length === 0,
        `no ENROLL with blockers (${status}/${fee?.status ?? "no-fee"}/${classroom ?? "no-class"})`
      );
    }
  }
}

// --- ADM-41: CSV formula injection is neutralized ---
const csv = applicationsToCsv([
  {
    applicationNumber: "APP-1",
    studentName: "=HYPERLINK(\"http://evil\")",
    parentName: "+1-555-0100",
    parentEmail: "@evil",
    status: "PENDING",
  },
]);
assert(csv.includes("'=HYPERLINK"), "= formula is prefixed");
assert(csv.includes("'+1-555-0100"), "+ formula is prefixed");
assert(csv.includes("'@evil"), "@ formula is prefixed");
assert(!csv.includes("\n=HYPERLINK"), "raw formula never starts a cell");

// --- ADM-09: limiter is bounded and enforces the window ---
_resetPublicApplyRateLimit();
let allowed = 0;
for (let i = 0; i < 10; i++) if (allowRequest("test:key", 3, 60_000)) allowed++;
assert(allowed === 3, "limiter allows exactly the configured number");
assert(!allowRequest("test:key", 3, 60_000), "limiter rejects after limit");
assert(allowRequest("test:other", 3, 60_000), "limiter is per key");

// --- ADM-31: identity policy merge preserves extended fields ---
const storedPolicy = JSON.stringify({
  publicApplyEnabled: true,
  entranceMode: "ONLINE",
  parentEmailVerificationTtlMinutes: 30,
  parentEmailVerificationRequired: true,
});
const mergedPolicy = JSON.parse(
  mergeAdmissionPolicy(storedPolicy, { publicApplyEnabled: false })
);
assert(mergedPolicy.publicApplyEnabled === false, "known policy field updates");
assert(mergedPolicy.entranceMode === "ONLINE", "extended policy field is preserved");
assert(
  mergedPolicy.parentEmailVerificationTtlMinutes === 30,
  "extended numeric policy field is preserved"
);
assert(
  parseIdentityPolicy(JSON.stringify(mergedPolicy)).publicApplyEnabled === false,
  "identity parser reads the merged policy"
);
assert(
  mergedPolicy.parentEmailVerificationRequired === true,
  "email verification toggle is preserved"
);
assert(
  JSON.parse(mergeAdmissionPolicy(storedPolicy, { parentEmailVerificationRequired: false }))
    .parentEmailVerificationRequired === false,
  "email verification toggle can be disabled"
);

// --- Status map sanity ---
assert(Array.isArray(ALLOWED.ENROLLED) && ALLOWED.ENROLLED.length === 0, "enrolled has no outgoing transitions");

console.log("");
if (failed > 0) {
  console.error(`${failed} assertion(s) failed`);
  process.exit(1);
}
console.log("All admission-hardening tests passed");
