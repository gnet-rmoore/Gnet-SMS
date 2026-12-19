/**
 * Release scope parity (G-05): readiness and release share one resolver.
 * Run: npx tsx tests/grade-release-scopes.test.ts
 */
import { resolveReleaseScopes } from "../services/academic/src/lib/gradeReleaseScopes.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" GRADE RELEASE SCOPE TESTS");
console.log("=========================================\n");

const exam = { id: "exam-1", examComponentId: "comp-1" };

assert(
  JSON.stringify(resolveReleaseScopes(exam, "EXAM", "exam-1")) ===
    JSON.stringify([
      { scopeType: "EXAM", scopeId: "exam-1" },
      { scopeType: "COMPONENT", scopeId: "comp-1" },
    ]),
  "EXAM release includes its component by default"
);
assert(
  resolveReleaseScopes(exam, "EXAM", "exam-1", { includeComponent: false }).length === 1,
  "includeComponent: false releases only the exam scope"
);
assert(
  resolveReleaseScopes({ id: "exam-2", examComponentId: null }, "EXAM", "exam-2").length === 1,
  "an exam without a component resolves one scope"
);
assert(
  JSON.stringify(resolveReleaseScopes(exam, "COMPONENT", "comp-2")) ===
    JSON.stringify([{ scopeType: "COMPONENT", scopeId: "comp-2" }]),
  "a COMPONENT release never adds the exam scope"
);
assert(
  JSON.stringify(resolveReleaseScopes(exam, "PERIOD", "period-1")) ===
    JSON.stringify([{ scopeType: "PERIOD", scopeId: "period-1" }]),
  "a PERIOD release resolves only the period scope"
);

if (failed) {
  console.error(`\n${failed} release-scope assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll release-scope tests passed.");
