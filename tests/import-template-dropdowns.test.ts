import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import {
  buildRosterTemplate,
  buildValidatedWorkbook,
  makeList,
  STAFF_XLSX_HEADERS,
  STUDENT_XLSX_HEADERS,
  TEACHER_XLSX_HEADERS,
} from "../src/features/import-templates";
import {
  staffRolesAllowedForActor,
  validateStudentRows,
} from "../services/identity/src/domain/bulkImport";
import { buildGradeImportValidationSpec } from "../src/features/grade-import/gradeImportTemplate";
import { buildSimpleSchoolGradeImportWorkbook } from "../src/features/grade-import/simpleSchoolGradeImport";
import type { GradeImportTemplatePayload } from "../src/features/grade-import/types";
import { lessonPlanTemplateValidationSpec } from "../src/features/lesson-plans/parseLessonPlanSheet";
import { questionTemplateValidationSpec } from "../src/features/online-exam/parseQuestionSheet";

let failed = 0;
function check(condition: boolean, message: string) {
  if (condition) {
    console.log(`PASSED: ${message}`);
  } else {
    console.error(`FAILED: ${message}`);
    failed += 1;
  }
}

function readWorkbook(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  return {
    files,
    workbook: strFromU8(files["xl/workbook.xml"]),
    sheet: strFromU8(files["xl/worksheets/sheet1.xml"]),
  };
}

function readSheetXml(files: Record<string, Uint8Array>, sheetName: string): string {
  const workbookXml = strFromU8(files["xl/workbook.xml"]);
  const relationshipsXml = strFromU8(files["xl/_rels/workbook.xml.rels"]);
  const targets = new Map<string, string>();
  for (const tag of relationshipsXml.match(/<Relationship\b[^>]*\/>/g) || []) {
    const id = tag.match(/Id="([^"]*)"/)?.[1];
    const target = tag.match(/Target="([^"]*)"/)?.[1];
    if (!id || !target) continue;
    const normalized = target.replace(/\\/g, "/").replace(/^\//, "");
    targets.set(id, normalized.startsWith("xl/") ? normalized : `xl/${normalized}`);
  }
  const sheetTag = workbookXml.match(new RegExp(`<sheet\\b[^>]*name="${sheetName}"[^>]*\\/>`))?.[0];
  const sheetId = sheetTag?.match(/r:id="([^"]*)"/)?.[1];
  const sheetPath = sheetId ? targets.get(sheetId) : undefined;
  if (!sheetPath || !files[sheetPath]) throw new Error(`Missing worksheet XML for ${sheetName}`);
  return strFromU8(files[sheetPath]);
}

async function main() {
  check(
    makeList("test", "DV_Test", [" A ", "A", "  "]).values.join(",") === "A",
    "option lists trim and deduplicate values"
  );

  const studentBytes = await buildRosterTemplate("student", {
    classGroup: ["Grade 7-A", "Grade 8-B"],
    staffRole: [],
  });
  const student = readWorkbook(studentBytes);
  check(
    STUDENT_XLSX_HEADERS.join(",") ===
      "name,email,studentIdNumber,classGroup,feeCohort,parentName,parentEmail,parentPhone,parent2Name,parent2Email,parent2Phone,stream",
    "student template uses classGroup and includes both guardian columns"
  );
  check(
    !STUDENT_XLSX_HEADERS.some((header) => /gradelevel|classroomcode/i.test(header)),
    "student template no longer exposes separate gradeLevel or classroomCode columns"
  );
  check(
    !STUDENT_XLSX_HEADERS.some((header) =>
      /password|accesscode/i.test(header)
    ),
    "student template does not request generated credentials"
  );
  check(student.workbook.includes("Dropdown_Options"), "student workbook has an options sheet");
  check(
    ["DV_StudentClassGroup", "DV_FeeCohort"].every((name) =>
      student.workbook.includes(`name="${name}"`)
    ) && !student.workbook.includes("DV_StudentGradeLevel"),
    "student workbook declares class-group and fee-cohort dynamic names"
  );
  const studentOptionsXml = readSheetXml(student.files, "Dropdown_Options");
  check(
    studentOptionsXml.includes("<v>Class Group</v>") &&
      studentOptionsXml.includes("<v>Grade 7-A</v>") &&
      studentOptionsXml.includes("<v>Grade 8-B</v>"),
    "student class-group dropdown includes every tenant class group"
  );
  check(
    studentOptionsXml.includes("<v>Fee Cohort</v>") &&
      studentOptionsXml.includes("<v>NEW</v>") &&
      studentOptionsXml.includes("<v>RETURNING</v>") &&
      student.sheet.includes('sqref="E2:E1501"') &&
      student.sheet.includes("<formula1>DV_FeeCohort</formula1>"),
    "student fee-cohort dropdown offers NEW and RETURNING"
  );
  check(
    student.sheet.includes('type="list"') &&
      student.sheet.includes('showDropDown="0"') &&
      !student.sheet.includes('showDropDown="1"') &&
      student.sheet.includes('allowBlank="1"') &&
      student.sheet.includes('showErrorMessage="1"'),
    "student dropdowns are native list validations with visible arrows"
  );
  check(
    !["F", "G", "H", "I", "J", "K"].some((column) =>
      student.sheet.includes(`sqref="${column}2`)
    ),
    "no validation is applied to guardian or free-text columns"
  );

  const XLSX = await import("xlsx");
  const reopened = XLSX.read(studentBytes, { type: "array" });
  const reopenedRows = XLSX.utils.sheet_to_json(reopened.Sheets.Students, {
    header: 1,
    defval: "",
  }) as unknown[][];
  check(
    (reopenedRows[0] || []).join(",") === STUDENT_XLSX_HEADERS.join(","),
    "SheetJS reopens the finalized workbook with unchanged headers"
  );
  const templateRows = XLSX.utils.sheet_to_json(reopened.Sheets.Students, {
    defval: "",
  }) as Record<string, unknown>[];
  check(
    String(templateRows[0]?.classGroup ?? "").trim() === "",
    "student template leaves the default class group blank"
  );
  const validatedExample = validateStudentRows({
    rows: [{ ...templateRows[0], classGroup: "Grade 7-A" }],
    gradeLevels: [{ id: "grade-7", name: "Grade 7" }],
    classGroups: [
      { id: "class-7a", name: "Grade 7-A", classCode: "7A", gradeLevelId: "grade-7" },
    ],
    existingEmails: new Set(),
    existingStudentIds: new Set(),
  });
  check(
    validatedExample.ok &&
      validatedExample.prepared[0]?.parentEmail === "margaret.lovelace@example.com" &&
      validatedExample.prepared[0]?.gradeLevelId === "grade-7" &&
      validatedExample.prepared[0]?.classroomId === "class-7a",
    "student XLSX example derives grade and class group with its guardian column"
  );
  check(
    student.sheet.includes('errorStyle="warning"') &&
      student.sheet.includes('sqref="D2:D2"') &&
      student.sheet.includes('sqref="D3:D1501"'),
    "student example rows warn while later rows stop on invalid values"
  );

  const staff = readWorkbook(
    await buildRosterTemplate("staff", {
      staffRole: ["TEACHER", "SCHOOL_ADMIN"],
      gradeLevel: [],
      classroomCode: [],
    })
  );
  check(
    STAFF_XLSX_HEADERS.includes("role") &&
      STAFF_XLSX_HEADERS.includes("gender") &&
      !STAFF_XLSX_HEADERS.some((header) => /password/i.test(header)),
    "staff template exposes role and gender but no password column"
  );
  check(
    staff.workbook.includes("DV_StaffRole") && staff.workbook.includes("DV_Gender"),
    "staff workbook declares role and gender names"
  );
  check(
    staff.sheet.includes('sqref="D3:D1501"') &&
      staff.sheet.includes('sqref="I2:I1501"'),
    "staff validations cover role and gender columns"
  );
  check(
    !["STUDENT", "PARENT", "SUPER_ADMIN"].some((role) =>
      staffRolesAllowedForActor("SCHOOL_ADMIN").includes(role)
    ),
    "staff role options exclude student, parent, and super-admin roles"
  );
  const staffOptionsXml = readSheetXml(staff.files, "Dropdown_Options");
  check(
    !staffOptionsXml.includes('<c r="A4"') && staffOptionsXml.includes("<v>OTHER</v>"),
    "options sheet omits padding cells that would create blank dropdown entries"
  );
  check(
    staffOptionsXml.includes("<v>Staff Role</v>") && staffOptionsXml.includes("<v>Gender</v>"),
    "options sheet uses human-readable column labels"
  );

  const teacher = readWorkbook(await buildRosterTemplate("teacher", {}));
  check(
    TEACHER_XLSX_HEADERS.includes("gender") &&
      !TEACHER_XLSX_HEADERS.some((header) => /role|password/i.test(header)),
    "teacher template exposes gender only"
  );
  check(
    teacher.sheet.includes('sqref="H2:H1501"') &&
      teacher.sheet.includes("DV_Gender") &&
      !teacher.sheet.includes("DV_StaffRole"),
    "teacher workbook validates only the gender column"
  );

  const gradeSpec = buildGradeImportValidationSpec();
  check(
    gradeSpec.rules.length === 1 &&
      gradeSpec.rules[0].sheetName === "Grades" &&
      gradeSpec.rules[0].column === "N" &&
      gradeSpec.rules[0].startRow === 2 &&
      gradeSpec.rules[0].endRow === 2001,
    "grade template validates Incomplete in column N through row 2001"
  );
  check(
    gradeSpec.rules[0].errorStyle === "stop",
    "grade validation uses a stop rule"
  );

  const lessonSpec = lessonPlanTemplateValidationSpec({
    subjects: [{ id: "s1", name: "Mathematics" }],
    gradeLevels: [{ id: "g1", name: "Grade 5" }],
    classrooms: [{ id: "c1", name: "5A" }],
    schedulePeriods: [{ id: "p1", label: "Period 1", shortCode: "P1" }],
  });
  check(
    lessonSpec.lists.map((list) => list.name).join(",") ===
      "DV_LessonSubject,DV_LessonGrade,DV_LessonClassroom,DV_LessonPeriod",
    "lesson template declares subject, grade, classroom, and period names"
  );
  check(
    ["C", "D", "E", "G"].every((column) =>
      lessonSpec.rules.some((entry) => entry.column === column && entry.errorStyle === "warning")
    ) &&
      ["C", "D", "E", "G"].every((column) =>
        lessonSpec.rules.some((entry) => entry.column === column && entry.errorStyle === "stop")
      ),
    "lesson template warns on examples and stops on later invalid rows"
  );
  check(
    lessonSpec.lists[3].values[0] === "Period 1",
    "lesson period dropdown uses the schedule label"
  );

  const questionSpec = questionTemplateValidationSpec();
  check(
    questionSpec.rules.length === 2 &&
      questionSpec.rules[0].column === "A" &&
      questionSpec.rules[1].column === "I" &&
      questionSpec.rules.every((entry) => entry.errorStyle === "stop"),
    "question template validates only Type and Case Sensitive"
  );

  const shifted = readWorkbook(
    await buildValidatedWorkbook(
      [{ name: "Sheet1", rows: [["Header"], ["value"]] }],
      {
        lists: [
          { key: "empty", name: "DV_Empty", label: "Empty", values: [] },
          { key: "filled", name: "DV_Filled", label: "Filled", values: ["one", "two"] },
        ],
        rules: [
          {
            sheetName: "Sheet1",
            column: "A",
            listName: "DV_Filled",
            startRow: 2,
            endRow: 10,
          },
        ],
      }
    )
  );
  check(
    shifted.workbook.includes('name="DV_Filled">Dropdown_Options!$B$2:INDEX(Dropdown_Options!$B:$B'),
    "defined names keep their original column when an earlier list is empty"
  );

  const frozen = readWorkbook(
    await buildValidatedWorkbook(
      [{ name: "Grades", rows: [["Class Group", "Subject", "Student", "Assessment"]] }],
      {
        lists: [],
        rules: [],
        freeze: { sheetName: "Grades", topLeftCell: "E2", xSplit: 4, ySplit: 1 },
      }
    )
  );
  check(
    frozen.sheet.includes(
      '<pane xSplit="4" ySplit="1" topLeftCell="E2" activePane="bottomRight" state="frozen"/>'
    ),
    "freeze pane pins the recognition columns and header row together"
  );

  const compactGradePayload: GradeImportTemplatePayload = {
    class: { id: "class-1", name: "Grade 10A", schoolYearId: null },
    subject: { id: "subject-1", name: "Math" },
    gradingClassroom: {
      id: "room-1",
      name: "Math 10A",
      subjectId: "subject-1",
      parentClassroomId: "class-1",
    },
    availableSubjects: [],
    scope: {
      academicYearId: "year-1",
      periodId: null,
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
    cells: {},
    legend: [],
    limits: { maxRows: 2000, maxFileBytes: 5 * 1024 * 1024, estimatedRows: 2 },
  };
  const compactGradeBytes = await buildSimpleSchoolGradeImportWorkbook(
    compactGradePayload,
    "assessment-1"
  );
  const compactGradeBook = XLSX.read(compactGradeBytes, { type: "array" });
  const compactGradeMatrix = XLSX.utils.sheet_to_json(compactGradeBook.Sheets.Grades, {
    header: 1,
    defval: "",
  }) as unknown[][];
  check(
    (compactGradeMatrix[0] || []).join("|") ===
      "Class Group|Subject|Student|Student ID|Assessment|Midterm score",
    "compact grade template uses only recognition and Gradebook structure headers"
  );
  const compactGradeRow = compactGradeMatrix[1] || [];
  check(
    String(compactGradeRow[0]) === "Grade 10A" &&
      String(compactGradeRow[1]) === "Math" &&
      String(compactGradeRow[2]) === "Ada" &&
      String(compactGradeRow[3]) === "001" &&
      String(compactGradeRow[4]) === "Midterm",
    "compact grade template pre-fills student name and ID number"
  );
  const compactGradeFiles = unzipSync(compactGradeBytes);
  const compactGradeSheetXml = strFromU8(compactGradeFiles["xl/worksheets/sheet1.xml"]);
  check(
    compactGradeSheetXml.includes(
      '<pane xSplit="5" ySplit="1" topLeftCell="F2" activePane="bottomRight" state="frozen"/>'
    ),
    "compact grade template freezes Student, Student ID, and header row"
  );

  await assert.rejects(
    () =>
      buildValidatedWorkbook(
        [{ name: "Sheet1", rows: [["Header"], ["value"]] }],
        {
          lists: [],
          rules: [
            {
              sheetName: "Sheet1",
              column: "A",
              listName: "DV_Missing",
              startRow: 2,
              endRow: 10,
            },
          ],
        }
      ),
    /DV_Missing is missing/
  );
  await assert.rejects(
    () =>
      buildValidatedWorkbook(
        [{ name: "Sheet1", rows: [["Header"], ["value"]] }],
        {
          lists: [
            { key: "one", name: "DV_Duplicate", label: "One", values: ["a"] },
            { key: "two", name: "DV_Duplicate", label: "Two", values: ["b"] },
          ],
          rules: [],
        }
      ),
    /Duplicate data validation list name/
  );
  await assert.rejects(
    () =>
      buildValidatedWorkbook(
        [{ name: "Sheet1", rows: [["Header"], ["value"]] }],
        {
          lists: [{ key: "one", name: "DV_One", label: "One", values: ["a"] }],
          rules: [
            {
              sheetName: "Sheet1",
              column: "A",
              listName: "DV_One",
              startRow: 2,
              endRow: 1048577,
            },
          ],
        }
      ),
    /Invalid data validation range/
  );
  check(true, "invalid validation specs are rejected before writing the workbook");

  const service = readFileSync("services/identity/src/services/bulkImportService.ts", "utf8");
  const controller = readFileSync("services/identity/src/controllers/userController.ts", "utf8");
  const routes = readFileSync("services/identity/src/routes/userRoutes.ts", "utf8");
  const api = readFileSync("src/features/bulk-import/api.ts", "utf8");
  check(
    service.includes("studentTemplateOptions") &&
      service.includes("staffTemplateOptions") &&
      service.includes("teacherTemplateOptions") &&
      service.includes("studentTemplateOptionsFromKeys") &&
      service.includes('classGroup: valuesFor("classGroup")'),
    "identity service exposes roster template option builders with class groups"
  );
  check(
    controller.includes("studentImportTemplateOptions") &&
      controller.includes("staffImportTemplateOptions") &&
      controller.includes("teacherImportTemplateOptions"),
    "identity controller exposes roster template option handlers"
  );
  check(
    [
      "/students/import/template/options",
      "/staff/import/template/options",
      "/teachers/import/template/options",
    ].every((path) => routes.includes(path)) &&
      routes.includes('requireCapability("action.bulk_import.roster"'),
    "roster option routes are registered behind the shared capability"
  );
  const studentOptionsRoute =
    routes.match(
      /students\/import\/template\/options[\s\S]*?userController\.studentImportTemplateOptions/
    )?.[0] || "";
  check(
    studentOptionsRoute.includes("requireCapability(") &&
      !studentOptionsRoute.includes("requireRoles("),
    "student options route uses the same capability gate as other student import routes"
  );
  check(
    api.includes("downloadStudentTemplateXlsx") &&
      api.includes("downloadStaffTemplateXlsx") &&
      api.includes("downloadTeacherTemplateXlsx") &&
      api.includes("buildRosterTemplate") &&
      api.includes("student-import-template.xlsx") &&
      api.includes("staff-import-template.xlsx") &&
      api.includes("teacher-import-template.xlsx"),
    "SPA downloads validated XLSX roster templates"
  );
  check(
    api.includes("/students/import/template.zip") &&
      api.includes("/staff/import/template.csv") &&
      api.includes("/teachers/import/template.csv"),
    "legacy CSV and ZIP template downloads remain available"
  );
}

main()
  .then(() => {
    if (failed) {
      console.error(`\n${failed} assertion(s) failed`);
      process.exitCode = 1;
    } else {
      console.log("\nAll import template dropdown tests passed.");
    }
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
