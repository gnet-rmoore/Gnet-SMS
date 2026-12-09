import { buildValidatedWorkbook } from "./buildWorkbook";
import {
  FEE_COHORT_LIST,
  GENDER_LIST,
  STREAM_LIST,
  makeList,
} from "./optionLists";
import type { DropdownList, DropdownRule, TemplateOptionSet } from "./types";

export const STUDENT_XLSX_HEADERS = [
  "name",
  "email",
  "studentIdNumber",
  "classGroup",
  "feeCohort",
  "parentName",
  "parentEmail",
  "parentPhone",
  "parent2Name",
  "parent2Email",
  "parent2Phone",
  "stream",
] as const;

export const STAFF_XLSX_HEADERS = [
  "name",
  "email",
  "employeeId",
  "role",
  "department",
  "designation",
  "phone",
  "dob",
  "gender",
  "address",
  "joiningDate",
  "documents",
  "customFields",
] as const;

export const TEACHER_XLSX_HEADERS = [
  "name",
  "email",
  "employeeId",
  "department",
  "designation",
  "phone",
  "dob",
  "gender",
  "address",
  "joiningDate",
] as const;

export type RosterTemplateKind = "student" | "staff" | "teacher";

const INSTRUCTIONS = [
  ["Bulk import template"],
  ["Fill the first sheet only."],
  ["Use the drop-down arrows in highlighted columns."],
  ["Class Group sets both the student's grade level and homeroom."],
  ["Leave Class Group blank until you select one from the dropdown."],
  ["Do not add or rename columns."],
  ["Do not enter passwords or access codes; they are generated after import."],
  ["Example values in row 2 may need to be replaced with values from your school."],
  ["Dropdown_Options lists available choices for this template."],
];

function rule(
  sheetName: string,
  column: string,
  listName: string,
  startRow: number,
  endRow: number,
  errorStyle?: "stop" | "warning"
): DropdownRule {
  return { sheetName, column, listName, startRow, endRow, errorStyle };
}

function dynamicRules(
  sheetName: string,
  column: string,
  list: DropdownList,
  endRow: number
): DropdownRule[] {
  if (!list.values.length) return [];
  return [
    rule(sheetName, column, list.name, 2, 2, "warning"),
    rule(sheetName, column, list.name, 3, endRow),
  ];
}

function studentSpec(options: TemplateOptionSet) {
  const classGroups = makeList(
    "classGroup",
    "DV_StudentClassGroup",
    options.classGroup || [],
    "Class Group"
  );
  const lists = [classGroups, FEE_COHORT_LIST, STREAM_LIST];
  const rules = [
    ...dynamicRules("Students", "D", classGroups, 1501),
    rule("Students", "E", FEE_COHORT_LIST.name, 2, 1501),
    rule("Students", "L", STREAM_LIST.name, 2, 1501),
  ];
  return { lists, rules };
}

function staffSpec(options: TemplateOptionSet) {
  const roles = makeList(
    "staffRole",
    "DV_StaffRole",
    options.staffRole || [],
    "Staff Role"
  );
  const lists = [roles, GENDER_LIST];
  const rules = [
    ...dynamicRules("Staff", "D", roles, 1501),
    rule("Staff", "I", GENDER_LIST.name, 2, 1501),
  ];
  return { lists, rules };
}

function teacherSpec() {
  return {
    lists: [GENDER_LIST],
    rules: [rule("Teachers", "H", GENDER_LIST.name, 2, 1501)],
  };
}

function studentRows(): unknown[][] {
  return [
    [...STUDENT_XLSX_HEADERS],
    [
      "Ada Lovelace",
      "ada.lovelace@example.com",
      "100456",
      "",
      "NEW",
      "Margaret Lovelace",
      "margaret.lovelace@example.com",
      "+2315550004",
      "",
      "",
      "",
      "SCIENCE",
    ],
  ];
}

function staffRows(): unknown[][] {
  return [
    [...STAFF_XLSX_HEADERS],
    [
      "Grace Hopper",
      "grace.hopper@example.com",
      "EMP-1001",
      "TEACHER",
      "SCIENCE",
      "HEAD OF IT",
      "+2315550003",
      "1985-01-15",
      "FEMALE",
      "",
      "2026-01-15",
      '["/docs/grace-cv.pdf"]',
      '{"emergencyContact":"+2315550004"}',
    ],
  ];
}

function teacherRows(): unknown[][] {
  return [
    [...TEACHER_XLSX_HEADERS],
    [
      "Jane Doe",
      "jane.doe@example.com",
      "EMP-2001",
      "SCIENCE",
      "TEACHER",
      "+2315550001",
      "1990-04-12",
      "FEMALE",
      "",
      "2026-01-15",
    ],
  ];
}

export function buildRosterTemplate(
  kind: RosterTemplateKind,
  options: TemplateOptionSet
): Promise<Uint8Array> {
  if (kind === "student") {
    const spec = studentSpec(options);
    return buildValidatedWorkbook(
      [
        { name: "Students", rows: studentRows() },
        { name: "Instructions", rows: INSTRUCTIONS },
      ],
      spec
    );
  }
  if (kind === "staff") {
    const spec = staffSpec(options);
    return buildValidatedWorkbook(
      [
        { name: "Staff", rows: staffRows() },
        { name: "Instructions", rows: INSTRUCTIONS },
      ],
      spec
    );
  }
  const spec = teacherSpec();
  return buildValidatedWorkbook(
    [
      { name: "Teachers", rows: teacherRows() },
      { name: "Instructions", rows: INSTRUCTIONS },
    ],
    spec
  );
}
