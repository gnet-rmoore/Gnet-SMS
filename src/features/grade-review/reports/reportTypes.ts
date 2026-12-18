/** Shapes shared by the Grade Review → Reports tab. */

export type ReportScopeType = "YEAR" | "PERIOD" | "COMPONENT";

export type ReportFilters = {
  scopeType: ReportScopeType;
  /** Academic year (server defaults to the active one). */
  schoolYearId?: string | null;
  periodId?: string | null;
  examComponentId?: string | null;
  classId?: string | null;
  gradeLevelId?: string | null;
  divisionId?: string | null;
  /** One subject only (subject id); null/absent = every subject. */
  subjectId?: string | null;
  /** One teacher only (user id); null/absent = every teacher. */
  teacherId?: string | null;
  /** Qualification minimum for honor/performance lists (server default 3, 1 for one subject). */
  minSubjects?: number | null;
  /** Attendance minimum for promotion criteria (server default 95). */
  attendanceMin?: number | null;
  stream?: "ARTS" | "SCIENCE" | null;
  gender?: "MALE" | "FEMALE" | null;
  statusMode?: "OFFICIAL" | "PROVISIONAL";
  auditFilter?: string | null;
  includeInactive?: boolean;
  topN?: number;
  page?: number;
  pageSize?: number;
};

export type ResolvedReportScope = {
  schoolId: string;
  schoolName: string;
  schoolSlug: string;
  schoolYearId: string | null;
  schoolYearKey: string;
  schoolYearLabel: string;
  patternType: string;
  periodKindLabel: string;
  scopeType: ReportScopeType;
  periodId: string | null;
  periodLabel: string | null;
  examComponentId: string | null;
  componentLabel: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  statusMode: "OFFICIAL" | "PROVISIONAL";
  threshold: number;
  filters: Record<string, string | null>;
};

export type ReportEnvelope<T = Record<string, any>> = {
  scope: ResolvedReportScope;
  generatedAt: string;
  threshold: number;
  data: T;
  warnings: Array<{ code: string; message: string; count?: number }>;
};

export type SubmissionCompliance = {
  expectedCells: number;
  submittedCells: number;
  unsubmittedCells: number;
  missingCells: number;
  draftCells: number;
  returnedCells: number;
  /** Expected cells whose latest entry has a status outside the known sets. */
  otherCells?: number;
  submittedPct: number;
  unsubmittedPct: number;
  studentsWithCompleteSubmissions: number;
  studentsWithPartialSubmissions: number;
  studentsWithNoSubmissions: number;
  byComponent: Array<{ examComponentId: string; label: string; expected: number; submitted: number; pct: number }>;
  byStream: Array<{ stream: string; expected: number; submitted: number; pct: number }>;
};

export type TeacherSubmissionRow = {
  teacherId: string;
  teacherName: string;
  role: string;
  subjects: string[];
  classes: string[];
  expectedAssignments: number;
  submittedAssignments: number;
  completeAssignments: number;
  pendingAssignments: number;
  lateAssignments: number;
  noDeadlineAssignments: number;
  status: "COMPLETE" | "PARTIAL" | "LATE" | "NOT_SUBMITTED" | "NO_EXPECTATION";
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
};

export type TeacherPerformanceRow = TeacherSubmissionRow & {
  entriesSubmitted: number;
  entriesAccepted: number;
  entriesRejected: number;
  entriesReopened: number;
  acceptanceRate: number | null;
  rejectionRate: number | null;
  medianReviewHours: number | null;
  missingCells: number;
  zeroOnlyStudents: number;
  invalidScores: number;
  studentPassRate: number | null;
  flags: string[];
  indexScore: number | null;
  indexBand: string | null;
};

export type PassFailOverview = {
  threshold: number;
  mode: "OFFICIAL" | "PROVISIONAL";
  definition: string;
  roster: number;
  graded: number;
  passed: number;
  failed: number;
  ungraded: number;
  /** Graded students below the 3-subject ranking minimum. */
  partiallyGraded?: number;
  incompleteOnly: number;
  passPctOfGraded: number;
  failPctOfGraded: number;
  passPctOfRoster: number;
  failPctOfRoster: number;
  ungradedPctOfRoster: number;
  averageScore: number | null;
  medianScore: number | null;
  highestScore: number | null;
  lowestScore: number | null;
  letterDistribution: Array<{ letter: string; count: number; pct: number }>;
};

export type BreakdownRow = {
  dimension: string;
  key: string;
  label: string;
  roster: number;
  graded: number;
  passed: number;
  failed: number;
  ungraded: number;
  passPctOfGraded: number;
  failPctOfGraded: number;
  averageScore: number | null;
  smallGroup: boolean;
};

export type PerformerRow = {
  rank: number;
  studentId: string;
  name: string;
  overallAverage: number;
  letter: string | null;
  subjectsGraded: number;
  classId: string | null;
  className: string;
  divisionId: string | null;
  divisionName: string;
  stream: string | null;
  gender: string;
};

export type HonorRollStudent = {
  studentId: string;
  name: string;
  classId: string | null;
  className: string;
  divisionName: string;
  overallAverage: number;
  gpa: number | null;
  letter: string | null;
  subjectsGraded: number;
  lowestSubjectAverage: number | null;
  band: "PRINCIPALS_LIST" | "HONOR_ROLL" | "MERIT" | "NEAR_MISS" | null;
  rankInClass: number | null;
  rankInDivision: number | null;
  blockers: string[];
};

export type DoublePromotionCandidate = {
  studentId: string;
  name: string;
  classId: string | null;
  className: string;
  divisionName: string;
  currentGradeLevelId: string | null;
  currentGradeLevel: string;
  /** Where a normal promotion would go (printed as skipped). */
  nextGradeLevelId?: string | null;
  nextGradeLevel?: string;
  proposedGradeLevelId: string | null;
  proposedGradeLevel: string;
  overallAverage: number;
  letter: string | null;
  subjectsGraded: number;
  attendanceRate: number | null;
  rankInClass: number | null;
  rankInDivision: number | null;
  criteria: Array<{ key: string; label: string; met: boolean; value: string; required: string }>;
  blockers: string[];
  /** Every default criterion is met (Principal still decides). */
  eligible?: boolean;
  confidence: "HIGH" | "MEDIUM" | "LOW";
};

export type GradebookAuditSummary = {
  studentsAudited: number;
  expectedCells: number;
  noGradeStudents: number;
  zeroOnlyStudents: number;
  hasZeroStudents: number;
  partialStudents: number;
  completeStudents: number;
  draftOnlyStudents: number;
  incompleteMarkedStudents: number;
  orphanColumnEntries: number;
  invalidScoreEntries: number;
  duplicateSlotEntries: number;
  lateDraftEntries: number;
  noGradePct: number;
  zeroOnlyPct: number;
  completePct: number;
  composition?: {
    noGrades: number;
    zeroOnly: number;
    invalid: number;
    partial: number;
    complete: number;
  };
};

export type GradebookAuditRow = {
  studentId: string;
  name: string;
  classId: string | null;
  className: string;
  gradeLevel: string;
  division: string;
  stream: string | null;
  gender: string;
  expectedCells: number;
  scoredCells: number;
  missingCells: number;
  zeroCells: number;
  numericAverage: number | null;
  classification: string;
  completeness: string;
  zeroProfile: string;
  statuses: Record<string, number>;
  flags: string[];
};

export type SchoolRecommendation = {
  id: string;
  code: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  title: string;
  detail: string;
  evidence: Record<string, number | string>;
  affected: Array<{ type: string; id: string; label: string }>;
  action: { label: string; href: string };
  rank: number;
};

export type GradeReviewReportSections = {
  submission: SubmissionCompliance;
  teachers: TeacherSubmissionRow[];
  passFail: PassFailOverview;
  breakdowns: Record<string, BreakdownRow[]>;
  demographics: Record<string, any>;
  performers: {
    qualifications: { minSubjects: number; minAverage: number };
    schoolWide: PerformerRow[];
    byDivision: Record<string, PerformerRow[]>;
    byClass: Record<string, PerformerRow[]>;
  };
  honorRoll: HonorRollStudent[];
  doublePromotion: DoublePromotionCandidate[];
  teacherPerformance: TeacherPerformanceRow[];
  audit: {
    summary: GradebookAuditSummary;
    rows: GradebookAuditRow[];
    total: number;
    page: number;
    pageSize: number;
  };
  recommendations: SchoolRecommendation[];
  trend?: Array<{
    periodId: string;
    label: string;
    shortCode: string;
    roster: number;
    graded: number;
    passed: number;
    failed: number;
    ungraded: number;
    passPct: number;
    averageScore: number | null;
    expectedCells: number;
    submittedCells: number;
    submittedPct: number;
  }>;
};
