/**
 * Exam Details submissions-summary builder.
 * Run: npx tsx tests/exam-submissions-summary.test.ts
 */
import assert from "node:assert/strict";
import { buildSubmissionSummary } from "../services/academic/src/lib/submissionSummary.ts";

const classrooms = new Map([
  [
    "class-1",
    {
      id: "class-1",
      name: "Grade 9 A",
      subjectId: "subject-1",
      gradeLevelId: "level-1",
    },
  ],
]);
const subjects = new Map([["subject-1", "Mathematics"]]);
const levels = new Map([["level-1", "Grade 9"]]);
const teachers = new Map([["teacher-1", "Ms. Johnson"]]);

const summary = buildSubmissionSummary({
  gradeEntries: [
    { classId: "class-1", enteredBy: "teacher-1", status: "DRAFT", enteredAt: "2026-12-01T08:00:00Z" },
    { classId: "class-1", enteredBy: "teacher-1", status: "ACCEPTED", enteredAt: "2026-12-02T08:00:00Z" },
    { classId: "class-1", enteredBy: "teacher-1", status: "RELEASED", enteredAt: "2026-12-03T08:00:00Z" },
    { classId: "class-1", enteredBy: "teacher-2", status: "SUBMITTED", enteredAt: "2026-12-04T08:00:00Z" },
    { classId: "missing-class", enteredBy: null, status: "DRAFT", enteredAt: "2026-12-05T08:00:00Z" },
  ],
  classroomById: classrooms,
  subjectNameById: subjects,
  gradeLevelNameById: levels,
  teacherNameById: teachers,
});

assert.equal(summary.length, 3, "groups by classroom and teacher");

const first = summary.find((group) => group.teacherId === "teacher-1");
assert.ok(first, "teacher-1 group exists");
assert.equal(first.teacher.name, "Ms. Johnson", "teacher name is resolved");
assert.equal(first.classroom.subject.name, "Mathematics", "subject name is resolved");
assert.equal(first.classroom.gradeLevel.name, "Grade 9", "grade level is resolved");
assert.equal(first.counts.RELEASED, 1, "unknown status is counted, not NaN");
assert.equal(first.status, "MIXED", "unknown status is reported as mixed, not accepted");
assert.equal(
  first.lastSubmitted,
  "2026-12-03T08:00:00.000Z",
  "lastSubmitted keeps the newest entry"
);

const second = summary.find((group) => group.teacherId === "teacher-2");
assert.equal(second?.status, "SUBMITTED", "submitted wins over draft");

const unassigned = summary.find((group) => group.teacherId === null);
assert.ok(unassigned, "unassigned teacher group exists");
assert.equal(unassigned.teacher.name, null, "missing teacher name stays null");
assert.equal(unassigned.classroom.name, null, "missing classroom is null-safe");
assert.equal(unassigned.classroom.subject.name, null, "missing subject is null-safe");

const rejected = buildSubmissionSummary({
  gradeEntries: [
    { classId: "class-1", enteredBy: "teacher-1", status: "ACCEPTED", enteredAt: "2026-12-01T08:00:00Z" },
    { classId: "class-1", enteredBy: "teacher-1", status: "REJECTED", enteredAt: "2026-12-02T08:00:00Z" },
  ],
  classroomById: classrooms,
  subjectNameById: subjects,
  gradeLevelNameById: levels,
  teacherNameById: teachers,
});
assert.equal(rejected[0].status, "REJECTED", "rejected wins over accepted");

const allAccepted = buildSubmissionSummary({
  gradeEntries: [
    { classId: "class-1", enteredBy: "teacher-1", status: "ACCEPTED", enteredAt: "2026-12-01T08:00:00Z" },
    { classId: "class-1", enteredBy: "teacher-1", status: "ACCEPTED", enteredAt: "2026-12-02T08:00:00Z" },
  ],
  classroomById: classrooms,
  subjectNameById: subjects,
  gradeLevelNameById: levels,
  teacherNameById: teachers,
});
assert.equal(allAccepted[0].status, "ACCEPTED", "all-accepted group is accepted");

const invalidDate = buildSubmissionSummary({
  gradeEntries: [
    { classId: "class-1", enteredBy: "teacher-1", status: "DRAFT", enteredAt: "not-a-date" },
  ],
  classroomById: classrooms,
  subjectNameById: subjects,
  gradeLevelNameById: levels,
  teacherNameById: teachers,
});
assert.equal(
  invalidDate[0].lastSubmitted,
  "1970-01-01T00:00:00.000Z",
  "invalid dates are normalized instead of throwing"
);

console.log("All exam submissions-summary checks passed");
