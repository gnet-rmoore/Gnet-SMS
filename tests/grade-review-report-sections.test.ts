/**
 * Grade Review report section builders must not throw on a minimal school.
 * Run: npx tsx tests/grade-review-report-sections.test.ts
 */
import {
  buildAudit,
  buildRecommendations,
  buildTeacherPerformance,
  buildTeacherRows,
} from "../services/academic/src/services/gradeReviewReportService.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const component = {
  id: "component-1",
  periodId: "period-1",
  label: "Mid-Term",
  weightPct: 50,
};
const room = {
  id: "room-1",
  name: "Grade 9 A",
  schoolId: "school-1",
  subjectId: "subject-1",
  gradeLevelId: "level-1",
  parentClassroomId: "homeroom-1",
  stream: null,
  streamPolicy: "INHERIT",
  ownerTeacherId: "teacher-1",
};
const expected = [
  {
    studentId: "student-1",
    subjectId: "subject-1",
    classId: "room-1",
    homeroomId: "homeroom-1",
    examComponentId: "component-1",
    periodId: "period-1",
    structureColumnId: "hw",
    maxScore: 10,
    weightPct: 40,
    stream: null,
  },
  {
    studentId: "student-1",
    subjectId: "subject-1",
    classId: "room-1",
    homeroomId: "homeroom-1",
    examComponentId: "component-1",
    periodId: "period-1",
    structureColumnId: "exam",
    maxScore: 50,
    weightPct: 60,
    stream: null,
  },
  {
    studentId: "student-1",
    subjectId: "subject-1",
    classId: "room-1",
    homeroomId: "homeroom-1",
    examComponentId: "component-1",
    periodId: "period-1",
    structureColumnId: "quiz",
    maxScore: 20,
    weightPct: 0,
    stream: null,
  },
];
const entry = {
  id: "entry-1",
  studentId: "student-1",
  subjectId: "subject-1",
  classId: "room-1",
  examComponentId: "component-1",
  resolvedComponentId: "component-1",
  structureColumnId: "hw",
  examId: null,
  schoolId: "school-1",
  schoolYearId: "year-1",
  score: 8,
  maxScore: 10,
  status: "ACCEPTED",
  enteredBy: "teacher-1",
  updatedAt: "2026-12-01T10:00:00.000Z",
  reviewedBy: null,
  isIncomplete: false,
};

const entryExam = {
  ...entry,
  id: "entry-2",
  structureColumnId: "exam",
  score: 25,
  maxScore: 50,
};

const context: any = {
  scope: {
    schoolId: "school-1",
    schoolName: "Test School",
    schoolSlug: "test-school",
    schoolYearId: "year-1",
    schoolYearKey: "2026-2027",
    schoolYearLabel: "2026–2027",
    patternType: "THREE_TERM",
    periodKindLabel: "Term",
    scopeType: "PERIOD",
    periodId: "period-1",
    periodLabel: "Term 1",
    examComponentId: null,
    componentLabel: null,
    dateFrom: null,
    dateTo: null,
    statusMode: "OFFICIAL",
    threshold: 60,
    topN: 10,
    filters: {},
  },
  schoolInfo: { name: "Test School", slug: "test-school" },
  year: null,
  pattern: null,
  periods: [{ id: "period-1", label: "Term 1", shortCode: "T1", startDate: new Date("2026-09-01"), endDate: new Date("2026-12-15") }],
  components: [component],
  componentById: new Map([[component.id, component]]),
  periodById: new Map([["period-1", { id: "period-1", label: "Term 1" }]]),
  allClassrooms: [room, { ...room, id: "homeroom-1", subjectId: null }],
  homeroomById: new Map([["homeroom-1", { ...room, id: "homeroom-1", subjectId: null }]]),
  subjectRooms: [room],
  studentStreams: new Map([["student-1", null]]),
  studentNames: new Map([["student-1", "Ada Johnson"]]),
  teacherNames: new Map([["teacher-1", "Ms. Johnson"]]),
  teacherRolesByRoom: new Map([["room-1", [{ userId: "teacher-1", role: "TEACHER" }]]]),
  roomStudentIds: new Map([["room-1", ["student-1"]]]),
  studentHomeroomTally: new Map([["student-1", new Map([["homeroom-1", 1]])]]),
  dimensions: new Map([
    [
      "student-1",
      {
        studentId: "student-1",
        name: "Ada Johnson",
        gender: "FEMALE",
        stream: null,
        gradeLevelId: "level-1",
        gradeLevelName: "Grade 9",
        divisionId: "division-1",
        divisionName: "High School",
        classId: "homeroom-1",
        className: "Grade 9 A",
        homeroomId: "homeroom-1",
        homeroomName: "Grade 9 A",
        isActive: true,
      },
    ],
  ]),
  allowedStudentIds: new Set(["student-1"]),
  expectedCells: expected,
  expectedBySlot: new Map([
    ["student-1|subject-1|room-1|component-1|hw", expected[0]],
    ["student-1|subject-1|room-1|component-1|exam", expected[1]],
    ["student-1|subject-1|room-1|component-1|quiz", expected[2]],
  ]),
  expectedByStudent: new Map([["student-1", expected]]),
  entries: [entry, entryExam],
  latestEntries: new Map([
    ["student-1|subject-1|room-1|component-1|hw", entry],
    ["student-1|subject-1|room-1|component-1|exam", entryExam],
  ]),
  slotCounts: new Map([["student-1|subject-1|room-1|component-1|hw", 1]]),
  entriesByStudent: new Map([["student-1", [entry, entryExam]]]),
  exams: [],
  closesAtByComponent: new Map([["component-1", "2026-12-15T23:59:00.000Z"]]),
  columnIdsByComponent: new Map([["component-1", new Set(["hw", "exam"])]]),
  outcomes: new Map([
    [
      "student-1",
      {
        studentId: "student-1",
        overallAverage: 72,
        subjectsGraded: 1,
        subjectAverages: { "subject-1": 72 },
        lowestSubjectAverage: 72,
        passed: true,
        allSubjectsPassed: true,
        letter: "C",
      },
    ],
  ]),
  outcomeRows: [
    {
      studentId: "student-1",
      subjectId: "subject-1",
      componentId: "component-1",
      weightPct: 50,
      percent: 72,
    },
  ],
  scales: [{ minScore: 0, maxScore: 100, gradeLetter: "C", remark: "Pass" }],
  warnings: [],
  gradeLevels: [{ id: "level-1", name: "Grade 9", divisionId: "division-1", sortOrder: 9, nextGradeLevelId: "level-2" }],
  divisions: [{ id: "division-1", name: "High School" }],
  subjects: [{ id: "subject-1", name: "Mathematics", code: "MTH" }],
  batches: [
    {
      id: "batch-1",
      teacherId: "teacher-1",
      examComponentId: "component-1",
      classId: "room-1",
      status: "ACCEPTED",
      submittedAt: new Date("2026-12-01T10:00:00.000Z"),
      reviewedAt: new Date("2026-12-01T12:00:00.000Z"),
    },
  ],
  attendance: new Map([["student-1", { attendanceRate: 97, total: 40 }]]),
  suspendedStudentIds: new Set(),
};

const input = {
  schoolYearId: null,
  scopeType: "PERIOD" as const,
  periodId: "period-1",
  examComponentId: null,
  classId: null,
  gradeLevelId: null,
  divisionId: null,
  stream: null,
  gender: null,
  statusMode: "OFFICIAL" as const,
  includeInactive: false,
  auditFilter: null,
  topN: 10,
  page: 1,
  pageSize: 25,
};

const audit = buildAudit(context, input);
check(Boolean(audit.summary) && Array.isArray(audit.rows), "audit builds");
check(audit.rows[0]?.classification === "PARTIAL", "audit classifies a half-filled student");
check(
  audit.rows[0]?.numericAverage === 65,
  "audit average normalises each column by its own max score (80% and 50% → 65)"
);

const teachers = buildTeacherRows(context);
check(teachers.length === 1 && teachers[0].teacherName === "Ms. Johnson", "teacher rows build");

const performance = buildTeacherPerformance(context, teachers, audit.allRows);
check(performance.length === 1 && performance[0].teacherId === "teacher-1", "teacher performance builds");

const sections = {
  submission: {
    expectedCells: 2,
    submittedCells: 1,
    missingCells: 1,
    draftCells: 0,
    returnedCells: 0,
    submittedPct: 50,
    unsubmittedPct: 50,
    studentsWithCompleteSubmissions: 0,
    studentsWithPartialSubmissions: 1,
    studentsWithNoSubmissions: 0,
    byComponent: [],
    byStream: [],
  },
  teachers,
  passFail: { failPctOfGraded: 0, ungraded: 0, ungradedPctOfRoster: 0 },
  breakdowns: { DIVISION: [] },
  doublePromotion: [],
  audit: { summary: audit.summary, rows: audit.rows, total: audit.total, page: 1, pageSize: 25 },
};
const recommendations = buildRecommendations(context, sections);
check(Array.isArray(recommendations), "recommendations build");
check(
  recommendations.some((item) => item.code === "LOW_SUBMISSION_RATE"),
  "recommendations flag a low submission rate"
);

// Degraded inputs must not throw either.
const emptyContext: any = {
  ...context,
  allowedStudentIds: new Set(),
  expectedCells: [],
  expectedBySlot: new Map(),
  expectedByStudent: new Map(),
  entries: [],
  latestEntries: new Map(),
  slotCounts: new Map(),
  entriesByStudent: new Map(),
  outcomes: new Map(),
  outcomeRows: [],
  batches: [],
  teacherRolesByRoom: new Map(),
};
const emptyAudit = buildAudit(emptyContext, input);
check(emptyAudit.rows.length === 0 && emptyAudit.total === 0, "audit handles an empty school");
const emptyTeachers = buildTeacherRows(emptyContext);
check(emptyTeachers.length === 0, "teacher rows handle an empty school");
const emptyPerformance = buildTeacherPerformance(emptyContext, emptyTeachers, emptyAudit.allRows);
check(emptyPerformance.length === 0, "teacher performance handles an empty school");
const emptyRecommendations = buildRecommendations(emptyContext, {
  submission: { ...sections.submission, expectedCells: 0, submittedPct: 0 },
  teachers: [],
  passFail: { failPctOfGraded: 0, ungraded: 0, ungradedPctOfRoster: 0 },
  breakdowns: { DIVISION: [] },
  doublePromotion: [],
  audit: { summary: emptyAudit.summary },
});
check(
  emptyRecommendations.some((item) => item.code === "NO_EXPECTED_CELLS"),
  "empty school gets the expected-cells recommendation"
);

console.log("");
if (failed) {
  console.error(`${failed} report section assertion(s) failed`);
  process.exit(1);
}
console.log("All report section builder checks passed");
