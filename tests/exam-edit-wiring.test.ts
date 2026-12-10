/**
 * Edit-exam wiring: the modal must expose the full exam window (including the
 * grade deadline) and the date fields must be real, visible native inputs.
 * Run: npx tsx tests/exam-edit-wiring.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

const editModal = read("src/features/exams/components/EditExamModal.tsx");
const examsPage = read("src/features/exams/Page.tsx");
const friendlyDateTime = read(
  "src/features/academic-calendar/components/FriendlyDateTimeField.tsx"
);

let failed = 0;
const check = (condition: boolean, label: string) => {
  if (condition) {
    console.log(`PASSED: ${label}`);
  } else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
};

check(
  editModal.includes("FriendlyDateTimeField"),
  "edit exam uses the shared friendly date/time field"
);
check(
  editModal.includes("gradeSubmissionDeadline") &&
    editModal.includes('id="edit-deadline"'),
  "edit exam exposes the grade submission deadline"
);
check(
  editModal.includes("examComponentId") && editModal.includes("duration"),
  "edit exam can relink the assessment component and change duration"
);
check(
  examsPage.includes("gradeSubmissionDeadline: exam.gradeSubmissionDeadline") &&
    examsPage.includes("examComponentId: exam.examComponentId"),
  "edit form is prefilled with the deadline and linked component"
);
check(
  friendlyDateTime.includes('type="datetime-local"') &&
    !friendlyDateTime.includes("opacity-0"),
  "date/time input is a visible native control (no invisible overlay)"
);

if (failed) {
  console.error(`\n${failed} edit-exam wiring assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll edit-exam wiring checks passed");
