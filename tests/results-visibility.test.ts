/**
 * V-01: one results-visibility rule for list, attempts and results.
 * Run: npx tsx tests/results-visibility.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  attemptForViewer,
  canSeeAttemptScore,
  redactQuestionKeys,
} from "../services/academic/src/lib/resultsVisibility.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" RESULTS VISIBILITY TESTS");
console.log("=========================================\n");

const base = {
  status: "SUBMITTED",
  showResultsImmediately: false,
  isGradesReleased: false,
};

check(
  canSeeAttemptScore({ ...base, viewerRole: "STUDENT" }) === false &&
    canSeeAttemptScore({ ...base, viewerRole: "PARENT" }) === false,
  "unreleased results are hidden from students and parents"
);
check(
  canSeeAttemptScore({ ...base, viewerRole: "TEACHER" }) === true &&
    canSeeAttemptScore({ ...base, viewerRole: "SCHOOL_ADMIN" }) === true,
  "staff still see scores"
);
check(
  canSeeAttemptScore({ ...base, showResultsImmediately: true, viewerRole: "STUDENT" }) === true,
  "showResultsImmediately opens the score to families"
);
check(
  canSeeAttemptScore({ ...base, isGradesReleased: true, viewerRole: "PARENT" }) === true,
  "a release opens the score to families"
);
check(
  canSeeAttemptScore({ ...base, status: "IN_PROGRESS", showResultsImmediately: true, viewerRole: "TEACHER" }) ===
    false,
  "an in-progress attempt never shows a final score"
);

const attempt = {
  id: "a1",
  status: "SUBMITTED",
  score: 42,
  maxScore: 50,
  passedCount: 4,
  missedCount: 1,
  pendingCount: 0,
  submitReason: "STUDENT_SUBMIT",
};

const familyView = attemptForViewer(attempt, {
  showResultsImmediately: false,
  isGradesReleased: false,
  viewerRole: "STUDENT",
});
check(
  familyView.score === undefined &&
    familyView.maxScore === undefined &&
    familyView.pendingCount === undefined &&
    familyView.id === "a1",
  "the family view keeps identity but drops every score field"
);
const staffView = attemptForViewer(attempt, {
  showResultsImmediately: false,
  isGradesReleased: false,
  viewerRole: "TEACHER",
});
check(staffView.score === 42, "the staff view keeps the score");
check(
  attemptForViewer(attempt, { showResultsImmediately: true, viewerRole: "STUDENT" }) === attempt,
  "a visible attempt is returned as-is"
);

// V-02: keys and choice flags never reach families.
const question = {
  id: "q1",
  prompt: "2 + 2?",
  correctAnswer: "4",
  choices: [
    { id: "c1", text: "4", isCorrect: true },
    { id: "c2", text: "5", isCorrect: false },
  ],
};
const familyQuestion = redactQuestionKeys(question, false);
check(familyQuestion.correctAnswer === undefined, "the correct answer is stripped for families");
check(
  familyQuestion.choices?.every((choice) => choice.isCorrect === undefined) === true &&
    familyQuestion.choices?.length === 2,
  "choice correctness flags are stripped but the choices stay"
);
const staffQuestion = redactQuestionKeys(question, true);
check(
  staffQuestion.correctAnswer === "4" &&
    staffQuestion.choices?.[0]?.isCorrect === true,
  "staff still receive the key"
);

// D-02: a marked essay reads from the persisted answer, not the scorer.
const service = fs.readFileSync(
  path.join(path.resolve(import.meta.dirname, ".."), "services/academic/src/services/onlineExamService.ts"),
  "utf8"
);
check(
  service.includes("const pending = a ? a.pointsAwarded == null : Boolean(scored?.pending)"),
  "pending comes from the persisted answer after finalization (D-02)"
);
check(
  service.includes("const includeKeys = false"),
  "the student kiosk path never includes answer keys (V-02)"
);

if (failed) {
  console.error(`\n${failed} results visibility assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll results visibility tests passed.");
