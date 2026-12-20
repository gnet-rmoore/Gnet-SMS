/**
 * F-06: per-attempt CSV export.
 * Run: npx tsx tests/attempt-export.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildAttemptExportCsv, csvField } from "../services/academic/src/lib/attemptExport.ts";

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
console.log(" ATTEMPT EXPORT TESTS");
console.log("=========================================\n");

check(csvField("plain") === "plain", "plain text is unquoted");
check(csvField("a,b") === '"a,b"', "commas are quoted");
check(csvField('say "hi"') === '"say ""hi"""', "quotes are doubled");
check(csvField("line1\nline2") === '"line1\nline2"', "newlines are quoted");
check(csvField(null) === "" && csvField(undefined) === "", "nullish is empty");

const csv = buildAttemptExportCsv({
  examTitle: "Mid-Term, Math",
  studentName: 'Ama "A" Mensah',
  attempt: {
    id: "attempt-1",
    status: "SUBMITTED",
    startedAt: "2026-03-02T08:00:00Z",
    submittedAt: "2026-03-02T09:00:00Z",
    submitReason: "STUDENT_SUBMIT",
    score: 7,
    maxScore: 10,
    passedCount: 1,
    missedCount: 1,
    pendingCount: 0,
    violationCount: 1,
  },
  questions: [
    { id: "q1", orderIndex: 1, type: "MULTIPLE_CHOICE", prompt: "2 + 2?", points: 5 },
    { id: "q2", orderIndex: 2, type: "ESSAY", prompt: "Explain, briefly", points: 5 },
  ],
  answers: [
    { questionId: "q1", selectedChoiceText: "4", isCorrect: true, pointsAwarded: 5 },
    { questionId: "q2", textAnswer: "Because, math", isCorrect: false, pointsAwarded: 2 },
  ],
  violations: [{ type: "TAB_BLUR", detail: "left tab", createdAt: "2026-03-02T08:30:00Z" }],
});

const lines = csv.trimEnd().split("\n");
check(csv.endsWith("\n"), "the file ends with a newline");
check(
  lines.some((line) => line === "Summary,Exam,\"Mid-Term, Math\""),
  "the summary quotes a comma-containing exam title"
);
check(
  lines.some((line) => line.startsWith("Summary,Score,7")),
  "the score breakdown is included"
);
check(
  lines.some((line) => line.includes("2 + 2?") && line.includes(",yes,5,5")),
  "a correct answer row carries correctness and points"
);
check(
  lines.some((line) => line.includes('"Because, math"') && line.includes(",no,2,5")),
  "an essay row carries the text answer and awarded points"
);
check(
  lines.some((line) => line.startsWith("TAB_BLUR,left tab,")),
  "violations are included"
);

// Missing answers still produce a row for every question.
const sparse = buildAttemptExportCsv({
  examTitle: "E",
  studentName: "S",
  attempt: { id: "a", status: "EXPIRED", startedAt: "2026-01-01T00:00:00Z", submittedAt: null },
  questions: [{ id: "q1", orderIndex: 1, type: "ESSAY", prompt: "P", points: 5 }],
  answers: [],
  violations: [],
});
check(
  sparse.split("\n").some((line) => line.startsWith("1,ESSAY,P,,,")),
  "unanswered questions still appear with empty cells"
);

// Wiring: route, controller, service and SPA entry.
check(
  read("services/academic/src/routes/onlineExamRoutes.ts").includes(
    "/api/exam-attempts/:attemptId/export"
  ) &&
    read("services/academic/src/controllers/onlineExamController.ts").includes("exportAttempt") &&
    read("services/academic/src/services/onlineExamService.ts").includes("exportAttemptCsv"),
  "the export endpoint is registered and implemented"
);
check(
  read("src/features/online-exam/AnswerScriptPage.tsx").includes("/export") &&
    read("src/features/online-exam/AnswerScriptPage.tsx").includes("handleExportCsv"),
  "the answer-script page offers the CSV export"
);

if (failed) {
  console.error(`\n${failed} attempt-export assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll attempt export tests passed.");
