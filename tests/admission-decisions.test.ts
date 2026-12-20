/**
 * A-24: entrance completion must not default to admitted.
 * Run: npx tsx tests/admission-decisions.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { canCompleteEntrance } from "../services/lifecycle/src/domain/admissionStates.ts";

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
console.log(" ADMISSION DECISION TESTS");
console.log("=========================================\n");

check(canCompleteEntrance("UNDER_REVIEW"), "entrance can complete during review");
check(!canCompleteEntrance("ENROLLED"), "an enrolled application is not an entrance completion target");

const service = read("services/lifecycle/src/services/admissionService.ts");
const complete = service.slice(
  service.indexOf("async completeEntrance"),
  service.indexOf("async ", service.indexOf("async completeEntrance") + 10)
);
check(!complete.includes('|| "SAT"'), "the entrance result has no silent default");
check(
  complete.includes("ENTRANCE_RESULT_REQUIRED") &&
    complete.includes("ADMISSION_DECISION_REQUIRED") &&
    complete.includes("REASON_REQUIRED"),
  "result, decision and reason are required"
);
check(!complete.includes("requestedDecision ||"), "the decision is never derived from the result");

const modal = read("src/features/registrar/components/ApplicationReviewModal.tsx");
const stage = read("src/features/registrar/components/review/stages/EntranceStage.tsx");
const actions = read("src/features/registrar/hooks/usePageActions.ts");
check(
  stage.includes("setAdmissionDecision") &&
    modal.includes("admissionDecision") &&
    actions.includes("admissionDecision"),
  "the review UI collects and sends the decision"
);

// A-21: fee waivers only through the enrollment command.
const lifecycleController = read("services/lifecycle/src/controllers/admissionController.ts");
const transitionBlock = lifecycleController.slice(
  lifecycleController.indexOf("async transition"),
  lifecycleController.indexOf("async enroll")
);
const enrollBlock = lifecycleController.slice(
  lifecycleController.indexOf("async enroll"),
  lifecycleController.indexOf("async completeEntrance")
);
check(
  !transitionBlock.includes("waiveFee") && enrollBlock.includes("waiveFee"),
  "fee waivers are only available on the enrollment command (A-21)"
);
check(
  read("services/lifecycle/src/services/admissionService.ts").includes(
    '"createFee", "force"'
  ),
  "the generic PATCH rejects fee and force fields (A-21)"
);

if (failed) {
  console.error(`\n${failed} admission decision assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission decision tests passed.");
