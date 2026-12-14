import { downloadBinary, finalizeWorkbook } from "../import-templates";
import { cleanGradeValue } from "../../lib/gradeValue";
import { parseCsvRecords } from "./parseGradeTemplate";
import type {
  GradeImportRow,
  GradeImportTemplateColumn,
  GradeImportTemplatePayload,
  GradeImportRequest,
} from "./types";

export const SIMPLE_SCHOOL_GRADE_HEADERS = [
  "Class Group",
  "Subject",
  "Student",
  "Student ID",
  "Assessment",
] as const;

type RecognitionField =
  | "classGroup"
  | "subject"
  | "student"
  | "studentIdNumber"
  | "assessment"
  | "stream";

export type SimpleGradeRow = {
  classGroup: string;
  subject: string;
  student: string;
  studentIdNumber: string;
  assessment: string;
  stream: string;
  scores: Record<string, string | number | null>;
  __sourceRow?: number | null;
};

/** Recognition headers; Stream is only included when the subject's scope is Arts/Science. */
export function simpleRecognitionHeaders(payload: GradeImportTemplatePayload): string[] {
  return usesStreamColumn(payload)
    ? [...SIMPLE_SCHOOL_GRADE_HEADERS, "Stream"]
    : [...SIMPLE_SCHOOL_GRADE_HEADERS];
}

/**
 * The Stream column only belongs in templates for subjects whose effective
 * scope is Arts or Science. School-wide stream enforcement alone is not
 * enough: an All-students subject grades the whole roster.
 */
export function usesStreamColumn(payload: GradeImportTemplatePayload): boolean {
  if (typeof payload.subjectStreamScoped === "boolean") {
    return payload.subjectStreamScoped && Boolean(payload.streamEnforcement);
  }
  const scope = String(payload.subjectStreamScope || "").toUpperCase();
  if (scope === "ARTS" || scope === "SCIENCE") {
    return Boolean(payload.streamEnforcement);
  }
  if (payload.subjectStreamScopeApplies === false || scope === "ALL") return false;
  // Older payloads without scope info: a resolved subject stream is the only
  // safe evidence. School-wide enforcement alone must not add the column.
  return Boolean(payload.stream);
}

export type ParsedSimpleGradeTemplate = {
  rows: SimpleGradeRow[];
  parseErrors: string[];
  sourceFileName: string;
  gradeHeaders: string[];
};

const HEADER_ALIASES: Record<string, RecognitionField> = {
  "class group": "classGroup",
  classgroup: "classGroup",
  class: "classGroup",
  classroom: "classGroup",
  subject: "subject",
  "subject name": "subject",
  student: "student",
  "student name": "student",
  studentname: "student",
  name: "student",
  "student id": "studentIdNumber",
  "student id number": "studentIdNumber",
  studentid: "studentIdNumber",
  studentidnumber: "studentIdNumber",
  "student number": "studentIdNumber",
  studentnumber: "studentIdNumber",
  assessment: "assessment",
  "assessment label": "assessment",
  assessmentlabel: "assessment",
  stream: "stream",
  "stream name": "stream",
  track: "stream",
};

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/** Mirror the academic service's numeric grammar for inline score validation. */
export function gradeInputErrors(value: unknown, maxScore: number): string[] {
  const cleaned = cleanGradeValue(value);
  if (cleaned.blank) return [];
  if (cleaned.error) return [cleaned.error];
  const parsed = cleaned.value as number;
  if (maxScore > 0 && (parsed < 0 || parsed > maxScore)) {
    return [`Score must be between 0 and ${maxScore}`];
  }
  if (maxScore <= 0 && parsed !== 0) return ["Score must be 0"];
  return [];
}

function normalized(value: unknown): string {
  return text(value).replace(/\s+/g, " ").toLowerCase();
}

function isBlank(value: unknown): boolean {
  return text(value) === "";
}

export function resolveClassGroupName(
  className: string,
  parentName?: string | null,
  subjectName?: string | null
): string {
  const parent = text(parentName);
  if (parent) return parent;
  const name = text(className);
  const subject = text(subjectName);
  const suffix = subject ? ` - ${subject}` : "";
  if (suffix && name.toLowerCase().endsWith(suffix.toLowerCase())) {
    return name.slice(0, name.length - suffix.length).trim();
  }
  return name;
}

function readableOptionText(label: unknown, identifier: unknown): string {
  const value = text(label);
  const id = text(identifier);
  return value && value !== id ? value : "";
}

export function gradeImportSubjectLabel(
  name: unknown,
  code: unknown,
  subjectId: unknown
): string {
  return readableOptionText(name, subjectId) || readableOptionText(code, subjectId);
}

export function gradeImportPeriodLabel(
  period: {
    id?: string | null;
    label?: string | null;
    shortCode?: string | null;
    orderIndex?: number | null;
  },
  index = 0
): string {
  const orderIndex =
    typeof period.orderIndex === "number" && Number.isFinite(period.orderIndex)
      ? period.orderIndex + 1
      : index + 1;
  return (
    readableOptionText(period.label, period.id) ||
    readableOptionText(period.shortCode, period.id) ||
    `Period ${Math.max(1, orderIndex)}`
  );
}

export function gradeImportAssessmentLabel(assessment: {
  id?: string | null;
  label?: string | null;
  shortCode?: string | null;
}): string {
  const label = readableOptionText(assessment.label, assessment.id);
  const code = readableOptionText(assessment.shortCode, assessment.id);
  if (label && code && normalized(label) !== normalized(code)) {
    return `${label} (${code})`;
  }
  return label || code || "Assessment";
}

export function simpleGradeColumnHeader(column: GradeImportTemplateColumn): string {
  return text(column.label || column.code);
}

function assessmentColumns(
  payload: GradeImportTemplatePayload,
  assessmentId: string
): GradeImportTemplateColumn[] {
  return payload.columns.filter((column) => column.assessmentId === assessmentId);
}

export function getSimpleGradeHeaderIssues(
  payload: GradeImportTemplatePayload,
  assessmentId: string
): string[] {
  const columns = assessmentColumns(payload, assessmentId);
  const issues: string[] = [];
  const seen = new Set<string>();

  for (const column of columns) {
    const header = simpleGradeColumnHeader(column);
    if (!header) {
      issues.push(`A Gradebook structure column has no name in ${column.assessmentLabel}.`);
      continue;
    }
    const key = normalized(header);
    const reserved = HEADER_ALIASES[key];
    // "Stream" is always recognized as the stream field by the parser, so a
    // gradebook column with that name would be silently dropped even when the
    // template has no Stream column.
    if (reserved) {
      issues.push(
        `Gradebook structure column "${header}" conflicts with a built-in template column. Rename it in Settings.`
      );
      continue;
    }
    if (seen.has(key)) {
      issues.push(`Duplicate Gradebook structure column name: ${header}. Rename it in Settings.`);
    }
    seen.add(key);
  }

  return issues;
}

export function buildSimpleGradeHeaders(
  payload: GradeImportTemplatePayload,
  assessmentId: string
): string[] {
  return [
    ...simpleRecognitionHeaders(payload),
    ...assessmentColumns(payload, assessmentId).map(simpleGradeColumnHeader).filter(Boolean),
  ];
}

export function buildSimpleGradeRows(
  payload: GradeImportTemplatePayload,
  assessmentId: string
): SimpleGradeRow[] {
  const assessment = payload.scope.assessments.find((item) => item.id === assessmentId);
  const columns = assessmentColumns(payload, assessmentId);
  const classGroupName = resolveClassGroupName(
    payload.class.name,
    null,
    payload.subject.name
  );

  return payload.students.map((student) => {
    const scores: Record<string, string | number | null> = {};
    for (const column of columns) {
      const header = simpleGradeColumnHeader(column);
      const cell = payload.cells[`${student.studentId}:${payload.subject.id}:${column.key}`];
      scores[header] = cell?.grade ?? null;
    }
    return {
      classGroup: classGroupName,
      subject: payload.subject.name,
      student: student.name,
      studentIdNumber: text(student.studentNumber),
      assessment: assessment?.label || "",
      stream: text(student.stream),
      scores,
      __sourceRow: null,
    };
  });
}

export async function buildSimpleSchoolGradeImportWorkbook(
  payload: GradeImportTemplatePayload,
  assessmentId: string
): Promise<Uint8Array> {
  const headers = buildSimpleGradeHeaders(payload, assessmentId);
  const rows = buildSimpleGradeRows(payload, assessmentId);
  const recognitionHeaders = simpleRecognitionHeaders(payload);
  const includeStream = usesStreamColumn(payload);
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();

  const grades = XLSX.utils.aoa_to_sheet([
    headers,
    ...rows.map((row) => [
      row.classGroup,
      row.subject,
      row.student,
      row.studentIdNumber,
      row.assessment,
      ...(includeStream ? [row.stream] : []),
      ...headers.slice(recognitionHeaders.length).map((header) => row.scores[header] ?? ""),
    ]),
  ]);
  grades["!cols"] = [
    { wch: 22 },
    { wch: 22 },
    { wch: 26 },
    { wch: 18 },
    { wch: 24 },
    ...(includeStream ? [{ wch: 12 }] : []),
    ...headers.slice(recognitionHeaders.length).map(() => ({ wch: 18 })),
  ];
  XLSX.utils.book_append_sheet(workbook, grades, "Grades");

  const instructions = XLSX.utils.aoa_to_sheet([
    ["How to use this template"],
    ["1. Keep Class Group, Subject, Student, Student ID and Assessment exactly as downloaded."],
    ...(includeStream
      ? [["1b. The Stream column must match the student's stream (Arts or Science)."]]
      : []),
    ["2. Enter scores under the Gradebook structure columns."],
    ["3. Leave a score blank to skip that grade cell."],
    ["4. Upload this file with the same class, subject and assessment selected."],
    ["5. Imported grades are saved as drafts."],
  ]);
  instructions["!cols"] = [{ wch: 100 }];
  XLSX.utils.book_append_sheet(workbook, instructions, "Instructions");

  const freezeColumn = String.fromCharCode(65 + recognitionHeaders.length);
  return finalizeWorkbook(workbook, {
    lists: [],
    rules: [],
    freeze: {
      sheetName: "Grades",
      topLeftCell: `${freezeColumn}2`,
      xSplit: recognitionHeaders.length,
      ySplit: 1,
    },
  });
}

export async function downloadSimpleSchoolGradeImportWorkbook(
  payload: GradeImportTemplatePayload,
  assessmentId: string,
  fileName: string
): Promise<void> {
  const bytes = await buildSimpleSchoolGradeImportWorkbook(payload, assessmentId);
  downloadBinary(fileName, bytes);
}

function rowsFromMatrix(
  matrix: unknown[][],
  report?: (message: string) => void
): Array<Record<string, unknown>> {
  if (matrix.length < 2) return [];
  const headers = matrix[0].map(text);
  const rows: Array<Record<string, unknown>> = [];

  for (let index = 1; index < matrix.length; index += 1) {
    const line = matrix[index] || [];
    line.forEach((cell, cellIndex) => {
      if (isBlank(cell)) return;
      if (!headers[cellIndex]) {
        report?.(`Row ${index + 1}: value "${text(cell)}" has no matching header`);
      }
    });
    const row: Record<string, unknown> = {};
    headers.forEach((header, headerIndex) => {
      if (header) row[header] = line[headerIndex] ?? "";
    });
    row.__sourceRow = index + 1;
    rows.push(row);
  }

  return rows;
}

export function parseSimpleGradeRecords(matrix: unknown[][]): Omit<ParsedSimpleGradeTemplate, "sourceFileName"> {
  const rawHeaders = (matrix[0] || []).map(text).filter(Boolean);
  const headers = Array.from(new Set(rawHeaders));
  const parseErrors: string[] = [];
  const seenHeaders = new Set<string>();
  const rawRows = rowsFromMatrix(matrix, (message) => parseErrors.push(message));

  for (const header of rawHeaders) {
    const key = normalized(header);
    if (seenHeaders.has(key)) parseErrors.push(`Duplicate header: ${header}`);
    seenHeaders.add(key);
  }

  const recognitionHeaders = {} as Record<RecognitionField, string | undefined>;
  for (const header of headers) {
    const field = HEADER_ALIASES[normalized(header)];
    if (field && !recognitionHeaders[field]) recognitionHeaders[field] = header;
  }

  const required: RecognitionField[] = ["classGroup", "subject", "student", "assessment"];
  for (const field of required) {
    if (!recognitionHeaders[field]) {
      parseErrors.push(`Missing required header: ${field === "classGroup" ? "Class Group" : text(field).replace(/^./, (char) => char.toUpperCase())}`);
    }
  }

  const recognitionHeaderSet = new Set(
    Object.values(recognitionHeaders)
      .filter((header): header is string => Boolean(header))
      .map((header) => normalized(header))
  );
  const gradeHeaders = headers.filter((header) => !recognitionHeaderSet.has(normalized(header)));
  if (!gradeHeaders.length) parseErrors.push("No Gradebook structure columns were found");

  const rows: SimpleGradeRow[] = [];
  for (const raw of rawRows) {
    const sourceRow = Number(raw.__sourceRow) || rows.length + 2;
    const values = required.map((field) => {
      const header = recognitionHeaders[field];
      return header ? text(raw[header]) : "";
    });
    const studentIdHeader = recognitionHeaders.studentIdNumber;
    const studentIdNumber = studentIdHeader ? text(raw[studentIdHeader]) : "";
    const streamHeader = recognitionHeaders.stream;
    const stream = streamHeader ? text(raw[streamHeader]) : "";
    const scoreValues = gradeHeaders.map((header) => text(raw[header]));
    if (![...values, studentIdNumber, stream, ...scoreValues].some(Boolean)) continue;

    const missing = required.filter((_, index) => !values[index]);
    if (missing.length) {
      parseErrors.push(`Row ${sourceRow}: missing ${missing.join(", ")}`);
      continue;
    }

    const scores: Record<string, string | number | null> = {};
    for (const header of gradeHeaders) {
      const value = raw[header];
      scores[header] = isBlank(value) ? null : value as string | number;
    }

    rows.push({
      classGroup: values[0],
      subject: values[1],
      student: values[2],
      studentIdNumber,
      assessment: values[3],
      stream,
      scores,
      __sourceRow: sourceRow,
    });
  }

  if (!rows.length) parseErrors.unshift("No importable grade rows were found");
  return { rows, parseErrors, gradeHeaders };
}

/** Decode CSV bytes, honoring the BOMs Excel writes (UTF-8, UTF-16LE/BE). */
export function decodeGradeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export async function parseSimpleGradeTemplateContent(input: {
  name: string;
  bytes?: Uint8Array;
  text?: string;
}): Promise<ParsedSimpleGradeTemplate> {
  const name = input.name || "grade-import.xlsx";
  const lower = name.toLowerCase();
  let matrix: unknown[][];

  if (lower.endsWith(".csv")) {
    const content =
      input.text ?? decodeGradeText(input.bytes ?? new Uint8Array());
    matrix = parseCsvRecords(content);
  } else if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    if (!input.bytes?.length) throw new Error("The workbook is empty");
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(input.bytes, { type: "array" });
    const sheetName =
      workbook.SheetNames.find((candidate) => candidate.toLowerCase() === "grades") ||
      workbook.SheetNames[0];
    if (!sheetName) throw new Error("The workbook has no grades sheet");
    matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1,
      defval: "",
      raw: true,
    }) as unknown[][];
  } else {
    throw new Error("Use a .csv, .xlsx or .xls file");
  }

  if (matrix.length > 10_000) {
    throw new Error("This file has more than 10,000 rows. Split it before importing.");
  }

  return { ...parseSimpleGradeRecords(matrix), sourceFileName: name };
}

export async function parseSimpleGradeTemplateFile(
  file: File
): Promise<ParsedSimpleGradeTemplate> {
  return parseSimpleGradeTemplateContent({
    name: file.name || "grade-import.xlsx",
    bytes: new Uint8Array(await file.arrayBuffer()),
  });
}

export function resolveSimpleGradeRows(
  parsed: ParsedSimpleGradeTemplate,
  payload: GradeImportTemplatePayload,
  assessmentId: string
): { rows: GradeImportRow[]; errors: string[] } {
  const errors = [...parsed.parseErrors];
  const assessment = payload.scope.assessments.find((item) => item.id === assessmentId);
  if (!assessment) {
    errors.push("The selected assessment is no longer available. Refresh the page and try again.");
    return { rows: [], errors };
  }

  const columns = assessmentColumns(payload, assessmentId);
  const columnsByHeader = new Map<string, GradeImportTemplateColumn>();
  for (const column of columns) {
    const header = simpleGradeColumnHeader(column);
    const key = normalized(header);
    if (!key || columnsByHeader.has(key)) continue;
    columnsByHeader.set(key, column);
  }

  const uploadHeadersByKey = new Map<string, string>();
  for (const header of parsed.gradeHeaders) {
    const key = normalized(header);
    if (!columnsByHeader.has(key)) {
      errors.push(`Unknown grade column: ${header}`);
      continue;
    }
    if (!uploadHeadersByKey.has(key)) uploadHeadersByKey.set(key, header);
  }

  const studentsByName = new Map<string, GradeImportTemplatePayload["students"]>();
  for (const student of payload.students) {
    const key = normalized(student.name);
    const group = studentsByName.get(key) || [];
    group.push(student);
    studentsByName.set(key, group);
  }
  const studentsById = new Map<string, GradeImportTemplatePayload["students"]>();
  for (const student of payload.students) {
    const key = normalized(student.studentNumber);
    if (!key) continue;
    const group = studentsById.get(key) || [];
    group.push(student);
    studentsById.set(key, group);
  }

  const rows: GradeImportRow[] = [];
  // Only an Arts- or Science-scoped subject needs every student to have a
  // stream. An All-students subject grades the whole roster, including
  // students whose stream is not assigned yet.
  const streamScoped = usesStreamColumn(payload);
  const expected = {
    classGroup: normalized(
      resolveClassGroupName(payload.class.name, null, payload.subject.name)
    ),
    subject: normalized(payload.subject.name),
    assessment: normalized(assessment.label),
  };

  for (const row of parsed.rows) {
    const sourceRow = row.__sourceRow ?? null;
    const rowErrors: string[] = [];
    if (normalized(row.classGroup) !== expected.classGroup) {
      rowErrors.push("Class Group does not match the selected class");
    }
    if (normalized(row.subject) !== expected.subject) {
      rowErrors.push("Subject does not match the selected subject");
    }
    if (normalized(row.assessment) !== expected.assessment) {
      rowErrors.push("Assessment does not match the selected assessment");
    }

    // Only an Arts- or Science-scoped subject needs every student to have a
    // stream. An All-students subject grades the whole roster, including
    // students whose stream is not assigned yet.
    const rowStream = text(row.stream).toUpperCase();
    const nameMatches = studentsByName.get(normalized(row.student)) || [];
    const streamMatches = rowStream
      ? nameMatches.filter((match) => text(match.stream).toUpperCase() === rowStream)
      : nameMatches;
    const rowId = normalized(row.studentIdNumber);
    let student: GradeImportTemplatePayload["students"][number] | undefined;

    if (rowId) {
      const idMatches = studentsById.get(rowId) || [];
      if (!idMatches.length) {
        rowErrors.push("Student ID was not found in this class roster");
      } else if (idMatches.length > 1) {
        rowErrors.push("Student ID is ambiguous in this class roster");
      } else if (!nameMatches.some((match) => match.studentId === idMatches[0].studentId)) {
        rowErrors.push("Student ID and student name do not match");
      } else if (
        streamScoped &&
        rowStream &&
        text(idMatches[0].stream).toUpperCase() !== rowStream
      ) {
        rowErrors.push(
          `STREAM_MISMATCH: Student is in ${text(idMatches[0].stream) || "no stream"}, not ${rowStream}`
        );
      } else {
        student = idMatches[0];
      }
    } else if (!nameMatches.length) {
      rowErrors.push("Student was not found in this class roster");
    } else if (streamMatches.length === 1) {
      student = streamMatches[0];
    } else if (streamScoped && rowStream && streamMatches.length === 0) {
      rowErrors.push(
        `STREAM_MISMATCH: No student named "${row.student}" is in ${rowStream}`
      );
    } else if (nameMatches.length > 1) {
      rowErrors.push(
        streamScoped && !rowStream
          ? "STREAM_AMBIGUOUS: Student name matches more than one student; include the Stream column"
          : "Student name is ambiguous in this class roster"
      );
    } else {
      student = nameMatches[0];
    }

    if (student && streamScoped) {
      const studentStream = text(student.stream).toUpperCase();
      if (!studentStream) {
        rowErrors.push("STREAM_UNASSIGNED_STUDENT: This student has no stream assigned");
      } else if (rowStream && studentStream !== rowStream) {
        rowErrors.push(`STREAM_MISMATCH: Student is in ${studentStream}, not ${rowStream}`);
      }
    }

    if (rowErrors.length || !student) {
      errors.push(
        `Row ${sourceRow ?? "?"}: ${
          rowErrors.length ? rowErrors.join("; ") : "Student was not found in this class roster"
        }`
      );
      continue;
    }

    for (const column of columns) {
      const header = simpleGradeColumnHeader(column);
      const uploadHeader = uploadHeadersByKey.get(normalized(header));
      if (!uploadHeader) continue;
      const value = row.scores[uploadHeader];
      if (isBlank(value)) continue;
      const cleaned = cleanGradeValue(value);
      if (cleaned.blank) continue;
      if (cleaned.error) {
        errors.push(
          `Row ${sourceRow ?? "?"}: ${cleaned.error} ("${text(value)}")`
        );
        continue;
      }

      rows.push({
        studentId: student.studentId,
        studentName: student.name,
        studentNumber: student.studentNumber,
        subjectId: payload.subject.id,
        subjectName: payload.subject.name,
        gradingClassroomId: payload.gradingClassroom?.id || "",
        assessmentId: assessment.id,
        assessmentLabel: assessment.label,
        structureColumnId: column.structureColumnId,
        columnCode: column.code,
        columnLabel: column.label,
        grade: cleaned.value as GradeImportRow["grade"],
        ...(row.stream ? { stream: row.stream.toUpperCase() } : {}),
        __sourceRow: sourceRow,
      });
    }
  }

  return { rows, errors };
}

export function buildSimpleGradeImportRequest(
  payload: GradeImportTemplatePayload,
  rows: GradeImportRow[],
  sourceFileName: string
): GradeImportRequest {
  return {
    classId: payload.class.id,
    gradingClassroomId: payload.gradingClassroom?.id || payload.class.id,
    subjectId: payload.subject.id,
    sourceFileName,
    ...(payload.scope.academicYearId ? { academicYearId: payload.scope.academicYearId } : {}),
    ...(payload.scope.periodId ? { periodId: payload.scope.periodId } : {}),
    ...(usesStreamColumn(payload) && payload.stream ? { stream: payload.stream } : {}),
    rows,
  };
}
