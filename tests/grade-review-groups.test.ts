/**
 * Grade Review grouping helpers (stream tabs + column groups).
 * Run: npx tsx tests/grade-review-groups.test.ts
 */
import {
  buildReviewMatrix,
  displayScore,
  filterByStreamTab,
  groupBundlesByAssessment,
  groupGradesByColumn,
  groupIntoBundles,
  groupTeacherGradesBySubject,
  groupUntouchedBySubject,
  reviewStreamTabs,
  teacherSubmissionTabOf,
  type ReviewGrade,
} from "../src/features/grade-review/types.ts";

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
console.log(" GRADE REVIEW GROUPS TESTS");
console.log("=========================================\n");

const grade = (over: Partial<ReviewGrade>): ReviewGrade => ({
  id: over.id || "g",
  status: "SUBMITTED",
  enteredAt: "2026-01-01T00:00:00.000Z",
  studentId: "s",
  classId: "c",
  ...over,
});

const hw = {
  id: "hw",
  shortCode: "HW",
  label: "Homework",
  maxScore: 10,
  weightPct: 20,
};

const grades: ReviewGrade[] = [
  grade({ id: "1", student: { id: "s1", name: "A", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw, score: 5 }),
  grade({ id: "2", student: { id: "s2", name: "B", stream: "SCIENCE" }, structureColumnId: "lab", structureColumn: { ...hw, id: "lab", shortCode: "LAB", maxScore: 20 }, score: 15 }),
  grade({ id: "3", student: { id: "s3", name: "C", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw, score: 10 }),
  grade({ id: "4", student: { id: "s4", name: "D" }, structureColumnId: null, score: 88 }),
];

const tabs = reviewStreamTabs(grades);
assert(tabs[0].key === "ALL" && tabs[0].count === 4, "ALL tab counts every row");
assert(tabs.find((t) => t.key === "ARTS")?.count === 2, "Arts tab counts arts rows");
assert(tabs.find((t) => t.key === "SCIENCE")?.count === 1, "Science tab counts science rows");
assert(tabs.find((t) => t.key === "UNASSIGNED")?.count === 1, "unassigned tab counts rows without a stream");

assert(filterByStreamTab(grades, "ARTS").length === 2, "stream tab filters rows");
assert(filterByStreamTab(grades, "UNASSIGNED")[0].id === "4", "unassigned includes missing streams");
assert(filterByStreamTab(grades, "ALL").length === 4, "ALL does not filter");

const groups = groupGradesByColumn(filterByStreamTab(grades, "ARTS"));
assert(groups.length === 1 && groups[0].grades.length === 2, "same column is one group");
assert(groups[0].column?.shortCode === "HW", "group carries the column metadata");

const mixedGroups = groupGradesByColumn(grades);
assert(mixedGroups.length === 3, "different columns are separate groups");
assert(
  mixedGroups[0].columnId === "hw" && mixedGroups[1].columnId === "lab",
  "groups keep first-seen order"
);
assert(mixedGroups[0].grades.length === 2, "same column and semantics merge");

const sharedGroups = groupGradesByColumn([
  grade({ id: "x1", student: { id: "a", name: "A", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw }),
  grade({ id: "x2", student: { id: "b", name: "B", stream: "SCIENCE" }, structureColumnId: "hw", structureColumn: { ...hw, maxScore: 6, weightPct: 50 } }),
]);
assert(sharedGroups.length === 2, "a shared column id with different stream semantics splits");
assert(sharedGroups[0].key !== sharedGroups[1].key, "split groups have distinct keys");

assert(displayScore(grades[0]) === "5/10 (50%)", "points display with column max");
assert(displayScore(grades[3]) === "88%", "legacy score stays a percentage");
assert(
  displayScore(grade({ score: 7, structureColumnId: "hw" })) === "7 pts",
  "a structure id without metadata is shown as points, not a fake percentage"
);
assert(
  displayScore(grade({ score: 6, maxScore: 6, structureColumnId: "col_legacy" })) ===
    "6/6 (100%)",
  "the entry's stored max is used when the structure no longer resolves"
);
assert(displayScore(grade({ score: null })) === "—", "missing score shows a dash");

const reviewBundles = groupIntoBundles([
  grade({
    id: "b1",
    examComponentId: "comp-1",
    classId: "c1",
    enteredBy: "t1",
    teacher: { id: "t1", name: "Ms A" },
    classroom: { id: "c1", name: "10A" },
    assessmentTitle: "Midterm",
    subject: { id: "sub1", name: "Math" },
    updatedAt: "2026-01-02T00:00:00.000Z",
  }),
  grade({
    id: "b2",
    examComponentId: "comp-1",
    classId: "c2",
    enteredBy: "t2",
    teacher: { id: "t2", name: "Mr B" },
    classroom: { id: "c2", name: "10B" },
    assessmentTitle: "Midterm",
    subject: { id: "sub1", name: "Math" },
    updatedAt: "2026-01-03T00:00:00.000Z",
  }),
  grade({
    id: "b3",
    examComponentId: "comp-2",
    classId: "c1",
    enteredBy: "t1",
    teacher: { id: "t1", name: "Ms A" },
    classroom: { id: "c1", name: "10A" },
    assessmentTitle: "Final",
    subject: { id: "sub1", name: "Math" },
    updatedAt: "2026-01-01T00:00:00.000Z",
  }),
]);
const assessmentGroups = groupBundlesByAssessment(reviewBundles);
assert(assessmentGroups.length === 2, "bundles are grouped by assessment");
assert(
  assessmentGroups[0].key === "comp-1" && assessmentGroups[0].bundles.length === 2,
  "one assessment holds all of its submission bundles"
);
assert(assessmentGroups[0].grades.length === 2, "the assessment carries every mark");
assert(
  assessmentGroups[0].teacherNames.length === 2,
  "the assessment lists its teachers"
);
assert(
  assessmentGroups[1].key === "comp-2",
  "assessments are ordered by most recent activity"
);

const sameClassTwoSubjects = groupIntoBundles([
  grade({ id: "z1", examComponentId: "comp-1", classId: "c1", subjectId: "sub1", enteredBy: "t1" }),
  grade({ id: "z2", examComponentId: "comp-1", classId: "c1", subjectId: "sub2", enteredBy: "t1" }),
]);
assert(
  sameClassTwoSubjects.length === 2,
  "different subjects are separate submission bundles"
);

const matrix = buildReviewMatrix([
  grade({ id: "m1", studentId: "s1", student: { id: "s1", name: "Ada", stream: "ARTS" }, structureColumnId: "hw", structureColumn: hw, score: 5 }),
  grade({ id: "m2", studentId: "s1", student: { id: "s1", name: "Ada", stream: "ARTS" }, structureColumnId: "qz", structureColumn: { ...hw, id: "qz", shortCode: "QZ", label: "Quiz", maxScore: 10, weightPct: 30 }, score: 7 }),
  grade({ id: "m3", studentId: "s2", student: { id: "s2", name: "Bob", stream: "SCIENCE" }, structureColumnId: "hw", structureColumn: hw, score: 9 }),
]);
assert(
  matrix.columns.map((column) => column.columnId).join(",") === "hw,qz",
  "matrix columns are the assessment's structure columns"
);
assert(
  matrix.rows.map((row) => row.student?.name).join(",") === "Ada,Bob",
  "matrix rows are students sorted by name"
);
assert(
  matrix.rows[0].cells.hw?.id === "m1" && matrix.rows[0].cells.qz?.id === "m2",
  "matrix cells map each student to each column"
);
assert(matrix.rows[1].cells.qz === undefined, "a missing mark leaves its cell empty");
assert(
  matrix.rows[0].total.earned === 12 && matrix.rows[0].total.possible === 20,
  "row total sums earned and possible points"
);
assert(
  Math.round(matrix.rows[0].total.weighted || 0) === 62,
  "row total is weighted over the entered columns"
);

const orderedMatrix = buildReviewMatrix([
  grade({ id: "o2", studentId: "s1", structureColumnId: "qz", structureColumn: { ...hw, id: "qz", shortCode: "QZ", order: 1 } }),
  grade({ id: "o1", studentId: "s1", structureColumnId: "hw", structureColumn: { ...hw, order: 0 } }),
]);
assert(
  orderedMatrix.columns.map((column) => column.columnId).join(",") === "hw,qz",
  "matrix headers follow the gradebook structure order"
);

// Same column id, different stream track semantics: each student's total must
// use their own max/weight, not the header's first-seen values.
const perStudentMeta = buildReviewMatrix([
  grade({ id: "p1", studentId: "s1", student: { id: "s1", name: "A", stream: "ARTS" }, structureColumnId: "hw", structureColumn: { ...hw, maxScore: 10, weightPct: 20 }, score: 5 }),
  grade({ id: "p2", studentId: "s2", student: { id: "s2", name: "B", stream: "SCIENCE" }, structureColumnId: "hw", structureColumn: { ...hw, maxScore: 20, weightPct: 50 }, score: 10 }),
]);
assert(
  Math.round(perStudentMeta.rows.find((row) => row.studentId === "s2")!.total.weighted || 0) === 50,
  "row total uses the student's own column max and weight"
);

const clamped = buildReviewMatrix([
  grade({ id: "over", studentId: "s1", structureColumnId: "hw", structureColumn: hw, score: 15 }),
]);
assert(clamped.rows[0].total.earned === 10, "row total clamps points to the column max");

// --- Teacher "My Submissions" ---
assert(teacherSubmissionTabOf(grade({ status: "DRAFT" })) === "UNSUBMITTED", "a plain draft is unsubmitted");
assert(
  teacherSubmissionTabOf(grade({ status: "DRAFT", reviewedBy: "r1" })) === "RETURNED",
  "a reopened draft is returned"
);
assert(teacherSubmissionTabOf(grade({ status: "SUBMITTED" })) === "IN_REVIEW", "submitted is in review");
assert(teacherSubmissionTabOf(grade({ status: "REJECTED" })) === "RETURNED", "rejected is returned");
assert(teacherSubmissionTabOf(grade({ status: "ACCEPTED" })) === "APPROVED", "accepted is approved");

const subjectGroups = groupTeacherGradesBySubject([
  grade({ id: "sg1", subjectId: "sub-b", subject: { id: "sub-b", name: "Science" }, status: "DRAFT", classroom: { id: "c1", name: "10A" } }),
  grade({ id: "sg2", subjectId: "sub-a", subject: { id: "sub-a", name: "Math" }, status: "SUBMITTED", classroom: { id: "c1", name: "10A" } }),
  grade({ id: "sg3", subjectId: "sub-b", subject: { id: "sub-b", name: "Science" }, status: "REJECTED", classroom: { id: "c2", name: "10B" } }),
]);
assert(subjectGroups.length === 2, "one card per subject");
assert(subjectGroups[0].subjectName === "Math", "subject cards are alphabetical");
const scienceGroup = subjectGroups.find((group) => group.key === "sub-b")!;
assert(scienceGroup.grades.length === 2, "a subject card holds all its marks");
assert(
  scienceGroup.counts.UNSUBMITTED === 1 && scienceGroup.counts.RETURNED === 1,
  "subject card counts marks by tab"
);
assert(scienceGroup.classroomNames.length === 2, "subject card lists its classrooms");

const untouchedGroups = groupUntouchedBySubject([
  { key: "c1|r1", examComponentId: "c1", assessmentTitle: "Midterm", periodId: "p1", periodLabel: "Term 1", classId: "r1", className: "10A", subjectId: "s-b", subjectName: "Science", studentCount: 30 },
  { key: "c2|r1", examComponentId: "c2", assessmentTitle: "Final", periodId: "p2", periodLabel: "Term 2", classId: "r1", className: "10A", subjectId: "s-b", subjectName: "Science", studentCount: 30 },
  { key: "c1|r2", examComponentId: "c1", assessmentTitle: "Midterm", periodId: "p1", periodLabel: "Term 1", classId: "r2", className: "10B", subjectId: "s-a", subjectName: "Math", studentCount: 25 },
]);
assert(untouchedGroups.length === 2, "untouched items group by subject");
assert(untouchedGroups[0].subjectName === "Math", "untouched subject groups are alphabetical");
assert(
  untouchedGroups.find((group) => group.key === "s-b")!.items.length === 2,
  "a subject keeps all its untouched assessments"
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All grade review group tests passed");
console.log("=========================================\n");
