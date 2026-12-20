/**
 * Exam UI consistency (U-11, U-14).
 * Run: npx tsx tests/exam-ui-consistency.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { retakeReasonLabel } from "../src/features/online-exam/retakeReason.ts";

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
console.log(" EXAM UI CONSISTENCY TESTS");
console.log("=========================================\n");

// U-11: one release UI (the panel); the list links to it.
const examsPage = read("src/features/exams/Page.tsx");
const examDetails = read("src/features/exam-details/Page.tsx");
const listPage = read("src/features/online-exam/ListPage.tsx");
const resultsPage = read("src/features/online-exam/ResultsPage.tsx");
const takePage = read("src/features/online-exam/TakePage.tsx");
const examApi = read("src/features/online-exam/api.ts");
check(
  !examsPage.includes("handleToggleRelease") &&
    !examDetails.includes("handleToggleRelease"),
  "the duplicate release handlers are gone (U-11)"
);
check(
  /exams\/\$\{exam\.id\}`/.test(examsPage) && examsPage.includes("<Link"),
  "the exams list links to the exam details release panel (U-11)"
);
check(
  examDetails.includes("GradeReleasePanel") && examDetails.includes("setReleasePanelOpen(true)"),
  "the release panel stays the only release surface (U-11)"
);

// U-01: one primary action plus an overflow menu.
check(
  examsPage.includes("openActionMenu") &&
    examsPage.includes("MoreVertical") &&
    examsPage.includes("fixed inset-0 z-10"),
  "card actions collapse into a primary action and an overflow menu (U-01)"
);

// U-02: page-local counts are labeled as such.
check(
  examsPage.includes('exams.stats.thisPage') && examsPage.includes("exams.stats.pageHint"),
  "page-local stat cards are labeled and explained (U-02)"
);

// U-06: progress denominator is the sitting length, not the time left.
check(
  takePage.includes("endsMs - startedMs"),
  "the time-progress bar counts from the attempt start on resume (U-06)"
);

// U-09: app modals instead of window.prompt/confirm; honest push tone.
const proctorPage = read("src/features/online-exam/ProctorPage.tsx");
check(
  !proctorPage.includes("window.prompt") && !proctorPage.includes("window.confirm"),
  "the proctor console uses the app modal primitives (U-09)"
);
check(
  proctorPage.includes("promptAction") && proctorPage.includes("confirmAction"),
  "warn/extend/force-submit go through the shared helpers (U-09)"
);
check(
  proctorPage.includes('failedCount > 0 ? "error"'),
  "a bulk push with failures is not reported as success (U-09)"
);

// U-08: results page display consistency.
check(
  resultsPage.includes("const backTo = `/${school?.slug}/online-exams`") &&
    resultsPage.includes("correctChoice") &&
    resultsPage.includes("pendingEssay") &&
    resultsPage.includes('case "TIME_EXPIRED"'),
  "results: family back link, consistent correct answer, pending note and submit reason (U-08)"
);

// U-13: compact kiosk header on phones, fullscreen still reachable.
check(
  takePage.includes("Maximize") &&
    takePage.includes("hidden sm:inline") &&
    takePage.includes("hidden sm:block"),
  "the kiosk header collapses on small screens and keeps fullscreen reachable (U-13)"
);

// G-04 SPA half: the grade entry panel resolves and sends the activity column.
const gradeEntryPanel = read("src/features/gradebook/components/ExamGradeEntryPanel.tsx");
check(
  gradeEntryPanel.includes("structureColumnId") &&
    gradeEntryPanel.includes("fetchAssessmentGrades"),
  "the grade entry panel sends the resolved structure column (G-04 SPA half)"
);

// U-04/U-05/U-07: kiosk affordances.
check(
  takePage.includes("roughWorkNotSubmitted"),
  "rough work is explicitly not submitted (U-04)"
);
check(
  takePage.includes("skipQuestion") &&
    takePage.includes("goPreviousQuestion") &&
    read("src/features/online-exam/KioskUI.tsx").includes("onSkip") &&
    read("src/features/online-exam/KioskUI.tsx").includes("onBack"),
  "the kiosk can go back and skip with a confirmation (U-05)"
);
check(
  takePage.includes('window.addEventListener("online"') &&
    takePage.includes("unsavedCount"),
  "unsynced answers are retried on reconnect and shown as unsaved (U-07)"
);

// U-14: one reason vocabulary on every surface.
check(retakeReasonLabel("NO_RETAKE_POLICY")?.key === "onlineExams.retake.reason.disabled", "policy reason");
check(retakeReasonLabel("MAX_RETAKES_REACHED")?.key === "onlineExams.retake.reason.maxReached", "max reason");
check(retakeReasonLabel("WAITING_PERIOD")?.key === "onlineExams.retake.reason.waiting", "waiting reason");
check(retakeReasonLabel("ATTEMPT_IN_PROGRESS")?.key === "onlineExams.retake.reason.inProgress", "in-progress reason");
check(retakeReasonLabel("NO_ATTEMPT") === null, "the internal NO_ATTEMPT reason is not shown");
check(retakeReasonLabel(null) === null, "no reason, no label");

check(
  listPage.includes("retakeReasonLabel") &&
    resultsPage.includes("retakeReasonLabel") &&
    takePage.includes("retakeReasonLabel"),
  "list, take and results pages share the retake reason display (U-14)"
);
check(
  !examApi.includes("startRetake"),
  "the unused retake API is removed (U-14)"
);

if (failed) {
  console.error(`\n${failed} exam-ui assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll exam UI consistency tests passed.");
