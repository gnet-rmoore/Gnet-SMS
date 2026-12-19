/**
 * EP-04 Stage B: question retirement rules.
 * Run: npm run test:question-archive
 */
import {
  canForceQuestionOverride,
  questionRetireMode,
} from "../services/academic/src/lib/questionArchive.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed += 1;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" QUESTION ARCHIVE TESTS");
console.log("=========================================\n");

// Nothing references the old rows: a hard delete is safe.
assert(questionRetireMode(0) === "DELETE", "no answers -> hard delete");
// Any answer reference means the rows are historical evidence: archive.
assert(questionRetireMode(1) === "ARCHIVE", "one answer -> archive");
assert(questionRetireMode(500) === "ARCHIVE", "many answers -> archive");
assert(questionRetireMode(-1) === "DELETE", "negative count is treated as none");

// Only school/platform administrators may force after attempts exist.
assert(canForceQuestionOverride("SCHOOL_ADMIN"), "SCHOOL_ADMIN can force");
assert(canForceQuestionOverride("SUPER_ADMIN"), "SUPER_ADMIN can force");
assert(!canForceQuestionOverride("TEACHER"), "TEACHER cannot force");
assert(!canForceQuestionOverride("PRINCIPAL"), "PRINCIPAL cannot force");
assert(!canForceQuestionOverride("VPI"), "VPI cannot force");
assert(!canForceQuestionOverride(null), "missing role cannot force");
assert(!canForceQuestionOverride(undefined), "undefined role cannot force");

if (failed > 0) {
  console.error(`\n${failed} question-archive check(s) failed`);
  process.exit(1);
}
console.log("\nAll question-archive checks passed");
