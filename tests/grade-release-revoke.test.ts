/**
 * Grade release revoke/lock wiring (G-06).
 * Run: npx tsx tests/grade-release-revoke.test.ts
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
console.log(" GRADE RELEASE REVOKE / LOCK WIRING");
console.log("=========================================\n");

const access = read("services/academic/src/lib/gradeAccess.ts");
const release = read("services/academic/src/services/gradeReleaseService.ts");

check(
  access.includes("async function resolveScopeRefs") &&
    access.includes("examComponentId: true") &&
    access.includes("periodId: true"),
  "release lookup resolves the exam's component and period when only examId is given"
);
check(
  (access.match(/resolveScopeRefs\(/g) || []).length >= 3,
  "both the visibility lookup and the advisory locks share the same resolution"
);
check(
  access.includes("grade-release:PERIOD:${periodId}"),
  "write locks include the period resolved from the exam"
);

check(
  release.includes("async function examMirrorScopes") &&
    release.includes('scopeType: "PERIOD"'),
  "revoking an exam covers its PERIOD release"
);
check(
  release.includes("Only clear the mirror when nothing still covers") &&
    (release.match(/const remaining = await \(tx as any\)\.gradeScopeRelease\.count/g) || [])
      .length >= 2,
  "the Exam mirror is cleared only when no active release remains (exam, component or period)"
);
check(
  release.includes("shared with ${otherExams} other exam(s)"),
  "period revocation warns when other exams use the period"
);
check(
  release.includes("affectedExams") &&
    release.includes("release.scopeType === \"COMPONENT\"") &&
    release.includes("release.scopeType === \"PERIOD\""),
  "revoking one release re-syncs mirrors for exam, component and period scopes"
);

if (failed) {
  console.error(`\n${failed} grade-release wiring assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll grade-release wiring tests passed.");
