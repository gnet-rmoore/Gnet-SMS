import {
  buildSimpleGradeHeaders,
  buildSimpleGradeRows,
  buildSimpleSchoolGradeImportWorkbook,
  getSimpleGradeHeaderIssues,
  parseSimpleGradeRecords,
  resolveSimpleGradeRows,
} from "../src/features/grade-import/simpleSchoolGradeImport.ts";
import type { GradeImportTemplatePayload } from "../src/features/grade-import/types.ts";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" GRADES IMPORT STREAM TESTS");
console.log("=========================================\n");

const column = {
  key: "a1::HW",
  assessmentId: "a1",
  assessmentLabel: "Midterm",
  structureColumnId: "HW",
  code: "HW",
  label: "Homework",
  componentType: "HOMEWORK",
  legendCategory: "ASSIGNMENT" as const,
  weightPct: 20,
  maxScore: 10,
  isActive: true as const,
  structureSource: "school" as const,
};

function payload(streamEnforcement: boolean): GradeImportTemplatePayload {
  return {
    class: { id: "c1", name: "Grade 5 - A", schoolYearId: null },
    subject: { id: "s1", name: "Math" },
    ...(streamEnforcement ? { streamEnforcement: true } : {}),
    gradingClassroom: {
      id: "r1",
      name: "Grade 5 A - Math",
      subjectId: "s1",
      parentClassroomId: "c1",
    },
    availableSubjects: [],
    availableAcademicYears: [],
    availablePeriods: [],
    needsSubject: false,
    scope: {
      academicYearId: "y1",
      periodId: "p1",
      assessments: [
        {
          id: "a1",
          label: "Midterm",
          shortCode: "MID",
          periodId: "p1",
          periodLabel: "Term 1",
          structureSource: "school",
          gradeSubmissionDeadline: null,
        },
      ],
    },
    columns: [column],
    students: [
      { studentId: "st1", name: "Ada", studentNumber: "1", stream: "ARTS", email: "ada@x.com" },
      { studentId: "st2", name: "Grace", studentNumber: "2", stream: "SCIENCE", email: "grace@x.com" },
      { studentId: "st3", name: "Ada", studentNumber: "3", stream: "SCIENCE", email: "ada2@x.com" },
    ],
    cells: {},
    legend: [],
    limits: { maxRows: 100, maxFileBytes: 1000, estimatedRows: 0 },
  };
}

assert(
  !buildSimpleGradeHeaders(payload(true), "a1").includes("Stream"),
  "school-wide stream enforcement alone does not add the Stream column"
);
assert(
  buildSimpleGradeHeaders({ ...payload(true), stream: "ARTS" }, "a1").includes("Stream"),
  "a legacy payload with a resolved subject stream keeps the column"
);
assert(
  !buildSimpleGradeHeaders(payload(false), "a1").includes("Stream"),
  "stream column is absent for schools without streams"
);
assert(
  buildSimpleGradeHeaders(
    { ...payload(true), subjectStreamScoped: true, subjectStreamScope: "ARTS" },
    "a1"
  ).includes("Stream"),
  "Arts/Science-scoped subjects get the Stream column"
);
assert(
  !buildSimpleGradeHeaders(
    { ...payload(true), subjectStreamScoped: false, subjectStreamScope: "ALL" },
    "a1"
  ).includes("Stream"),
  "All-students subjects have no Stream column even when the school enforces streams"
);

// A gradebook column literally named "Stream" is always reserved: the parser
// treats that header as the stream field, so keeping it would silently drop
// the column's grades.
const streamNamedColumnPayload = {
  ...payload(false),
  columns: [{ ...column, label: "Stream", code: "STR" }],
};
assert(
  getSimpleGradeHeaderIssues(streamNamedColumnPayload, "a1").length === 1,
  "a Stream-named gradebook column is reserved even when streams are off"
);
assert(
  getSimpleGradeHeaderIssues({ ...streamNamedColumnPayload, streamEnforcement: true }, "a1")
    .length === 1,
  "a Stream-named column conflicts when streams are on"
);

const matrix = [
  ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Stream", "Homework"],
  ["Grade 5 - A", "Math", "Ada", "1", "Midterm", "ARTS", "8"],
];
const parsed = parseSimpleGradeRecords(matrix);
assert(parsed.parseErrors.length === 0, "a stream template parses cleanly");
assert(parsed.rows[0]?.stream === "ARTS", "the stream cell is recognized");

const scopedPayload: GradeImportTemplatePayload = {
  ...payload(true),
  subjectStreamScoped: true,
  subjectStreamScope: "ARTS",
};

const arts = resolveSimpleGradeRows(parsed, scopedPayload, "a1");
assert(arts.errors.length === 0, "Arts row resolves without errors");
assert(arts.rows[0]?.studentId === "st1", "the stream disambiguates the student name");

const ambiguousMatrix = [
  ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Homework"],
  ["Grade 5 - A", "Math", "Ada", "", "Midterm", "8"],
];
const ambiguous = resolveSimpleGradeRows(
  parseSimpleGradeRecords(ambiguousMatrix),
  scopedPayload,
  "a1"
);
assert(
  ambiguous.errors.some((message) => message.includes("STREAM_AMBIGUOUS")),
  "an ambiguous name without a stream is rejected with STREAM_AMBIGUOUS"
);

const mismatchMatrix = [
  ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Stream", "Homework"],
  ["Grade 5 - A", "Math", "Grace", "2", "Midterm", "ARTS", "8"],
];
const mismatch = resolveSimpleGradeRows(
  parseSimpleGradeRecords(mismatchMatrix),
  scopedPayload,
  "a1"
);
assert(
  mismatch.errors.some((message) => message.includes("STREAM_MISMATCH")),
  "a declared stream that differs from the student's stream is rejected"
);

// An All-students subject grades the whole roster: a student without a stream
// must not be rejected, while a stream-scoped subject still requires one.
const unassignedMatrix = [
  ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Homework"],
  ["Grade 5 - A", "Math", "Unassigned Kid", "9", "Midterm", "7"],
];
const allScopePayload: GradeImportTemplatePayload = {
  ...payload(true),
  subjectStreamScope: "ALL",
  subjectStreamScopeApplies: true,
  students: [
    ...payload(true).students,
    { studentId: "st9", name: "Unassigned Kid", studentNumber: "9", stream: "", email: "" },
  ],
};
const allScope = resolveSimpleGradeRows(
  parseSimpleGradeRecords(unassignedMatrix),
  allScopePayload,
  "a1"
);
assert(
  allScope.errors.length === 0 && allScope.rows[0]?.studentId === "st9",
  "an unassigned student imports when the subject is open to all"
);

const scopedScope = resolveSimpleGradeRows(
  parseSimpleGradeRecords(unassignedMatrix),
  { ...allScopePayload, subjectStreamScope: "ARTS" },
  "a1"
);
assert(
  scopedScope.errors.some((message) => message.includes("STREAM_UNASSIGNED_STUDENT")),
  "a stream-scoped subject still requires the student's stream"
);

// Download → upload round trip: an All-students subject with mixed streams and
// an unassigned student must resolve every row back.
const cell = (grade: number) => ({
  grade,
  status: "DRAFT",
  isLocked: false,
  isIncomplete: false,
  incompleteNote: null,
  notes: null,
});
const roundTripPayload: GradeImportTemplatePayload = {
  ...payload(true),
  subjectStreamScope: "ALL",
  subjectStreamScopeApplies: true,
  subjectStreamScoped: false,
  students: [
    { studentId: "st1", name: "Ada", studentNumber: "1", stream: "ARTS", email: "" },
    { studentId: "st2", name: "Grace", studentNumber: "2", stream: "SCIENCE", email: "" },
    { studentId: "st9", name: "Unassigned", studentNumber: "9", stream: "", email: "" },
  ],
  cells: {
    "st1:s1:a1::HW": cell(8),
    "st2:s1:a1::HW": cell(9),
    "st9:s1:a1::HW": cell(7),
  },
};
const roundTripHeaders = buildSimpleGradeHeaders(roundTripPayload, "a1");
const roundTripMatrix = [
  roundTripHeaders,
  ...buildSimpleGradeRows(roundTripPayload, "a1").map((row) => [
    row.classGroup,
    row.subject,
    row.student,
    row.studentIdNumber,
    row.assessment,
    ...(roundTripHeaders.includes("Stream") ? [row.stream] : []),
    ...Object.values(row.scores),
  ]),
];
const roundTrip = resolveSimpleGradeRows(
  parseSimpleGradeRecords(roundTripMatrix),
  roundTripPayload,
  "a1"
);
assert(
  roundTrip.errors.length === 0 && roundTrip.rows.length === 3,
  "a downloaded template round-trips every student for an All-students subject"
);

// The real workbook must follow the same rule, not just the header helper.
const XLSX = await import("xlsx");
async function workbookHeaders(template: GradeImportTemplatePayload): Promise<string[]> {
  const bytes = await buildSimpleSchoolGradeImportWorkbook(template, "a1");
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
  return (matrix[0] || []).map(String);
}
const allWorkbookHeaders = await workbookHeaders({
  ...payload(true),
  subjectStreamScoped: false,
  subjectStreamScope: "ALL",
});
const scopedWorkbookHeaders = await workbookHeaders({
  ...payload(true),
  subjectStreamScoped: true,
  subjectStreamScope: "ARTS",
});
assert(
  !allWorkbookHeaders.includes("Stream"),
  "the All-students workbook has no Stream column"
);
assert(
  scopedWorkbookHeaders.includes("Stream"),
  "the Arts/Science workbook has a Stream column"
);

// Row alignment: dropping the Stream column must not shift scores into it.
async function workbookMatrix(template: GradeImportTemplatePayload): Promise<unknown[][]> {
  const bytes = await buildSimpleSchoolGradeImportWorkbook(template, "a1");
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 }) as unknown[][];
}
const gradeCells = {
  "st1:s1:a1::HW": {
    grade: 8,
    status: "DRAFT",
    isLocked: false,
    isIncomplete: false,
    incompleteNote: null,
    notes: null,
  },
};
const unscopedMatrix = await workbookMatrix({
  ...payload(true),
  subjectStreamScoped: false,
  subjectStreamScope: "ALL",
  cells: gradeCells,
});
const unscopedHeaders = (unscopedMatrix[0] || []).map(String);
const unscopedRow = (unscopedMatrix[1] || []).map(String);
assert(
  unscopedHeaders.indexOf("Homework") >= 0 &&
    unscopedRow[unscopedHeaders.indexOf("Homework")] === "8",
  "an All-students workbook row keeps scores aligned when Stream is omitted"
);

const scopedMatrix = await workbookMatrix({
  ...payload(true),
  subjectStreamScoped: true,
  subjectStreamScope: "ARTS",
  cells: gradeCells,
});
const scopedHeaders = (scopedMatrix[0] || []).map(String);
const scopedRow = (scopedMatrix[1] || []).map(String);
assert(
  scopedRow[scopedHeaders.indexOf("Stream")] === "ARTS" &&
    scopedRow[scopedHeaders.indexOf("Homework")] === "8",
  "an Arts/Science workbook row carries the stream and the score in their columns"
);

summary("grades-import-stream");
