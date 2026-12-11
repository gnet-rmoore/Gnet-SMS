/**
 * Submission-window source precedence: a scheduled Exam owns the window;
 * the Academic Calendar component is only a fallback.
 * Run: npx tsx tests/grade-window-precedence.test.ts
 */
import { resolveSubmissionWindow } from "../services/academic/src/lib/gradeAccess.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

type ExamRow = {
  id: string;
  classId: string | null;
  endDate: string | null;
  gradeSubmissionDeadline: string;
  examComponentId: string | null;
};
type ComponentRow = {
  id: string;
  label: string;
  periodId: string;
  examEndDate: string | null;
  gradeSubmissionDeadline: string | null;
  isGraded: boolean;
};

function makePrisma(data: {
  exams?: ExamRow[];
  components?: ComponentRow[];
  schedules?: Array<{ examId: string; classId: string; endAt: string }>;
  release?: { scopeType: string; scopeId: string } | null;
}) {
  const exams = data.exams || [];
  const components = data.components || [];
  const schedules = data.schedules || [];
  return {
    exam: {
      findUnique: async ({ where }: any) => exams.find((row) => row.id === where.id) || null,
      findMany: async ({ where }: any) =>
        exams.filter(
          (row) =>
            row.examComponentId === where.examComponentId &&
            (!where.OR ||
              where.OR.some((cond: any) => (cond.classId ?? null) === (row.classId ?? null)))
        ),
    },
    examComponent: {
      findUnique: async ({ where }: any) =>
        components.find((row) => row.id === where.id) || null,
    },
    examSchedule: {
      findFirst: async ({ where }: any) =>
        schedules.find(
          (row) => row.examId === where.examId && row.classId === where.classId
        ) || null,
    },
    gradeScopeRelease: {
      findFirst: async () => data.release || null,
    },
  } as any;
}

const component: ComponentRow = {
  id: "component-1",
  label: "Mid-Term",
  periodId: "period-1",
  // Deliberately bad calendar dates: opening is after closing.
  examEndDate: "2026-12-10T17:00:00.000Z",
  gradeSubmissionDeadline: "2026-12-08T17:00:00.000Z",
  isGraded: true,
};
const exam: ExamRow = {
  id: "exam-1",
  classId: null,
  endDate: "2026-12-01T17:00:00.000Z",
  gradeSubmissionDeadline: "2026-12-15T17:00:00.000Z",
  examComponentId: "component-1",
};
const now = new Date("2026-12-05T12:00:00.000Z");

const assessment = await resolveSubmissionWindow({
  prisma: makePrisma({ exams: [exam], components: [component] }),
  schoolId: "school-1",
  examComponentId: "component-1",
  classId: "class-1",
  now,
});
check(assessment.state === "OPEN", "linked Exam wins over conflicting calendar dates");
check(
  assessment.opensAt === exam.endDate && assessment.closesAt === exam.gradeSubmissionDeadline,
  "window uses the Exam opening and deadline"
);
check(
  assessment.sources.length === 1 && assessment.sources[0] === "EXAM",
  "calendar component is not combined with the Exam"
);

const noExam = await resolveSubmissionWindow({
  prisma: makePrisma({ components: [component] }),
  schoolId: "school-1",
  examComponentId: "component-1",
  classId: "class-1",
  now,
});
check(noExam.state === "INVALID", "calendar-only bad dates are still reported");

const examMode = await resolveSubmissionWindow({
  prisma: makePrisma({ exams: [exam], components: [component] }),
  schoolId: "school-1",
  examId: "exam-1",
  examComponentId: "component-1",
  classId: "class-1",
  now,
});
check(
  examMode.state === "OPEN" &&
    examMode.closesAt === exam.gradeSubmissionDeadline &&
    examMode.sources[0] === "EXAM",
  "exam-mode entry ignores the calendar component deadline"
);

const classExam: ExamRow = {
  ...exam,
  id: "exam-class",
  classId: "class-1",
  endDate: "2026-12-03T17:00:00.000Z",
  gradeSubmissionDeadline: "2026-12-14T17:00:00.000Z",
};
const withSitting = await resolveSubmissionWindow({
  prisma: makePrisma({
    exams: [exam, classExam],
    components: [component],
    schedules: [
      { examId: "exam-class", classId: "class-1", endAt: "2026-12-04T10:00:00.000Z" },
    ],
  }),
  schoolId: "school-1",
  examComponentId: "component-1",
  classId: "class-1",
  now,
});
check(
  withSitting.opensAt === "2026-12-04T10:00:00.000Z" &&
    withSitting.closesAt === classExam.gradeSubmissionDeadline,
  "class-specific Exam and its sitting are preferred"
);

const released = await resolveSubmissionWindow({
  prisma: makePrisma({
    exams: [exam],
    components: [component],
    release: { scopeType: "COMPONENT", scopeId: "component-1" },
  }),
  schoolId: "school-1",
  examComponentId: "component-1",
  classId: "class-1",
  now,
});
check(released.state === "RELEASED", "release still wins over the Exam window");

console.log("");
if (failed) {
  console.error(`${failed} grade-window precedence assertion(s) failed`);
  process.exit(1);
}
console.log("All grade-window precedence checks passed");
