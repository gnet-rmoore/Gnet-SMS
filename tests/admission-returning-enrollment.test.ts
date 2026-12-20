/**
 * Returning-student enrollment reuses the verified identity (A-06).
 * Run: npx tsx tests/admission-returning-enrollment.test.ts
 */
import { resolveTrustedStudentUserId } from "../services/lifecycle/src/domain/enrollmentIdentity.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

check(
  resolveTrustedStudentUserId({ isReturning: true, matchedStudentUserId: "matched" }) === "matched",
  "a verified returning match is reused"
);
check(
  resolveTrustedStudentUserId({
    isReturning: true,
    matchedStudentUserId: "matched",
    studentUserId: "stored",
  }) === "matched",
  "the verified match wins over the stored link"
);
check(
  resolveTrustedStudentUserId({ isReturning: true, studentUserId: "stored" }) === "stored",
  "a returning application reuses its stored student link"
);
check(
  resolveTrustedStudentUserId({ isReturning: false, source: "STAFF_DIRECT", studentUserId: "direct" }) ===
    "direct",
  "a staff direct admission may reuse the linked student"
);
check(
  resolveTrustedStudentUserId({ isReturning: false, source: "PUBLIC", studentUserId: "injected" }) ===
    null,
  "a public NEW application can never point enrollment at an existing student"
);
check(
  resolveTrustedStudentUserId({ isReturning: false, source: "PUBLIC" }) === null,
  "no link means a new identity"
);
check(
  resolveTrustedStudentUserId({ isReturning: true }) === null,
  "a returning application without a match has nothing to reuse"
);

console.log("");
if (failed) {
  console.error(`${failed} returning-enrollment assertion(s) failed`);
  process.exit(1);
}
console.log("All returning-enrollment checks passed");
