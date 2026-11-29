import { letterFromScore, type GradeLegendLike } from "../../lib/gradeLegend";
import {
  downloadBinary,
  finalizeWorkbook,
  TRUE_FALSE_LIST,
  type WorkbookValidationSpec,
} from "../import-templates";
import type { GradeImportRow, GradeImportTemplatePayload } from "./types";

export const GRADE_IMPORT_HEADERS = [
  "Student ID",
  "Student Name",
  "Student Number",
  "Subject ID",
  "Subject",
  "Grading Class ID",
  "Assessment ID",
  "Assessment",
  "Column ID",
  "Column Code",
  "Column",
  "Max Score",
  "Score",
  "Incomplete",
  "Note",
  "Notes",
  "Letter (CLASS legend)",
  "Weight %",
  "Legend category",
] as const;

export const SCHOOL_GRADE_IMPORT_HEADERS = [
  "Class",
  ...GRADE_IMPORT_HEADERS,
] as const;

type GradeImportWorkbookOptions = {
  schoolWide?: boolean;
  endRow?: number;
};

function classLegend(payload: GradeImportTemplatePayload): GradeLegendLike[] {
  const scales = payload.legend
    .filter((band) => String(band.category || "CLASS").toUpperCase() === "CLASS")
    .map((band) => ({
      minScore: Number(band.minScore),
      maxScore: Number(band.maxScore),
      gradeLetter: band.gradeLetter,
      ...(band.gpaPoints !== undefined && band.gpaPoints !== null
        ? { gpaPoints: Number(band.gpaPoints) }
        : {}),
      ...(band.remark ? { remark: band.remark } : {}),
    }));
  return [{ category: "CLASS", scales }];
}

export function buildGradeImportRows(payload: GradeImportTemplatePayload): GradeImportRow[] {
  const gradingClassroomId = payload.gradingClassroom?.id || "";
  const subjectId = payload.subject.id;
  const legend = classLegend(payload);
  const rows: GradeImportRow[] = [];

  for (const student of payload.students) {
    for (const assessment of payload.scope.assessments) {
      for (const column of payload.columns.filter(
        (candidate) => candidate.assessmentId === assessment.id
      )) {
        const cell = payload.cells[`${student.studentId}:${subjectId}:${column.key}`];
        const grade = cell?.grade ?? null;
        rows.push({
          studentId: student.studentId,
          className: payload.class.name,
          studentName: student.name,
          studentNumber: student.studentNumber,
          subjectId,
          subjectName: payload.subject.name,
          gradingClassroomId,
          assessmentId: assessment.id,
          assessmentLabel: assessment.label,
          structureColumnId: column.structureColumnId,
          columnCode: column.code,
          columnLabel: column.label,
          grade,
          isIncomplete: cell?.isIncomplete ?? false,
          incompleteNote: cell?.incompleteNote ?? null,
          notes: cell?.notes ?? null,
        });
      }
    }
  }

  const maxScores = new Map(payload.columns.map((column) => [column.key, column.maxScore]));
  return rows.map((row) => {
    const grade = row.grade === null || row.grade === "" ? NaN : Number(row.grade);
    const maxScore = maxScores.get(`${row.assessmentId}::${row.structureColumnId}`) || 100;
    const percent = Number.isFinite(grade) && maxScore > 0 ? (grade / maxScore) * 100 : null;
    return {
      ...row,
      letter: percent === null ? "" : letterFromScore(percent, legend, "CLASS"),
    };
  });
}

function displayRows(
  rows: GradeImportRow[],
  payload: GradeImportTemplatePayload,
  schoolWide: boolean
) {
  const columnByKey = new Map(payload.columns.map((column) => [column.key, column]));
  return rows.map((row) => {
    const column = columnByKey.get(`${row.assessmentId}::${row.structureColumnId}`);
    return [
      ...(schoolWide ? [row.className || payload.class.name || ""] : []),
      row.studentId,
      row.studentName || "",
      row.studentNumber || "",
      row.subjectId,
      row.subjectName || "",
      row.gradingClassroomId,
      row.assessmentId,
      row.assessmentLabel || "",
      row.structureColumnId,
      row.columnCode || "",
      row.columnLabel || "",
      column?.maxScore ?? "",
      row.grade ?? "",
      row.isIncomplete ? "TRUE" : "",
      row.incompleteNote || "",
      row.notes || "",
      row.letter || "",
      column?.weightPct ?? "",
      column?.legendCategory || "",
    ];
  });
}

export async function buildGradeImportWorkbook(
  rows: GradeImportRow[],
  payload: GradeImportTemplatePayload,
  options: GradeImportWorkbookOptions = {}
): Promise<any> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  const schoolWide = options.schoolWide === true;

  const grades = XLSX.utils.aoa_to_sheet([
    [...(schoolWide ? SCHOOL_GRADE_IMPORT_HEADERS : GRADE_IMPORT_HEADERS)],
    ...displayRows(rows, payload, schoolWide),
  ]);
  grades["!cols"] = [
    ...(schoolWide ? [{ wch: 24 }] : []),
    { wch: 36 },
    { wch: 24 },
    { wch: 18 },
    { wch: 36 },
    { wch: 20 },
    { wch: 36 },
    { wch: 36 },
    { wch: 22 },
    { wch: 20 },
    { wch: 16 },
    { wch: 22 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
    { wch: 22 },
    { wch: 12 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(workbook, grades, "Grades");

  const structure = XLSX.utils.aoa_to_sheet([
    [
      "Assessment ID",
      "Assessment",
      "Column ID",
      "Column Code",
      "Column",
      "Component Type",
      "Legend category",
      "Weight %",
      "Max Score",
      "Structure source",
    ],
    ...payload.columns.map((column) => [
      column.assessmentId,
      column.assessmentLabel,
      column.structureColumnId,
      column.code,
      column.label,
      column.componentType || "",
      column.legendCategory,
      column.weightPct,
      column.maxScore,
      column.structureSource,
    ]),
  ]);
  XLSX.utils.book_append_sheet(workbook, structure, "Structure");

  const legend = XLSX.utils.aoa_to_sheet([
    ["Category", "Min Score", "Max Score", "Letter", "GPA points", "Remark"],
    ...payload.legend.map((band) => [
      band.category,
      band.minScore,
      band.maxScore,
      band.gradeLetter,
      band.gpaPoints ?? "",
      band.remark || "",
    ]),
  ]);
  XLSX.utils.book_append_sheet(workbook, legend, "Grade Legend");

  const instructions = XLSX.utils.aoa_to_sheet([
    ["How to import grades"],
    ["1. Keep the Grades sheet. Do not change the ID columns."],
    [
      schoolWide
        ? "2. Each row is scoped by Class, Subject, Grading Class ID, Assessment ID and Column ID."
        : "2. Fill Score with points earned (0 to the Max Score for that row).",
    ],
    ["3. Leave Score blank to skip an empty cell; clear an existing score by leaving it blank."],
    ["4. Set Incomplete to TRUE only when the score is not yet available."],
    ["5. 'Note' is the incomplete-work note; 'Notes' is general grade notes and is carried over on re-import."],
    ["6. Letter, Weight % and Legend category are derived and ignored on upload."],
    [
      schoolWide
        ? "7. Upload this file from School-wide Grade Import. Imported grades are saved as DRAFT."
        : "7. Upload this file from the same class and subject. Imported grades are saved as DRAFT.",
    ],
    ["8. Re-uploading an unchanged file makes no new changes."],
  ]);
  instructions["!cols"] = [{ wch: 100 }];
  XLSX.utils.book_append_sheet(workbook, instructions, "Instructions");

  return workbook;
}

export function buildGradeImportValidationSpec(
  options: GradeImportWorkbookOptions = {}
): WorkbookValidationSpec {
  return {
    lists: [TRUE_FALSE_LIST],
    rules: [
      {
        sheetName: "Grades",
        column: options.schoolWide ? "O" : "N",
        listName: TRUE_FALSE_LIST.name,
        startRow: 2,
        endRow: options.endRow ?? 2001,
        errorStyle: "stop",
      },
    ],
  };
}

export async function downloadGradeImportWorkbook(
  payload: GradeImportTemplatePayload,
  fileName: string
): Promise<void> {
  const rows = buildGradeImportRows(payload);
  const workbook = await buildGradeImportWorkbook(rows, payload);
  const bytes = await finalizeWorkbook(workbook, buildGradeImportValidationSpec());
  downloadBinary(fileName, bytes);
}

export async function downloadSchoolGradeImportWorkbook(
  payload: GradeImportTemplatePayload,
  rows: GradeImportRow[],
  fileName: string
): Promise<void> {
  const workbook = await buildGradeImportWorkbook(rows, payload, { schoolWide: true });
  const bytes = await finalizeWorkbook(
    workbook,
    buildGradeImportValidationSpec({
      schoolWide: true,
      endRow: Math.max(2001, rows.length + 1),
    })
  );
  downloadBinary(fileName, bytes);
}
