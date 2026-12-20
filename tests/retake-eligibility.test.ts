/**
 * Retake eligibility rules + student exam list query shape (S-08).
 * Run: npx tsx tests/retake-eligibility.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { evaluateRetakeEligibility } from "../services/academic/src/lib/retakeEligibility.ts";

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
console.log(" RETAKE ELIGIBILITY TESTS");
console.log("=========================================\n");

const policy = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ maxRetakes: 3, waitingPeriodHours: 0, scoreRetention: "best", ...over });

check(
  evaluateRetakeEligibility({ retakePolicy: null }, []).eligible === true,
  "the first attempt never depends on a retake policy"
);
check(
  evaluateRetakeEligibility({ retakePolicy: null }, [
    { id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: null },
  ]).eligible === false,
  "a retake without a policy is refused"
);
check(
  evaluateRetakeEligibility({ retakePolicy: "{bad" }, [
    { id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: null },
  ]).eligible === false,
  "a malformed policy is refused"
);
check(
  evaluateRetakeEligibility({ retakePolicy: policy({ maxRetakes: 0 }) }, [
    { id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: null },
  ]).eligible === false,
  "maxRetakes 0 disables retakes"
);
check(
  evaluateRetakeEligibility({ retakePolicy: policy({ maxRetakes: 1 }) }, [
    { id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: null },
    { id: "a2", attemptNumber: 2, status: "SUBMITTED", submittedAt: null },
  ]).eligible === false,
  "max retakes reached"
);
check(
  evaluateRetakeEligibility(
    { retakePolicy: policy({ waitingPeriodHours: 24 }) },
    [{ id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: "2026-01-01T00:00:00Z" }],
    new Date("2026-01-01T12:00:00Z")
  ).eligible === false,
  "the waiting period blocks too early a retake"
);
check(
  evaluateRetakeEligibility(
    { retakePolicy: policy({ waitingPeriodHours: 24 }) },
    [{ id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: "2026-01-01T00:00:00Z" }],
    new Date("2026-01-02T01:00:00Z")
  ).eligible === true,
  "the waiting period passes"
);
check(
  evaluateRetakeEligibility({ retakePolicy: policy() }, [
    { id: "a1", attemptNumber: 1, status: "IN_PROGRESS", submittedAt: null },
  ]).eligible === false,
  "an in-progress attempt blocks a retake"
);

const unordered = [
  { id: "a3", attemptNumber: 3, status: "SUBMITTED", submittedAt: null },
  { id: "a1", attemptNumber: 1, status: "SUBMITTED", submittedAt: null },
  { id: "a2", attemptNumber: 2, status: "SUBMITTED", submittedAt: null },
];
const next = evaluateRetakeEligibility({ retakePolicy: policy() }, unordered);
check(
  next.eligible === true && next.eligible && next.nextAttemptNumber === 4,
  "the next attempt number ignores the input order"
);

// Query shape: the student list must not re-query per exam.
const service = read("services/academic/src/services/onlineExamService.ts");
const list = service.slice(
  service.indexOf("async listOnlineExamsForStudent"),
  service.indexOf("async listAttemptsForStudent")
);
check(
  !list.includes("getStudentLeg(") &&
    (list.match(/await prisma\.exam\.findUnique/g) || []).length <= 1,
  "the list no longer re-reads the exam or the leg per exam (only the flag-gated legacy path reads once)"
);
check(
  !list.includes("await this.getRetakeEligibility("),
  "retake eligibility is evaluated from the already-loaded attempts"
);
check(
  list.includes("examPaperPackage.findMany") &&
    list.includes("examPaperRosterFlag.findMany"),
  "paper heads and hybrid legs are batched into one query each"
);

if (failed) {
  console.error(`\n${failed} retake assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll retake eligibility tests passed.");
