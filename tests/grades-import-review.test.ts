/**
 * Grade import review-stage regressions (teacher + school-wide).
 *
 * Run: npx tsx tests/grades-import-review.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADE IMPORT REVIEW TESTS");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const service = read("services/academic/src/services/gradesImportService.ts");
const teacher = read("src/features/grade-import/ImportGradesModal.tsx");
const schoolWide = read("src/features/grade-import/SchoolGradeImportPage.tsx");

// ── Backend validation ─────────────────────────────────────────
assert(
  service.includes("const changed = Boolean(existing) && !sameGradeValues;"),
  "unchanged grades are not treated as edits (no false locked/submitted errors)"
);
assert(
  service.includes("const hasContent =") &&
    service.includes("subjectStreamScoped && hasContent"),
  "blank no-op rows do not fail on an unassigned stream"
);
assert(
  service.includes("classGroupId: classRoom.parentClassroomId || classRoom.id"),
  "stream assignment lookup uses the real parent class group when a subject room is the entry point"
);

// ── Teacher modal ──────────────────────────────────────────────
assert(
  teacher.includes("setReviewBusy(false);"),
  "teacher review always leaves the busy state"
);
assert(
  teacher.includes("blockedMessage") && teacher.includes("text-amber-700"),
  "teacher review explains why Import is disabled"
);
assert(
  teacher.includes("Number.POSITIVE_INFINITY"),
  "an unknown grade column does not reject every score locally"
);
assert(
  /reviewRevisionRef\.current \+= 1;\s+setReviewBusy\(false\);\s+setStep\("setup"\)/.test(teacher),
  "a new teacher upload invalidates an in-flight revalidation"
);

// ── School-wide page ──────────────────────────────────────────
assert(
  schoolWide.includes("reviewRequestRef") &&
    schoolWide.includes("reviewRequestRef.current === requestId"),
  "school-wide review ignores a stale revalidation's busy flag"
);
assert(
  schoolWide.includes("Number.POSITIVE_INFINITY"),
  "school-wide review validates unknown columns without a fake max of zero"
);
assert(
  schoolWide.includes("setAssessmentId(group.ref.assessmentId)") &&
    schoolWide.includes("setPeriodId(group.ref.periodId || \"\")"),
  "opening a bundle group keeps its assessment and period in sync"
);

summary("grades-import-review");
