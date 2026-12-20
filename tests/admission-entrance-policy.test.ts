/**
 * A-03: the entrance passing mark is enforced.
 * Run: npx tsx tests/admission-entrance-policy.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { canSelfScheduleEntrance, entranceScoreOutcome } from "../services/lifecycle/src/domain/admissionPolicy.ts";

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
console.log(" ADMISSION ENTRANCE POLICY TESTS");
console.log("=========================================\n");

check(entranceScoreOutcome({ obtained: 40, total: 100, passingScorePercent: 50 })?.belowPassing === true, "40% fails a 50% mark");
check(entranceScoreOutcome({ obtained: 50, total: 100, passingScorePercent: 50 })?.belowPassing === false, "exactly the mark passes");
check(entranceScoreOutcome({ obtained: 49, total: 100, passingScorePercent: 50 })?.percent === 49, "the percent is reported");
check(entranceScoreOutcome({ obtained: null, total: 100, passingScorePercent: 50 }) === null, "no marks, no judgement");
check(entranceScoreOutcome({ obtained: 10, total: 0, passingScorePercent: 50 }) === null, "a zero total is ignored");
check(entranceScoreOutcome({ obtained: 10, total: 20, passingScorePercent: 0 }) === null, "a zero threshold is ignored");

// Scheduling mode: self-service is the default, REGISTRAR_ONLY blocks it.
check(canSelfScheduleEntrance({ entranceSchedulingMode: "SELF_SERVICE" }) === true, "self-service allows booking");
check(canSelfScheduleEntrance({ entranceSchedulingMode: "REGISTRAR_ONLY" }) === false, "registrar-only blocks self booking");
check(canSelfScheduleEntrance({}) === true, "an unset mode keeps today's self-service behavior");

const service = read("services/lifecycle/src/services/admissionService.ts");
check(
  service.includes("passingScorePercent: policy.entrancePassingScorePercent") &&
    service.includes("ENTRANCE_BELOW_PASSING"),
  "the enroll gate uses the policy's passing mark"
);
check(
  /if \(policy\.entranceRequired && !opts\.waiveEntrance\)/.test(service),
  "an explicit entrance waiver still bypasses the gate"
);

if (failed) {
  console.error(`\n${failed} entrance policy assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission entrance policy tests passed.");
