export type GradeSheetPageSize = "a4" | "legal";

/** One signature slot printed on a grade sheet. */
export type GradeSheetSignature = {
  name?: string | null;
  signatureUrl?: string | null;
} | null;

export type GradeSheetColumn = {
  code: string;
  name?: string;
  weightPct: number;
};

/** One assessment (ExamComponent) column: e.g. "Term 1 · Midterm". */
export type GradeSheetAssessment = {
  id: string;
  label: string;
  shortLabel: string;
  periodLabel?: string;
};

export type GradeSheetLegendBand = {
  min: number;
  max: number;
  letter: string;
  remark?: string;
  /** GPA points of the same legend band, when the school configured them. */
  gpaPoints?: number;
};

/** Warning recorded while assembling a sheet (never a silent fallback). */
export type GradeSheetWarning = {
  code: string;
  message: string;
};

/** Shape summary printed by templates that show periods/semesters. */
export type GradeSheetShapeSummary = {
  kind: "SEMESTER" | "TERM" | "CUSTOM";
  groupLabels: string[];
  periodLabels: string[];
};

export type GradeSheetSubject = {
  name: string;
  code?: string;
  /** Percent (0-100) per column code. Missing/null = no grade for that column. */
  scores: Record<string, number | null>;
  /** Percent (0-100) per assessment id (see GradeSheetData.assessments). */
  assessmentTotals?: Record<string, number | null>;
  total: number | null;
  letter: string | null;
  remark: string | null;
  position: number | null;
  /** legacy/compat fields */
  max: number;
  obtained: number;
  classAvg: number | null;
  grade: string;
  ca: number | null;
  exam: number | null;
};

export type GradeSheetData = {
  school: {
    name: string;
    address: string;
    contact: string;
    phone?: string;
    email?: string;
    motto?: string;
    crestInitials: string;
    logoUrl?: string | null;
    /** 0..1 opacity of the logo watermark; 0 hides it. */
    watermarkOpacity?: number;
    /** Width of the watermark as a percent of the sheet (10-100). */
    watermarkSize?: number;
  };
  term: {
    label: string;
    periodLabel?: string;
    examName: string;
    issueDate: string;
    nextTermStart: string;
    academicYear: string;
    schoolYear?: string;
  };
  student: {
    name: string;
    id?: string;
    admissionNo: string;
    classLabel: string;
    gradeLevel?: string;
    section: string;
    dob: string;
    guardian: string;
  };
  columns: GradeSheetColumn[];
  /** Assessment total columns rendered on the sheet (totals only). */
  assessments?: GradeSheetAssessment[];
  /** Resolved academic shape (semesters / terms / custom periods). */
  shape?: GradeSheetShapeSummary;
  /** Warnings recorded during assembly; missing data is never invented. */
  warnings?: GradeSheetWarning[];
  legend: GradeSheetLegendBand[];
  /** Pass/fail colors chosen on the school grade legend. */
  gradeColors: { pass: string; fail: string };
  /** Minimum score that counts as a pass for this legend. */
  passThreshold: number;
  subjects: GradeSheetSubject[];
  summary: {
    average: number | null;
    rank: number | null;
    classSize: number | null;
    gpa: number | null;
    promotionStatus: string | null;
    maxTotal: number;
    obtainedTotal: number;
    percentage: number | null;
    overallGrade: string;
    rankLabel: string;
    conduct: string;
  };
  attendance: {
    present: number | null;
    total: number | null;
    absent: number | null;
    percentage: number | null;
  } | null;
  remarks: {
    educator: string | null;
    principal: string | null;
    teacher: string;
  };
  signatures?: {
    teacher?: GradeSheetSignature;
    principal?: GradeSheetSignature;
    vicePrincipal?: GradeSheetSignature;
    generalManager?: GradeSheetSignature;
  };
  /** QR verification block (see GradeSheetVerification in the academic service). */
  verification?: {
    code: string;
    url: string;
    qrDataUrl?: string | null;
  } | null;
  issuedOn?: string;
};

export type GradeSheetTemplateId =
  import("../../../services/shared/src/lib/reportingTemplates").GradeSheetTemplateId;

export type GradeSheetTemplateDef = {
  id: GradeSheetTemplateId;
  name: string;
  description: string;
  pageSize: GradeSheetPageSize;
  pdfFormat: "a4" | "legal";
  cssPageSize: "A4" | "legal";
  sheetMm: { width: number; height: number };
};
