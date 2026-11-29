import type { GradeImportRow } from "./types";

const HEADER_TO_FIELD: Record<string, keyof GradeImportRow> = {
  class: "className",
  classroom: "className",
  "class name": "className",
  "student id": "studentId",
  studentid: "studentId",
  "student name": "studentName",
  studentname: "studentName",
  "student number": "studentNumber",
  studentnumber: "studentNumber",
  "subject id": "subjectId",
  subjectid: "subjectId",
  subject: "subjectName",
  "grading class id": "gradingClassroomId",
  gradingclassid: "gradingClassroomId",
  "assessment id": "assessmentId",
  assessmentid: "assessmentId",
  assessment: "assessmentLabel",
  "column id": "structureColumnId",
  columnid: "structureColumnId",
  "column code": "columnCode",
  columncode: "columnCode",
  column: "columnLabel",
  score: "grade",
  grade: "grade",
  incomplete: "isIncomplete",
  note: "incompleteNote",
  "incomplete note": "incompleteNote",
  notes: "notes",
};

const REQUIRED_FIELDS: Array<keyof GradeImportRow> = [
  "studentId",
  "subjectId",
  "gradingClassroomId",
  "assessmentId",
  "structureColumnId",
];

export type ParsedGradeTemplate = {
  rows: GradeImportRow[];
  parseErrors: string[];
  sourceFileName: string;
};

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function truthyFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  return ["true", "yes", "y", "1", "x", "✓"].includes(text(value).toLowerCase());
}

export function parseCsvRecords(content: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = content.replace(/^\uFEFF/, "");

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (char === ",") {
      row.push(field.trim());
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) records.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== "")) records.push(row);
  return records;
}

function parseCsv(textContent: string): Array<Record<string, unknown>> {
  const records = parseCsvRecords(textContent);
  if (records.length < 2) return [];
  const headers = records[0];
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < records.length; i++) {
    const cells = records[i];
    const row: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      if (header) row[header] = cells[index] ?? "";
    });
    row.__sourceRow = i + 1;
    rows.push(row);
  }
  return rows;
}

async function parseWorkbook(file: File): Promise<Array<Record<string, unknown>>> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const sheetName = workbook.SheetNames.find((name) => name.toLowerCase() === "grades") || workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: true,
  }) as unknown[][];
  if (matrix.length < 2) return [];
  const headers = (matrix[0] || []).map((value) => text(value));
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < matrix.length; i++) {
    const line = matrix[i] || [];
    const row: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      if (header) row[header] = line[index] ?? "";
    });
    row.__sourceRow = i + 1;
    rows.push(row);
  }
  return rows;
}

function toGradeImportRow(raw: Record<string, unknown>): GradeImportRow | null {
  const mapped: Record<string, unknown> = {};
  for (const [header, value] of Object.entries(raw)) {
    const field = HEADER_TO_FIELD[header.trim().toLowerCase()];
    if (field && mapped[field] === undefined) mapped[field] = value;
  }

  const missing = REQUIRED_FIELDS.filter((field) => !text(mapped[field])).map(
    (field) => String(field)
  );
  if (missing.length) return null;

  const gradeRaw = mapped.grade;
  const grade = gradeRaw === null || gradeRaw === undefined || text(gradeRaw) === "" ? null : gradeRaw;
  const sourceRow = Number(raw.__sourceRow);

  return {
    studentId: text(mapped.studentId),
    className: text(mapped.className) || null,
    studentName: text(mapped.studentName) || null,
    studentNumber: text(mapped.studentNumber) || null,
    subjectId: text(mapped.subjectId),
    subjectName: text(mapped.subjectName) || null,
    gradingClassroomId: text(mapped.gradingClassroomId),
    assessmentId: text(mapped.assessmentId),
    assessmentLabel: text(mapped.assessmentLabel) || null,
    structureColumnId: text(mapped.structureColumnId),
    columnCode: text(mapped.columnCode) || null,
    columnLabel: text(mapped.columnLabel) || null,
    grade: grade as GradeImportRow["grade"],
    isIncomplete: truthyFlag(mapped.isIncomplete),
    incompleteNote: text(mapped.incompleteNote) || null,
    ...(mapped.notes !== undefined ? { notes: text(mapped.notes) } : {}),
    __sourceRow: Number.isFinite(sourceRow) ? sourceRow : null,
  };
}

export async function parseGradeTemplateFile(file: File): Promise<ParsedGradeTemplate> {
  const name = file.name || "grades-import.xlsx";
  const lower = name.toLowerCase();
  const rawRows =
    lower.endsWith(".csv") || file.type === "text/csv"
      ? parseCsv(await file.text())
      : lower.endsWith(".xlsx") || lower.endsWith(".xls")
        ? await parseWorkbook(file)
        : null;

  if (!rawRows) throw new Error("Use a .csv, .xlsx or .xls file");

  const parseErrors: string[] = [];
  const rows: GradeImportRow[] = [];
  rawRows.forEach((raw, index) => {
    const row = toGradeImportRow(raw);
    if (row) {
      rows.push(row);
      return;
    }
    const sourceRow = Number(raw.__sourceRow) || index + 2;
    parseErrors.push(`Row ${sourceRow}: missing required ID columns`);
  });

  if (!rows.length) parseErrors.unshift("No importable grade rows were found");
  return { rows, parseErrors, sourceFileName: name };
}
