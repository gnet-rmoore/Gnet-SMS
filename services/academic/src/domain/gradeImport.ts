export const GRADE_IMPORT_MAX_ROWS = 2000;
export const GRADE_IMPORT_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"] as const;

export type GradeImportLegendCategory = "CLASS" | "ASSIGNMENT" | "QUIZ";

export type GradeImportRowInput = {
  studentId?: string | null;
  studentName?: string | null;
  studentNumber?: string | null;
  subjectId?: string | null;
  subjectName?: string | null;
  gradingClassroomId?: string | null;
  assessmentId?: string | null;
  assessmentLabel?: string | null;
  structureColumnId?: string | null;
  stream?: string | null;
  columnCode?: string | null;
  columnLabel?: string | null;
  grade?: number | string | null;
  isIncomplete?: boolean;
  incompleteNote?: string | null;
  notes?: string | null;
  __sourceRow?: number | null;
};

export type NormalizedGradeImportRow = {
  index: number;
  rowNumber?: number;
  studentId: string;
  studentName: string;
  studentNumber: string | null;
  subjectId: string;
  subjectName: string;
  gradingClassroomId: string;
  assessmentId: string;
  assessmentLabel: string;
  structureColumnId: string;
  stream: string | null;
  columnCode: string;
  columnLabel: string;
  grade: number | null;
  blankScore: boolean;
  isIncomplete: boolean;
  incompleteNote: string | null;
  notes: string | null;
  notesProvided: boolean;
  errors: string[];
};

export const GRADE_IMPORT_SHEET_HEADERS = [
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

const HEADER_TO_FIELD: Record<string, keyof GradeImportRowInput> = {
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
  __sourcerow: "__sourceRow",
};

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function truthyFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  return ["true", "yes", "y", "1", "x", "✓"].includes(text(value).toLowerCase());
}

function parseGradeNumber(value: number | string): number {
  if (typeof value === "number") return value;
  const raw = value.trim();
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return Number(raw.replace(/,/g, ""));
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return NaN;
  return Number(raw);
}

export function isGradeImportRole(role?: string | null): boolean {
  return Boolean(role && (GRADE_IMPORT_ROLES as readonly string[]).includes(role));
}

export type GradeImportRoomRef = {
  id: string;
  subjectId?: string | null;
  parentClassroomId?: string | null;
};

/**
 * Subject-room IDs a teacher may download/import grades for.
 * Parent class groups (no `subjectId`) are excluded because grades are always
 * recorded against a subject room. `null` = unrestricted (admins, principals, VPI).
 */
export function gradeImportTeacherSubjectRoomIds(
  assignedRooms: readonly GradeImportRoomRef[] | null | undefined
): Set<string> | null {
  if (!assignedRooms) return null;
  return new Set(
    assignedRooms.filter((room) => Boolean(room.subjectId)).map((room) => room.id)
  );
}

/** Keep only the subject rooms the teacher is assigned to. */
export function scopeGradeImportRooms<T extends GradeImportRoomRef>(
  rooms: readonly T[],
  teacherRoomIds: ReadonlySet<string> | null
): T[] {
  return teacherRoomIds ? rooms.filter((room) => teacherRoomIds.has(room.id)) : [...rooms];
}

/** Whether a teacher may use this classroom/subject room for a grade import. */
export function isGradeImportRoomAllowed(
  roomId: string,
  teacherRoomIds: ReadonlySet<string> | null
): boolean {
  return !teacherRoomIds || teacherRoomIds.has(roomId);
}

export function mapGradeImportSheetRow(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  for (const [header, value] of Object.entries(raw || {})) {
    if (header === "__sourceRow") {
      mapped.__sourceRow = value;
      continue;
    }
    const field = HEADER_TO_FIELD[header.trim().toLowerCase()];
    if (field && mapped[field] === undefined) mapped[field] = value;
  }
  return mapped;
}

export function normalizeGradeImportRows(
  rows: GradeImportRowInput[],
  startIndex = 0
): NormalizedGradeImportRow[] {
  return rows.map((raw, offset) => {
    const gradeRaw = raw?.grade;
    const gradeText = text(gradeRaw);
    const blankScore = gradeRaw === null || gradeRaw === undefined || gradeText === "";
    const errors: string[] = [];
    let grade: number | null = null;

    if (!blankScore) {
      const parsed = parseGradeNumber(gradeRaw as number | string);
      if (!Number.isFinite(parsed)) {
        errors.push("Score must be a number");
      } else {
        grade = parsed;
      }
    }

    const sourceRow =
      raw?.__sourceRow === null || raw?.__sourceRow === undefined
        ? undefined
        : Number(raw.__sourceRow);

    return {
      index: startIndex + offset,
      ...(Number.isFinite(sourceRow) ? { rowNumber: sourceRow } : {}),
      studentId: text(raw?.studentId),
      studentName: text(raw?.studentName),
      studentNumber: text(raw?.studentNumber) || null,
      subjectId: text(raw?.subjectId),
      subjectName: text(raw?.subjectName),
      gradingClassroomId: text(raw?.gradingClassroomId),
      assessmentId: text(raw?.assessmentId),
      assessmentLabel: text(raw?.assessmentLabel),
      structureColumnId: text(raw?.structureColumnId),
      stream: text(raw?.stream) || null,
      columnCode: text(raw?.columnCode),
      columnLabel: text(raw?.columnLabel),
      grade,
      blankScore,
      isIncomplete: truthyFlag(raw?.isIncomplete),
      incompleteNote: text(raw?.incompleteNote) || null,
      notes: text(raw?.notes) || null,
      notesProvided: raw?.notes !== undefined,
      errors,
    };
  });
}

export function gradeImportEntryKey(row: {
  studentId: string;
  subjectId: string;
  gradingClassroomId: string;
  assessmentId: string;
  structureColumnId: string;
}): string {
  return [
    row.studentId,
    row.subjectId,
    row.gradingClassroomId,
    row.assessmentId,
    row.structureColumnId,
  ].join(":");
}

export function appendImportError(
  row: NormalizedGradeImportRow,
  error: string
): void {
  if (!row.errors.includes(error)) row.errors.push(error);
}
