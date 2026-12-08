import {
  GRADE_IMPORT_MAX_ROWS,
  GRADE_IMPORT_ROLES,
  gradeImportEntryKey,
  gradeImportTeacherSubjectRoomIds,
  isGradeImportRole,
  isGradeImportRoomAllowed,
  mapGradeImportSheetRow,
  normalizeGradeImportRows,
  scopeGradeImportRooms,
} from "../services/academic/src/domain/gradeImport.ts";
import {
  buildGradeImportRows,
  buildGradeImportValidationSpec,
  GRADE_IMPORT_HEADERS,
} from "../src/features/grade-import/gradeImportTemplate.ts";
import { parseCsvRecords } from "../src/features/grade-import/parseGradeTemplate.ts";
import {
  buildSimpleGradeHeaders,
  buildSimpleGradeRows,
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
  getSimpleGradeHeaderIssues,
  parseSimpleGradeRecords,
  resolveClassGroupName,
  resolveSimpleGradeRows,
  SIMPLE_SCHOOL_GRADE_HEADERS,
} from "../src/features/grade-import/simpleSchoolGradeImport.ts";
import type { GradeImportTemplatePayload } from "../src/features/grade-import/types.ts";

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
console.log(" GRADES IMPORT TESTS");
console.log("=========================================\n");

assert(GRADE_IMPORT_MAX_ROWS === 2000, "import row limit is 2000");
assert(
  GRADE_IMPORT_ROLES.join(",") === "SCHOOL_ADMIN,PRINCIPAL,VPI,TEACHER",
  "school admins, principals, VPI, and teachers can import"
);
assert(isGradeImportRole("SCHOOL_ADMIN"), "school admin allowed");
assert(isGradeImportRole("PRINCIPAL"), "principal allowed");
assert(isGradeImportRole("VPI"), "VPI allowed for school-wide imports");
assert(isGradeImportRole("TEACHER"), "teacher allowed for assigned subjects");

{
  const assignedTeacherRooms = [
    { id: "room-math", subjectId: "sub-math", parentClassroomId: "class-a" },
    { id: "class-a", subjectId: null, parentClassroomId: null },
  ];
  const teacherRoomIds = gradeImportTeacherSubjectRoomIds(assignedTeacherRooms);
  assert(
    teacherRoomIds !== null && teacherRoomIds.has("room-math"),
    "teacher room IDs include an assigned subject room"
  );
  assert(
    !teacherRoomIds?.has("class-a"),
    "parent class groups are not grade-import subject rooms"
  );
  assert(
    !isGradeImportRoomAllowed("class-a", teacherRoomIds),
    "teacher may not import against a parent class group"
  );
  assert(
    isGradeImportRoomAllowed("room-math", teacherRoomIds),
    "teacher may import an assigned subject room"
  );
  assert(
    !isGradeImportRoomAllowed("room-science", teacherRoomIds),
    "teacher may not import an unassigned subject room"
  );
  assert(
    gradeImportTeacherSubjectRoomIds(null) === null,
    "admin/principal/VPI grade import scope is unrestricted"
  );
  assert(
    isGradeImportRoomAllowed("room-science", null),
    "admin/principal/VPI may import any subject room"
  );

  const subjectRooms = [
    { id: "room-math", subjectId: "sub-math" },
    { id: "room-science", subjectId: "sub-science" },
  ];
  const scopedRooms = scopeGradeImportRooms(subjectRooms, teacherRoomIds);
  assert(
    scopedRooms.length === 1 && scopedRooms[0].id === "room-math",
    "teacher subject list is filtered to assigned rooms"
  );
  assert(
    scopeGradeImportRooms(subjectRooms, null).length === 2,
    "admin/principal subject list is not filtered"
  );
}

{
  const mapped = mapGradeImportSheetRow({
    "Student ID": "stu-1",
    "Grading Class ID": "room-1",
    "Column Code": "midterm",
    Score: 18,
    Incomplete: "yes",
  });
  assert(mapped.studentId === "stu-1", "student id header mapped");
  assert(mapped.gradingClassroomId === "room-1", "grading class header mapped");
  assert(mapped.columnCode === "midterm", "column code header mapped");
  assert(mapped.grade === 18, "score header mapped to grade");
  assert(mapped.isIncomplete === "yes", "incomplete header mapped");
  assert(
    mapGradeImportSheetRow({ Notes: "kept" }).notes === "kept",
    "notes header mapped separately from incomplete note"
  );
}

{
  const rows = normalizeGradeImportRows([
    { studentId: "s1", grade: "1,000", __sourceRow: 2 },
    { studentId: "s2", grade: "12,5", __sourceRow: 3 },
    { studentId: "s3", grade: "95.5", notes: "hello", __sourceRow: 4 },
    { studentId: "s4", grade: 10, __sourceRow: 5 },
  ]);
  assert(rows[0].grade === 1000, "grouped thousands are parsed correctly");
  assert(rows[1].errors.some((error) => error.includes("number")), "decimal comma is rejected");
  assert(rows[2].notes === "hello" && rows[2].notesProvided, "uploaded notes are tracked");
  assert(!rows[3].notesProvided, "missing notes column is tracked");

  const strict = normalizeGradeImportRows([
    { studentId: "s5", grade: "0x10" },
    { studentId: "s6", grade: "1e3" },
    { studentId: "s7", grade: "12.5" },
    { studentId: "s8", grade: "", notes: "" },
  ]);
  assert(strict[0].errors.length > 0 && strict[1].errors.length > 0, "hex and exponent scores are rejected");
  assert(strict[2].grade === 12.5, "plain decimals remain valid");
  assert(strict[3].notesProvided && strict[3].notes === null, "blank notes clear an existing note");
}

{
  const records = parseCsvRecords('Score,Notes\n10,"line one\nline two"\n12,ok\n');
  assert(records.length === 3, "quoted newlines do not split CSV records");
  assert(records[1][1] === "line one\nline two", "quoted multiline notes are preserved");
}

{
  const rows = normalizeGradeImportRows([
    { studentId: "s1", subjectId: "sub", grade: 17, __sourceRow: 2 },
    { studentId: "s2", subjectId: "sub", grade: "", __sourceRow: 3 },
    { studentId: "s3", subjectId: "sub", grade: "abc", __sourceRow: 4 },
  ]);
  assert(rows[0].grade === 17 && rows[0].rowNumber === 2, "numeric score normalized");
  assert(rows[1].blankScore && rows[1].grade === null, "blank score skipped");
  assert(rows[2].errors.some((error) => error.includes("number")), "invalid score reported");
}

{
  const key = gradeImportEntryKey({
    studentId: "s1",
    subjectId: "sub",
    gradingClassroomId: "room",
    assessmentId: "a1",
    structureColumnId: "col",
  });
  assert(key === "s1:sub:room:a1:col", "entry key uses canonical identifiers");
}

const template: GradeImportTemplatePayload = {
  class: { id: "class-1", name: "Grade 10A", schoolYearId: "year-1" },
  subject: { id: "subject-1", name: "Math" },
  gradingClassroom: {
    id: "room-1",
    name: "Math 10A",
    subjectId: "subject-1",
    parentClassroomId: "class-1",
  },
  availableSubjects: [{ id: "subject-1", name: "Math", gradingClassroomId: "room-1" }],
  scope: {
    academicYearId: "year-1",
    periodId: "term-1",
    assessments: [
      {
        id: "assessment-1",
        label: "Midterm",
        shortCode: "M1",
        periodId: "term-1",
        periodLabel: "Term 1",
        structureSource: "school",
        gradeSubmissionDeadline: null,
      },
    ],
  },
  columns: [
    {
      key: "assessment-1::col-1",
      assessmentId: "assessment-1",
      assessmentLabel: "Midterm",
      structureColumnId: "col-1",
      code: "MID",
      label: "Midterm score",
      componentType: "EXAM",
      legendCategory: "CLASS",
      weightPct: 100,
      maxScore: 20,
      isActive: true,
      structureSource: "school",
    },
  ],
  students: [{ studentId: "student-1", name: "Ada", studentNumber: "001" }],
  cells: {
    "student-1:subject-1:assessment-1::col-1": {
      grade: 18,
      status: "DRAFT",
      isLocked: false,
      isIncomplete: false,
      incompleteNote: null,
      notes: "Existing note",
    },
  },
  legend: [
    { category: "CLASS", minScore: 90, maxScore: 100, gradeLetter: "A" },
    { category: "CLASS", minScore: 0, maxScore: 89, gradeLetter: "F" },
  ],
  limits: { maxRows: 2000, maxFileBytes: 5 * 1024 * 1024, estimatedRows: 1 },
};

{
  const rows = buildGradeImportRows(template);
  assert(rows.length === 1, "template has one row per student/column");
  assert(rows[0].grade === 18, "existing grade exported");
  assert(rows[0].letter === "A", "letter derived from percent score");
  assert(rows[0].notes === "Existing note", "existing notes are exported for round-trip");
  assert(
    GRADE_IMPORT_HEADERS.indexOf("Notes") === GRADE_IMPORT_HEADERS.indexOf("Note") + 1,
    "Notes column follows incomplete Note column"
  );
  assert(rows[0].className === "Grade 10A", "template rows carry a readable class label");
  assert(buildGradeImportValidationSpec().rules[0].column === "N", "teacher validation targets column N");
}

{
  const headers = buildSimpleGradeHeaders(template, "assessment-1");
  assert(
    headers.join("|") === "Class Group|Subject|Student|Student ID|Assessment|Midterm score",
    "simple template uses only recognition and Gradebook structure headers"
  );
  assert(
    SIMPLE_SCHOOL_GRADE_HEADERS.length === 5,
    "simple template has exactly five recognition headers"
  );
  const omitted = [
    "Subject ID",
    "Grading Class ID",
    "Assessment ID",
    "Column ID",
    "Letter (CLASS legend)",
    "Note",
    "Notes",
    "Max Score",
    "Score",
    "Incomplete",
    "Weight %",
    "Legend category",
  ];
  assert(!headers.some((header) => omitted.includes(header)), "simple template omits ID and derived columns");
}

{
  const conflicting: GradeImportTemplatePayload = {
    ...template,
    columns: [{ ...template.columns[0], label: "Student" }],
  };
  const issues = getSimpleGradeHeaderIssues(conflicting, "assessment-1");
  assert(
    issues.some((message) => message.includes("conflicts with a built-in template column")),
    "gradebook structure names that collide with recognition columns are rejected"
  );
  assert(
    getSimpleGradeHeaderIssues(template, "assessment-1").length === 0,
    "valid gradebook structure names pass header validation"
  );
}

{
  const simpleRows = buildSimpleGradeRows(template, "assessment-1");
  assert(simpleRows.length === 1, "simple template has one row per student");
  assert(simpleRows[0].student === "Ada", "simple template uses the student name");
  assert(simpleRows[0].studentIdNumber === "001", "simple template uses the student ID number");
  assert(simpleRows[0].scores["Midterm score"] === 18, "simple template carries existing grade under structure header");
}

{
  const subjectRoomTemplate: GradeImportTemplatePayload = {
    ...template,
    class: { ...template.class, name: "Grade 10A - Math" },
  };
  const simpleRows = buildSimpleGradeRows(subjectRoomTemplate, "assessment-1");
  assert(
    simpleRows[0].classGroup === "Grade 10A",
    "template writes the class group without the subject suffix"
  );
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "Midterm", 20],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, subjectRoomTemplate, "assessment-1");
  assert(
    resolved.errors.length === 0 && resolved.rows.length === 1,
    "uploaded class group matches the normalized template value"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "Midterm", 19],
    ["Grade 10A", "Math", "Ada", "Midterm", ""],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(parsed.gradeHeaders.join("|") === "Midterm score", "parser finds Gradebook structure headers");
  assert(resolved.rows.length === 1, "blank structure cells are skipped");
  assert(resolved.rows[0].grade === 19, "uploaded structure score is mapped to the grade");
  assert(resolved.rows[0].studentId === "student-1", "student name resolves to roster ID");
  assert(resolved.rows[0].assessmentId === "assessment-1", "assessment label resolves to ID");
  assert(resolved.rows[0].structureColumnId === "col-1", "structure header resolves to column ID");
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Unknown", "Midterm", 10],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(resolved.rows.length === 0, "unknown student produces no importable rows");
  assert(
    resolved.errors.some((message) => message.includes("Student was not found")),
    "unknown student is reported"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "Midterm", 10, 12],
  ]);
  assert(
    parsed.parseErrors.some((message) => message.includes("Duplicate header")),
    "duplicate structure headers are rejected"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "001", "Midterm", 20],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(
    resolved.errors.length === 0 && resolved.rows.length === 1,
    "Student ID resolves a roster row"
  );
  assert(
    resolved.rows[0].studentId === "student-1",
    "Student ID maps to the canonical student ID"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "999", "Midterm", 20],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(resolved.rows.length === 0, "unknown Student ID produces no importable rows");
  assert(
    resolved.errors.some((message) => message.includes("Student ID was not found")),
    "unknown Student ID is reported"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Student ID", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Grace", "001", "Midterm", 20],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(resolved.rows.length === 0, "mismatched Student ID and name produces no importable rows");
  assert(
    resolved.errors.some((message) => message.includes("do not match")),
    "mismatched Student ID and name is reported"
  );
}

{
  const parsed = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "Midterm", 19],
  ]);
  const resolved = resolveSimpleGradeRows(parsed, template, "assessment-1");
  assert(
    resolved.errors.length === 0 && resolved.rows.length === 1,
    "templates without a Student ID still resolve by name"
  );
}

{
  assert(
    resolveClassGroupName("Grade 11 - Chemistry", "Grade 11", "Chemistry") === "Grade 11",
    "class group prefers the parent class name over the subject room name"
  );
  assert(
    resolveClassGroupName("Grade 11 - Chemistry", null, "Chemistry") === "Grade 11",
    "class group strips a trailing subject name when no parent is available"
  );
  assert(
    resolveClassGroupName("Grade 11", null, "Chemistry") === "Grade 11",
    "plain class group names are left unchanged"
  );
}

{
  assert(
    gradeImportSubjectLabel("Mathematics", "MATH", "subject-1") === "Mathematics",
    "subject select uses the subject name"
  );
  assert(
    gradeImportSubjectLabel("subject-1", "MATH", "subject-1") === "MATH",
    "subject select falls back to the subject code instead of an id"
  );
  assert(
    gradeImportSubjectLabel("subject-1", null, "subject-1") === "",
    "subject select never returns a raw subject id"
  );
}

{
  assert(
    gradeImportPeriodLabel({ id: "period-1", label: "Term 1", orderIndex: 0 }) === "Term 1",
    "period select uses the period label"
  );
  assert(
    gradeImportPeriodLabel({ id: "period-1", label: "", shortCode: "P1", orderIndex: 0 }) === "P1",
    "period select falls back to the short code"
  );
  assert(
    gradeImportPeriodLabel({ id: "period-1", label: "period-1", orderIndex: 1 }) === "Period 2",
    "period select never returns a raw period id"
  );
}

{
  assert(
    gradeImportAssessmentLabel({ id: "assessment-1", label: "Midterm", shortCode: "M1" }) ===
      "Midterm (M1)",
    "assessment select includes its short code"
  );
  assert(
    gradeImportAssessmentLabel({ id: "assessment-1", label: "", shortCode: "M1" }) === "M1",
    "assessment select falls back to its short code"
  );
  assert(
    gradeImportAssessmentLabel({
      id: "assessment-1",
      label: "assessment-1",
      shortCode: "assessment-1",
    }) === "Assessment",
    "assessment select never returns a raw assessment id"
  );
}

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All grades-import tests passed");
