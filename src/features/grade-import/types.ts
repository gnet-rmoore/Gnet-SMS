export type GradeImportLegendBand = {
  category: string;
  minScore: number;
  maxScore: number;
  gradeLetter: string;
  gpaPoints?: number | null;
  remark?: string | null;
};

export type GradeImportTemplateColumn = {
  key: string;
  assessmentId: string;
  assessmentLabel: string;
  structureColumnId: string;
  code: string;
  label: string;
  componentType: string | null;
  legendCategory: "CLASS" | "ASSIGNMENT" | "QUIZ";
  weightPct: number;
  maxScore: number;
  isActive: true;
  structureSource: "school" | "assessment" | "default";
};

export type GradeImportTemplatePayload = {
  class: { id: string; name: string; schoolYearId: string | null };
  subject: { id: string; name: string; code?: string | null };
  stream?: string | null;
  streamEnforcement?: boolean;
  /** Effective subject scope for this class-subject pair: ALL | ARTS | SCIENCE. */
  subjectStreamScope?: string;
  subjectStreamScopeApplies?: boolean;
  /** True only when the effective scope actually splits the roster by stream. */
  subjectStreamScoped?: boolean;
  gradingClassroom: {
    id: string;
    name: string;
    subjectId: string | null;
    parentClassroomId: string | null;
  } | null;
  availableSubjects: Array<{ id: string; name: string; gradingClassroomId: string }>;
  availableAcademicYears?: Array<{ id: string; label: string; status: string }>;
  availablePeriods?: Array<{ id: string; label: string; orderIndex: number }>;
  needsSubject?: boolean;
  scope: {
    academicYearId: string;
    periodId: string | null;
    assessments: Array<{
      id: string;
      label: string;
      shortCode: string;
      periodId: string;
      periodLabel: string;
      structureSource: "school" | "assessment" | "default";
      gradeSubmissionDeadline: string | null;
    }>;
  };
  columns: GradeImportTemplateColumn[];
  students: Array<{
    studentId: string;
    name: string;
    studentNumber: string | null;
    stream?: string | null;
    email?: string;
  }>;
  cells: Record<
    string,
    {
      grade: number | null;
      status: string;
      isLocked: boolean;
      isIncomplete: boolean;
      incompleteNote: string | null;
      notes: string | null;
    }
  >;
  legend: GradeImportLegendBand[];
  limits: { maxRows: number; maxFileBytes: number; estimatedRows: number };
};

export type GradeImportRow = {
  /** ARTS | SCIENCE declared in the uploaded file (validated server-side). */
  stream?: string | null;
  studentId: string;
  className?: string | null;
  studentName?: string | null;
  studentNumber?: string | null;
  subjectId: string;
  subjectName?: string | null;
  gradingClassroomId: string;
  assessmentId: string;
  assessmentLabel?: string | null;
  structureColumnId: string;
  columnCode?: string | null;
  columnLabel?: string | null;
  grade: number | string | null;
  letter?: string | null;
  isIncomplete?: boolean;
  incompleteNote?: string | null;
  notes?: string | null;
  __sourceRow?: number | null;
};

export type GradeImportRequest = {
  classId: string;
  gradingClassroomId: string;
  subjectId: string;
  sourceFileName: string;
  academicYearId?: string;
  periodId?: string;
  stream?: string;
  rows: GradeImportRow[];
};

export type GradeImportPreviewRow = {
  index: number;
  rowNumber?: number;
  ok: boolean;
  errors: string[];
  normalized?: GradeImportRow & { blankScore?: boolean };
};

export type GradeImportPreview = {
  ok: boolean;
  canImport: boolean;
  rowCount: number;
  validCount: number;
  errorCount: number;
  skippedBlankCount?: number;
  warnings?: string[];
  rows: GradeImportPreviewRow[];
};

export type GradeImportResult = {
  ok: boolean;
  rowCount: number;
  savedCount: number;
  failedCount: number;
  saved: Array<{
    rowNumber?: number;
    studentId: string;
    subjectId: string;
    gradingClassroomId: string;
    assessmentId: string;
    structureColumnId: string;
  }>;
  failed: Array<{ rowNumber?: number; studentId?: string; errors: string[] }>;
  warnings?: string[];
};
