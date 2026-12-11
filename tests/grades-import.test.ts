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
  buildGradeImportGroups,
  buildGradeScopeIndex,
  expandGradeFiles,
  resolveParsedFileScope,
} from "../src/features/grade-import/gradeImportBundle.ts";
import { strToU8, zipSync } from "fflate";
import {
  buildSimpleGradeHeaders,
  buildSimpleGradeRows,
  gradeImportAssessmentLabel,
  gradeImportPeriodLabel,
  gradeImportSubjectLabel,
  gradeInputErrors,
  decodeGradeText,
  getSimpleGradeHeaderIssues,
  parseSimpleGradeRecords,
  parseSimpleGradeTemplateContent,
  resolveClassGroupName,
  resolveSimpleGradeRows,
  SIMPLE_SCHOOL_GRADE_HEADERS,
} from "../src/features/grade-import/simpleSchoolGradeImport.ts";
import type { GradeImportTemplatePayload } from "../src/features/grade-import/types.ts";
import { cleanGradeValue as cleanSpaGrade } from "../src/lib/gradeValue.ts";
import { cleanGradeValue as cleanApiGrade } from "../services/academic/src/domain/gradeValue.ts";
import { planGradeValueFix } from "../services/academic/src/lib/gradeValueSanitize.ts";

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
  assert(rows[1].grade === 12.5, "decimal comma is read as a decimal");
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

{
  assert(gradeInputErrors("", 20).length === 0, "blank edited score is allowed");
  assert(gradeInputErrors("0", 20).length === 0, "zero is a valid edited score");
  assert(gradeInputErrors("1,000", 2000).length === 0, "grouped thousands match the server grammar");
  assert(gradeInputErrors("12,5", 20).length === 0, "comma decimal is accepted in the editor");
  assert(gradeInputErrors("1e3", 2000).length > 0, "exponent is rejected in the editor");
  assert(gradeInputErrors("25", 20).length > 0, "out-of-range edited score is rejected");
  assert(gradeInputErrors("-1", 20).length > 0, "negative edited score is rejected");
}

{
  const bom = new Uint8Array([0xff, 0xfe]);
  const utf16 = new Uint8Array(Buffer.from("Class Group,Subject\nGrade 10A,Math", "utf16le"));
  assert(
    decodeGradeText(new Uint8Array([...bom, ...utf16])).includes("Grade 10A"),
    "UTF-16LE CSV exports are decoded"
  );

  const wide = parseSimpleGradeRecords([
    ["Class Group", "Subject", "Student", "Assessment", "Midterm score"],
    ["Grade 10A", "Math", "Ada", "Midterm", 20, "stray"],
  ]);
  assert(
    wide.parseErrors.some((message) => message.includes("no matching header")),
    "non-empty cells beyond the header row are reported"
  );

  const zip = zipSync({
    "__MACOSX/junk": strToU8("x"),
    "Grade 10A/Math.csv": strToU8("Class Group,Subject\nGrade 10A,Math\n"),
  });
  const expanded = expandGradeFiles([{ name: "bundle.zip", bytes: zip }]);
  assert(
    expanded.files.length === 1 && expanded.files[0].path === "Grade 10A/Math.csv",
    "ZIP expansion keeps templates and skips OS junk"
  );
  assert(
    expanded.issues.some((issue) => issue.code === "IGNORED_FILE"),
    "ZIP junk files are reported as warnings"
  );

  const index = buildGradeScopeIndex([
    { room: { id: "room-1", subjectId: "subject-1", subjectName: "Math" }, payload: template },
  ]);
  const csv =
    "Class Group,Subject,Student,Assessment,Midterm score\nGrade 10A,Math,Ada,Midterm,19\n";
  const parsed = await parseSimpleGradeTemplateContent({ name: "Math.csv", bytes: strToU8(csv) });
  const built = buildGradeImportGroups(
    [{ file: { name: "Math.csv", path: "Math.csv", bytes: strToU8(csv) }, template: parsed }],
    index,
    { academicYearId: "year-1" }
  );
  assert(
    built.groups.length === 1 && built.groups[0].rows.length === 1,
    "bundle rows are grouped by subject and assessment"
  );
  assert(
    built.groups[0].request.academicYearId === "year-1" &&
      built.groups[0].request.periodId === "term-1",
    "bundle requests carry the selected year and the assessment period"
  );

  const conflict = buildGradeImportGroups(
    [
      { file: { name: "a.csv", path: "a.csv", bytes: strToU8(csv) }, template: parsed },
      {
        file: { name: "b.csv", path: "b.csv", bytes: strToU8(csv.replace("19", "20")) },
        template: await parseSimpleGradeTemplateContent({
          name: "b.csv",
          bytes: strToU8(csv.replace("19", "20")),
        }),
      },
    ],
    index,
    { academicYearId: "year-1" }
  );
  assert(
    conflict.issues.some((issue) => issue.code === "CONFLICTING_SCORE"),
    "different scores for the same cell across files are a conflict"
  );

  // An All-students subject template carries both Arts and Science students.
  // It must resolve to one subject, not be rejected as a mixed scope.
  const mixedIndex = buildGradeScopeIndex([
    {
      room: { id: "room-1", subjectId: "subject-1", subjectName: "Math" },
      payload: { ...template, stream: "ARTS" },
    },
    {
      room: { id: "room-1", subjectId: "subject-1", subjectName: "Math" },
      payload: { ...template, stream: "SCIENCE" },
    },
  ]);
  const mixedCsv =
    "Class Group,Subject,Student,Assessment,Stream,Midterm score\nGrade 10A,Math,Ada,Midterm,ARTS,19\nGrade 10A,Math,Grace,Midterm,SCIENCE,18\n";
  const mixedParsed = await parseSimpleGradeTemplateContent({
    name: "Mixed.csv",
    bytes: strToU8(mixedCsv),
  });
  const mixedScope = resolveParsedFileScope(mixedParsed, mixedIndex, {
    periodId: "term-1",
  });
  assert(
    Boolean(mixedScope.ref) &&
      !mixedScope.issues.some((issue) => issue.code === "MIXED_SCOPE_IN_FILE"),
    "a template with both streams resolves to one subject group"
  );

  // Grade value cleaning (SPA and API must agree).
  const cleanerInputs: unknown[] = [
    "'1,234.5'",
    " 85 ",
    "7,5",
    "1.234,56",
    "1,234",
    "1.234",
    "12,345.67",
    "''",
    "   ",
    "10/20",
    "8 (80%)",
    "85%",
    "abc",
    0,
    87.5,
    null,
    undefined,
  ];
  for (const input of cleanerInputs) {
    assert(
      JSON.stringify(cleanSpaGrade(input)) === JSON.stringify(cleanApiGrade(input)),
      `grade cleaners agree for ${JSON.stringify(input)}`
    );
  }
  assert(cleanSpaGrade("'1,234.5'").value === 1234.5, "quotes + grouping + decimal are cleaned");
  assert(cleanSpaGrade("7,5").value === 7.5, "a decimal comma is read as a decimal");
  assert(cleanSpaGrade("1,234").value === 1234, "a thousands comma is removed");
  assert(cleanSpaGrade("0,500").value === 0.5, "a leading-zero comma is a decimal");
  assert(cleanSpaGrade("10/20").error !== null, "a fraction is rejected instead of mangled");
  assert(cleanSpaGrade("''").blank, "quotes alone are blank");

  // Stored-value migration planner.
  const nanFix = planGradeValueFix({ score: Number.NaN, maxScore: 20, scorePercent: 50 });
  assert(nanFix.changed && nanFix.score === null && nanFix.scorePercent === null, "NaN is cleared");
  const negative = planGradeValueFix({ score: -5, maxScore: 20, scorePercent: null });
  assert(negative.score === 0, "a negative score is clamped to zero");
  const overMax = planGradeValueFix({ score: 25, maxScore: 20, scorePercent: 80 });
  assert(
    overMax.score === 20 && overMax.scorePercent === 100,
    "an over-max score is clamped and the percent recomputed"
  );
  const missingPercent = planGradeValueFix({ score: 18, maxScore: 20, scorePercent: null });
  assert(missingPercent.scorePercent === 90, "a missing percent is recomputed");
  const clean = planGradeValueFix({ score: 18, maxScore: 20, scorePercent: 90 });
  assert(!clean.changed, "a valid value is untouched");
  const badPercent = planGradeValueFix({ score: null, maxScore: null, scorePercent: 150 });
  assert(badPercent.scorePercent === null, "an impossible percent without a score is cleared");
}

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All grades-import tests passed");
