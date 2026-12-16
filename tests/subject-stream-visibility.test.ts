/**
 * Stream eligibility on Grade Sheets and Report Cards.
 * Run: npx tsx tests/subject-stream-visibility.test.ts
 *
 * A subject assigned to Arts must not appear on a Science learner's document
 * (and vice versa). The all-students exception keeps it, streams off keeps
 * everything, and a learner without a stream keeps everything.
 */
import {
  keepsSubjectForStream as keepsApi,
} from "../services/academic/src/lib/subjectStreamScope.ts";
import {
  keepsSubjectForStream as keepsSpa,
} from "../src/lib/studentStreams.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" SUBJECT STREAM VISIBILITY TESTS");
console.log("=========================================\n");

const arts = { applies: true, allowedStreams: "ARTS" as const, exception: false };
const science = { applies: true, allowedStreams: "SCIENCE" as const, exception: false };
const all = { applies: true, allowedStreams: "BOTH" as const, exception: false };
const off = { applies: false, allowedStreams: "BOTH" as const, exception: false };

check(keepsApi(arts, "SCIENCE") === false, "Arts subject is hidden from a Science learner");
check(keepsApi(arts, "ARTS") === true, "Arts subject stays for an Arts learner");
check(keepsApi(science, "SCIENCE") === true, "Science subject stays for a Science learner");
check(keepsApi(science, "ARTS") === false, "Science subject is hidden from an Arts learner");
check(
  keepsApi({ ...arts, exception: true }, "SCIENCE") === true,
  "all-students exception keeps the subject for every stream"
);
check(keepsApi(arts, null) === true, "a learner without a stream keeps every subject");
check(keepsApi(off, "SCIENCE") === true, "streams off keeps every subject");
check(keepsApi(all, "SCIENCE") === true, "an ALL scope keeps every subject");

const cases: Array<[any, any]> = [
  [arts, "SCIENCE"],
  [arts, "ARTS"],
  [science, "ARTS"],
  [{ ...arts, exception: true }, "SCIENCE"],
  [arts, null],
  [off, "SCIENCE"],
  [all, "SCIENCE"],
];
check(
  cases.every(([scope, stream]) => keepsApi(scope, stream) === keepsSpa(scope, stream)),
  "the SPA and academic copies agree"
);

if (failed) {
  console.error(`\n${failed} stream visibility check(s) failed`);
  process.exit(1);
}
console.log("\nAll stream visibility checks passed.");
