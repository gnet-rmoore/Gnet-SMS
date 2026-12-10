/**
 * Family grade visibility matrix.
 * Run: npx tsx tests/grade-release-visibility.test.ts
 */
import {
  isGradeVisibleToFamily,
  releaseCoversGrade,
  type GradeScopeReleaseLike,
} from "../services/academic/src/lib/gradeVisibility.ts";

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
console.log(" GRADE RELEASE VISIBILITY TESTS");
console.log("=========================================\n");

const examRelease = (over: Partial<GradeScopeReleaseLike> = {}): GradeScopeReleaseLike => ({
  scopeType: "EXAM",
  scopeId: "exam-1",
  status: "RELEASED",
  ...over,
});
const componentRelease = (over: Partial<GradeScopeReleaseLike> = {}): GradeScopeReleaseLike => ({
  scopeType: "COMPONENT",
  scopeId: "comp-1",
  status: "RELEASED",
  ...over,
});
const periodRelease = (over: Partial<GradeScopeReleaseLike> = {}): GradeScopeReleaseLike => ({
  scopeType: "PERIOD",
  scopeId: "period-1",
  status: "RELEASED",
  ...over,
});

const examGrade = {
  studentId: "s1",
  classId: "c1",
  subjectId: "sub1",
  examId: "exam-1",
  examComponentId: "comp-1",
  periodId: "period-1",
};
const componentGrade = { ...examGrade, examId: null };

assert(!isGradeVisibleToFamily({ ...examGrade, status: "SUBMITTED" }, [examRelease()]), "submitted is hidden even when released");
assert(!isGradeVisibleToFamily({ ...examGrade, status: "DRAFT" }, [examRelease()]), "draft is hidden");
assert(!isGradeVisibleToFamily({ ...examGrade, status: "REJECTED" }, [examRelease()]), "rejected is hidden");
assert(!isGradeVisibleToFamily({ ...examGrade, status: "ACCEPTED" }, []), "accepted without release is hidden");
assert(isGradeVisibleToFamily({ ...examGrade, status: "ACCEPTED" }, [examRelease()]), "accepted exam grade released");
assert(isGradeVisibleToFamily({ ...examGrade, status: "RELEASED" }, [examRelease()]), "released status visible");
assert(!isGradeVisibleToFamily({ ...componentGrade, status: "ACCEPTED" }, [examRelease()]), "exam release does not cover component grades");
assert(isGradeVisibleToFamily({ ...componentGrade, status: "ACCEPTED" }, [componentRelease()]), "component release covers component grades");
assert(isGradeVisibleToFamily({ ...componentGrade, status: "ACCEPTED" }, [periodRelease()]), "period release covers component grades");
assert(!isGradeVisibleToFamily({ ...componentGrade, status: "ACCEPTED" }, [componentRelease({ status: "REVOKED" })]), "revoked release hides again");
assert(
  !isGradeVisibleToFamily({ ...examGrade, status: "ACCEPTED" }, [examRelease({ excludedStudentIds: ["s1"] })]),
  "a student excluded from a forced release stays hidden"
);

assert(
  !releaseCoversGrade(examRelease({ studentId: "s2" }), { ...examGrade, status: "ACCEPTED" }),
  "student-narrowed release does not cover another student"
);
assert(
  !releaseCoversGrade(examRelease({ classId: "c2" }), { ...examGrade, status: "ACCEPTED" }),
  "class-narrowed release does not cover another class"
);
assert(
  releaseCoversGrade(examRelease({ studentId: "s1", classId: "c1", subjectId: "sub1" }), {
    ...examGrade,
    status: "ACCEPTED",
  }),
  "matching narrowed release covers the grade"
);
assert(
  !releaseCoversGrade(examRelease({ scopeId: "other-exam" }), { ...examGrade, status: "ACCEPTED" }),
  "release only covers its own scope id"
);
assert(
  !isGradeVisibleToFamily({ ...componentGrade, examComponentId: null, periodId: null, status: "ACCEPTED" }, [componentRelease(), periodRelease()]),
  "a grade with no scope is never released"
);

console.log("\n=========================================");
if (failed) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All grade release visibility tests passed");
console.log("=========================================\n");
