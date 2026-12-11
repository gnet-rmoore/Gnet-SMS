/**
 * Wiring guards for the gradebook deadline enforcement.
 * Run: npx tsx tests/grade-window-wiring.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path: string) => fs.readFileSync(path, "utf8");

const examService = read("services/academic/src/services/examService.ts");
const gradeAccess = read("services/academic/src/lib/gradeAccess.ts");
const examController = read("services/academic/src/controllers/examController.ts");
const schemas = read("services/academic/src/validation/schemas.ts");
const gradebookPage = read("src/features/gradebook/Page.tsx");
const gradebookApi = read("src/features/gradebook/api.ts");
const examDetails = read("src/features/exam-details/Page.tsx");
const examsPage = read("src/features/exams/Page.tsx");

let passed = 0;
function check(label: string, ok: boolean) {
  assert.ok(ok, label);
  passed += 1;
  console.log(`PASSED: ${label}`);
}

check(
  "both SUBMITTED and DRAFT writes are window-guarded",
  (examService.match(/status === "SUBMITTED" \|\| status === "DRAFT"/g) || []).length === 2
);
check(
  "draft saves skip only the start gate",
  (examService.match(/allowBeforeStart: status === "DRAFT"/g) || []).length === 2
);
check(
  "assessment read returns the authoritative window",
  examService.includes("submissionWindow") && examService.includes("resolveSubmissionWindow")
);
check("one server resolver drives the guard", gradeAccess.includes("async function loadWindowInputs"));
check(
  "assessment writes validate the period",
  schemas.includes("periodId") && examService.includes("ASSESSMENT_PERIOD_MISMATCH")
);
check(
  "deadline extension is audited",
  examService.includes("EXTEND_DEADLINE") && examService.includes("gradeAudit")
);
check(
  "gradebook has a locked surface and blocks entry",
  gradebookPage.includes("GradebookLockedSurface") &&
    gradebookPage.includes("isWindowBlockedForTeacher")
);
check(
  "gradebook sends the period with assessment writes",
  gradebookPage.includes("periodId: assessmentScope.periodId")
);
check(
  "gradebook API types the window and reopened cells",
  gradebookApi.includes("submissionWindow") && gradebookApi.includes("isReopened")
);
check(
  "exam details deep link carries subject and assessment",
  examDetails.includes('params.set("subjectId"') && examDetails.includes("assessmentId: componentId")
);
check(
  "exams card offers deadline extension",
  examsPage.includes("ExtendDeadlineModal") && examsPage.includes("setExtendExam")
);
check(
  "controller forwards window details and codes",
  examController.includes("details: err.details") && examController.includes("code: err.code")
);

console.log(`\n=====================================`);
console.log(`grade-window wiring: ${passed} passed, 0 failed`);
console.log(`=====================================`);
