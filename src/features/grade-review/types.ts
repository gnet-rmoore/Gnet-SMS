import type { AssessmentStructureColumn } from "../../lib/assessmentStructure";
import { computeRowRollup } from "../gradebook/lib/rowRollup";

export type GradePerson = {
  id: string;
  name: string;
  email?: string;
  photoUrl?: string | null;
  /** ARTS | SCIENCE | null (students only). */
  stream?: string | null;
};

export type StructureColumnInfo = {
  id: string;
  shortCode: string;
  label: string;
  maxScore: number;
  weightPct: number;
  /** Position in the Gradebook structure (for ordering the review matrix). */
  order?: number;
  /** Mirrors the Gradebook structure flag; inactive columns are not totalled. */
  isActive?: boolean;
};

export type ReviewGrade = {
  id: string;
  score?: number | null;
  /** Column max stored on the entry (fallback when the structure moved). */
  maxScore?: number | null;
  /** Percentage stored on the entry (fallback when the structure moved). */
  scorePercent?: number | null;
  status: string;
  feedback?: string | null;
  enteredAt: string;
  updatedAt?: string;
  studentId: string;
  classId: string;
  subjectId?: string;
  examId?: string | null;
  examComponentId?: string | null;
  structureColumnId?: string | null;
  /** Resolved column (label, max, weight) for this student's stream. */
  structureColumn?: StructureColumnInfo | null;
  enteredBy?: string;
  /** Set by a reviewer (return / reopen). A reopened draft carries it. */
  reviewedBy?: string | null;
  assessmentTitle?: string;
  classroom?: { id: string; name: string };
  student?: GradePerson;
  teacher?: GradePerson;
  reviewer?: GradePerson | null;
  exam?: { id?: string; title?: string } | null;
  examComponent?: {
    id?: string;
    label?: string;
    shortCode?: string;
    periodId?: string;
  } | null;
  subject?: { id?: string; name?: string; code?: string } | null;
  /** Effective class-subject scope for this mark (ALL | ARTS | SCIENCE). */
  subjectStreamScope?: string;
  subjectStreamScopeApplies?: boolean;
  /** True only when the subject is actually scoped to Arts or Science. */
  subjectStreamScoped?: boolean;
};

export type SubmissionBundle = {
  key: string;
  assessmentTitle: string;
  classroomName: string;
  teacherName: string;
  teacherId: string;
  classId: string;
  examId: string | null;
  examComponentId: string | null;
  periodId: string | null;
  subjectName: string;
  updatedAt: string;
  grades: ReviewGrade[];
};

export function displayScore(g: ReviewGrade) {
  if (g.score == null) return "—";
  const max = g.structureColumn?.maxScore ?? g.maxScore ?? null;
  if (max != null && max > 0) {
    const pct = Math.round((g.score / max) * 1000) / 10;
    return `${g.score}/${max} (${pct}%)`;
  }
  // No max anywhere: never present raw points as a percentage.
  return g.structureColumnId ? `${g.score} pts` : `${g.score}%`;
}

export type ReviewStreamTab = {
  key: "ALL" | "ARTS" | "SCIENCE" | "UNASSIGNED";
  label: string;
  count: number;
};

/** Stream tabs for one review batch; ALL is always first. */
export function reviewStreamTabs(grades: ReviewGrade[]): ReviewStreamTab[] {
  const counts = { ARTS: 0, SCIENCE: 0, UNASSIGNED: 0 };
  for (const g of grades) {
    const stream = String(g.student?.stream || "").toUpperCase();
    if (stream === "ARTS") counts.ARTS++;
    else if (stream === "SCIENCE") counts.SCIENCE++;
    else counts.UNASSIGNED++;
  }
  const tabs: ReviewStreamTab[] = [
    { key: "ALL", label: "All", count: grades.length },
  ];
  if (counts.ARTS) tabs.push({ key: "ARTS", label: "Arts", count: counts.ARTS });
  if (counts.SCIENCE) tabs.push({ key: "SCIENCE", label: "Science", count: counts.SCIENCE });
  if (counts.UNASSIGNED) tabs.push({ key: "UNASSIGNED", label: "No stream", count: counts.UNASSIGNED });
  return tabs;
}

export function filterByStreamTab(grades: ReviewGrade[], tab: string): ReviewGrade[] {
  if (tab === "ALL") return grades;
  return grades.filter((g) => {
    const stream = String(g.student?.stream || "").toUpperCase();
    if (tab === "UNASSIGNED") return stream !== "ARTS" && stream !== "SCIENCE";
    return stream === tab;
  });
}

export type ReviewColumnGroup = {
  /** React key; includes stream/max so shared ids with different meaning split. */
  key: string;
  /** Raw structure column id (display fallback). */
  columnId: string;
  column: StructureColumnInfo | null;
  grades: ReviewGrade[];
};

/** Group rows by structure column (and stream semantics), first-seen order. */
export function groupGradesByColumn(grades: ReviewGrade[]): ReviewColumnGroup[] {
  const map = new Map<string, ReviewColumnGroup>();
  for (const g of grades) {
    const columnId = g.structureColumnId || "none";
    const stream = String(g.student?.stream || "").toUpperCase();
    const key = [
      columnId,
      stream,
      g.structureColumn?.maxScore ?? "",
      g.structureColumn?.weightPct ?? "",
    ].join(":");
    let group = map.get(key);
    if (!group) {
      group = { key, columnId, column: g.structureColumn || null, grades: [] };
      map.set(key, group);
    }
    if (!group.column && g.structureColumn) group.column = g.structureColumn;
    group.grades.push(g);
  }
  return [...map.values()];
}

export function bundleKey(g: ReviewGrade) {
  return [
    g.examId || g.examComponentId || "none",
    g.classId,
    // One card per subject submission, not one per class.
    g.subjectId || g.subject?.id || "unknown-subject",
    g.enteredBy || g.teacher?.id || "unknown",
  ].join("|");
}

export function groupIntoBundles(grades: ReviewGrade[]): SubmissionBundle[] {
  const map = new Map<string, SubmissionBundle>();
  for (const g of grades) {
    const key = bundleKey(g);
    let b = map.get(key);
    if (!b) {
      b = {
        key,
        assessmentTitle:
          g.assessmentTitle || g.exam?.title || g.examComponent?.label || "Assessment",
        classroomName: g.classroom?.name || "Classroom",
        teacherName: g.teacher?.name || "Teacher",
        teacherId: g.enteredBy || g.teacher?.id || "",
        classId: g.classId,
        examId: g.examId || null,
        examComponentId: g.examComponentId || null,
        periodId: g.examComponent?.periodId || null,
        subjectName: g.subject?.name || "",
        updatedAt: g.updatedAt || g.enteredAt,
        grades: [],
      };
      map.set(key, b);
    }
    b.grades.push(g);
    const ts = g.updatedAt || g.enteredAt;
    if (ts && new Date(ts) > new Date(b.updatedAt)) b.updatedAt = ts;
  }
  return [...map.values()].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export type ReviewMatrixColumn = {
  key: string;
  columnId: string;
  column: StructureColumnInfo | null;
};

export type ReviewMatrixTotal = {
  earned: number;
  possible: number;
  /** Weighted percentage, renormalized over entered columns. */
  weighted: number | null;
  entered: number;
  columns: number;
};

export type ReviewMatrixRow = {
  studentId: string;
  student?: GradePerson;
  stream: string | null;
  /** structureColumnId -> the mark for this student in that column. */
  cells: Record<string, ReviewGrade>;
  total: ReviewMatrixTotal;
};

function totalForRow(
  cells: Record<string, ReviewGrade>,
  columns: ReviewMatrixColumn[]
): ReviewMatrixTotal {
  // Reuse the Gradebook's own rollup so the review Total can never drift from
  // the Total a teacher sees in the gradebook.
  const scores: Record<
    string,
    {
      grade: number | null;
      status: string;
      isLocked: boolean;
      isIncomplete: boolean;
      incompleteNote: string | null;
      entryId: string | null;
    }
  > = {};
  const rowColumns: AssessmentStructureColumn[] = [];
  const seen = new Set<string>();
  for (const column of columns) {
    const grade = cells[column.columnId];
    if (!grade) continue;
    const meta = grade.structureColumn || column.column;
    if (meta?.isActive === false) continue;
    scores[column.columnId] = {
      grade: grade.score ?? null,
      status: grade.status,
      isLocked: false,
      isIncomplete: false,
      incompleteNote: null,
      entryId: null,
    };
    if (!seen.has(column.columnId)) {
      seen.add(column.columnId);
      rowColumns.push({
        id: column.columnId,
        shortCode: meta?.shortCode,
        label: meta?.label,
        // Legacy rows without structure metadata are already percentages.
        maxScore: meta ? meta.maxScore : 100,
        weightPct: meta?.weightPct ?? 0,
        isActive: true,
      });
    }
  }
  const rollup = computeRowRollup(scores, rowColumns);
  return {
    earned: rollup.earned,
    possible: rollup.possible,
    weighted: rollup.total,
    entered: rollup.entered,
    columns: rowColumns.length,
  };
}

/**
 * Pivot a submission's marks into a gradebook matrix: one column per
 * Gradebook structure column, one row per student.
 */
export function buildReviewMatrix(grades: ReviewGrade[]): {
  columns: ReviewMatrixColumn[];
  rows: ReviewMatrixRow[];
} {
  const columns: ReviewMatrixColumn[] = [];
  const columnIndex = new Map<string, number>();
  const rows: ReviewMatrixRow[] = [];
  const rowIndex = new Map<string, number>();

  for (const grade of grades) {
    const columnId = grade.structureColumnId || "none";
    let colIndex = columnIndex.get(columnId);
    if (colIndex === undefined) {
      colIndex = columns.length;
      columnIndex.set(columnId, colIndex);
      columns.push({ key: columnId, columnId, column: grade.structureColumn || null });
    } else if (!columns[colIndex].column && grade.structureColumn) {
      columns[colIndex].column = grade.structureColumn;
    }

    const studentId = grade.studentId || grade.student?.id || grade.id;
    let rowIdx = rowIndex.get(studentId);
    if (rowIdx === undefined) {
      rowIdx = rows.length;
      rowIndex.set(studentId, rowIdx);
      rows.push({
        studentId,
        student: grade.student,
        stream: grade.student?.stream || null,
        cells: {},
        total: { earned: 0, possible: 0, weighted: null, entered: 0, columns: 0 },
      });
    }
    const row = rows[rowIdx];
    row.cells[columnId] = grade;
    if (!row.student && grade.student) row.student = grade.student;
    if (!row.stream && grade.student?.stream) row.stream = grade.student.stream;
  }

  // Keep the school's Gradebook structure order when known; legacy columns
  // without a structure fall back to their code.
  columns.sort((a, b) => {
    const aOrder = a.column?.order;
    const bOrder = b.column?.order;
    if (aOrder != null && bOrder != null && aOrder !== bOrder) return aOrder - bOrder;
    if (aOrder != null && bOrder == null) return -1;
    if (aOrder == null && bOrder != null) return 1;
    return (a.column?.shortCode || a.columnId).localeCompare(
      b.column?.shortCode || b.columnId
    );
  });
  rows.sort((a, b) => (a.student?.name || "").localeCompare(b.student?.name || ""));
  for (const row of rows) row.total = totalForRow(row.cells, columns);
  return { columns, rows };
}

export type AssessmentGroup = {
  key: string;
  title: string;
  periodId: string | null;
  subjectName: string;
  bundles: SubmissionBundle[];
  grades: ReviewGrade[];
  teacherNames: string[];
  classroomNames: string[];
  updatedAt: string;
};

/**
 * Arrange submission bundles under their Exam component (assessment).
 * One assessment can hold several bundles (different classes/teachers).
 */
export function groupBundlesByAssessment(bundles: SubmissionBundle[]): AssessmentGroup[] {
  const map = new Map<string, AssessmentGroup>();
  for (const bundle of bundles) {
    const key = bundle.examComponentId || bundle.examId || bundle.assessmentTitle;
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        title: bundle.assessmentTitle,
        periodId: bundle.periodId,
        subjectName: bundle.subjectName,
        bundles: [],
        grades: [],
        teacherNames: [],
        classroomNames: [],
        updatedAt: bundle.updatedAt,
      };
      map.set(key, group);
    }
    group.bundles.push(bundle);
    group.grades.push(...bundle.grades);
    if (bundle.teacherName && !group.teacherNames.includes(bundle.teacherName)) {
      group.teacherNames.push(bundle.teacherName);
    }
    if (bundle.classroomName && !group.classroomNames.includes(bundle.classroomName)) {
      group.classroomNames.push(bundle.classroomName);
    }
    if (!group.subjectName && bundle.subjectName) group.subjectName = bundle.subjectName;
    if (new Date(bundle.updatedAt) > new Date(group.updatedAt)) {
      group.updatedAt = bundle.updatedAt;
    }
  }
  return [...map.values()].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function gradebookHref(slug: string, g: ReviewGrade | SubmissionBundle) {
  const params = new URLSearchParams();
  const examId = g.examId || null;
  const classId = g.classId || null;
  const examComponentId = g.examComponentId || null;
  const periodId =
    ("periodId" in g && g.periodId) ||
    ("examComponent" in g && g.examComponent?.periodId) ||
    null;

  if (classId) params.set("classId", classId);
  if (examId) {
    params.set("examId", examId);
    params.set("mode", "exam");
  } else if (examComponentId) {
    params.set("mode", "assessment");
    params.set("assessmentId", examComponentId);
    if (periodId) params.set("periodId", String(periodId));
  }
  const qs = params.toString();
  return `/${slug}/gradebook${qs ? `?${qs}` : ""}`;
}

/* ---------------------------------------------------------------------------
 * Teacher "My Submissions": same vocabulary as the reviewer queue.
 * ------------------------------------------------------------------------- */

export type TeacherSubmissionTab =
  | "UNSUBMITTED"
  | "IN_REVIEW"
  | "RETURNED"
  | "APPROVED";

/**
 * One GradeEntry status -> one teacher tab.
 * - SUBMITTED  = waiting for a reviewer (In review)
 * - REJECTED   = returned with feedback
 * - ACCEPTED   = approved and locked
 * - DRAFT      = not submitted yet, unless a reviewer reopened it (Returned)
 */
export function teacherSubmissionTabOf(g: ReviewGrade): TeacherSubmissionTab {
  switch (String(g.status || "").toUpperCase()) {
    case "SUBMITTED":
      return "IN_REVIEW";
    case "REJECTED":
      return "RETURNED";
    case "ACCEPTED":
    case "RELEASED":
      return "APPROVED";
    case "DRAFT":
    default:
      return g.reviewedBy ? "RETURNED" : "UNSUBMITTED";
  }
}

export type TeacherViewTab = TeacherSubmissionTab | "UNTOUCHED";

export type TeacherSubjectGroup = {
  key: string;
  subjectName: string;
  subjectCode: string | null;
  classroomNames: string[];
  grades: ReviewGrade[];
  counts: Record<TeacherSubmissionTab, number>;
  updatedAt: string;
};

/** One card per subject, alphabetical; grades keep their incoming order. */
export function groupTeacherGradesBySubject(
  grades: ReviewGrade[]
): TeacherSubjectGroup[] {
  const map = new Map<string, TeacherSubjectGroup>();
  for (const grade of grades) {
    const key =
      grade.subjectId || grade.subject?.id || grade.subject?.name || "unknown-subject";
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        subjectName: grade.subject?.name || "Subject",
        subjectCode: grade.subject?.code || null,
        classroomNames: [],
        grades: [],
        counts: { UNSUBMITTED: 0, IN_REVIEW: 0, RETURNED: 0, APPROVED: 0 },
        updatedAt: grade.updatedAt || grade.enteredAt,
      };
      map.set(key, group);
    }
    group.grades.push(grade);
    group.counts[teacherSubmissionTabOf(grade)] += 1;
    const room = grade.classroom?.name;
    if (room && !group.classroomNames.includes(room)) group.classroomNames.push(room);
    const ts = grade.updatedAt || grade.enteredAt;
    if (ts && new Date(ts) > new Date(group.updatedAt)) group.updatedAt = ts;
  }
  return [...map.values()].sort((a, b) =>
    a.subjectName.localeCompare(b.subjectName, undefined, { sensitivity: "base" })
  );
}

/** An assessment the teacher is assigned to but has not entered anything for. */
export type UntouchedAssessment = {
  key: string;
  examComponentId: string;
  assessmentTitle: string;
  periodId: string;
  periodLabel: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode?: string | null;
  studentCount?: number | null;
};

export type UntouchedSubjectGroup = {
  key: string;
  subjectName: string;
  items: UntouchedAssessment[];
};

/** One card per subject for untouched assessments, alphabetical. */
export function groupUntouchedBySubject(
  items: UntouchedAssessment[]
): UntouchedSubjectGroup[] {
  const map = new Map<string, UntouchedSubjectGroup>();
  for (const item of items) {
    const key = item.subjectId || item.subjectName || "unknown-subject";
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        subjectName: item.subjectName || "Subject",
        items: [],
      };
      map.set(key, group);
    }
    group.items.push(item);
  }
  return [...map.values()].sort((a, b) =>
    a.subjectName.localeCompare(b.subjectName, undefined, { sensitivity: "base" })
  );
}

/**
 * Drop marks that were just approved or rejected so the queue updates
 * immediately instead of waiting for a refetch.
 */
export function withoutReviewedGrades<T extends { id: string }>(
  grades: T[],
  reviewed: Iterable<string>
): T[] {
  const reviewedIds = new Set(reviewed);
  if (!reviewedIds.size) return grades;
  return grades.filter((grade) => !reviewedIds.has(grade.id));
}

/* ---------------------------------------------------------------------------
 * Grade records & change requests
 * ------------------------------------------------------------------------- */

export type GradeRecordHistoryRow = {
  id: string;
  score: number | null;
  status: string;
  feedback: string | null;
  changedBy: string;
  changedAt: string;
};

export type GradeRecord = ReviewGrade & {
  schoolYearId?: string;
  isReleased: boolean;
  pendingRequest: { id: string; action: string; requestedBy: string } | null;
  canRequest: boolean;
  canEdit: boolean;
  canReview: boolean;
  history?: GradeRecordHistoryRow[];
};

export type RecordsFacetOption = { id: string; name: string; count: number };
export type RecordsAssessmentFacet = {
  id: string;
  componentId: string | null;
  examId: string | null;
  label: string;
  count: number;
};

export type RecordsFacets = {
  statusCounts: Record<string, number>;
  summary: { approved: number; rejected: number; submitted: number; released: number };
  teachers: RecordsFacetOption[];
  classrooms: RecordsFacetOption[];
  subjects: RecordsFacetOption[];
  assessments: RecordsAssessmentFacet[];
  periods: RecordsFacetOption[];
  schoolYears: Array<{ id: string; yearKey: string; label: string | null; status: string }>;
};

export type RecordsResponse = {
  mode: "record" | "batch";
  rows: GradeRecord[];
  /** Present when mode === "batch": one card per approved gradebook. */
  gradebooks?: GradebookCard[];
  total: number;
  page: number;
  limit: number;
  /** Identity student search hit its cap: the UI must say so (G3). */
  queryTruncated: boolean;
  facets: RecordsFacets;
};

export type GradebookCard = {
  batchId: string | null;
  key: string;
  assessmentTitle: string;
  classroom: { id: string; name: string };
  subject: { id: string; name: string };
  teacher: { id: string; name: string };
  approvedCount: number;
  studentCount: number;
  updatedAt: string | null;
  isReleased: boolean;
  pendingRequest: { id: string; action: string; requestedBy: string } | null;
  canRequest: boolean;
  tooLarge: boolean;
  selection: { batchId?: string; filter?: Record<string, unknown> };
  filters: {
    examId: string | null;
    examComponentId: string | null;
    classId: string | null;
    subjectId: string | null;
    teacherId: string | null;
  };
};

export type GradeChangeRequestStatus =
  | "PENDING_SECOND"
  | "APPLIED"
  | "CANCELLED"
  | "REJECTED_BY_SECOND"
  | "STALE"
  | "EXPIRED";

export type GradeChangeRequest = {
  id: string;
  schoolId: string;
  groupKey?: string;
  action: "RETURN" | "REJECT_APPROVED";
  status: GradeChangeRequestStatus;
  reason: string;
  requestedBy: string;
  confirmedBy: string | null;
  confirmedAt: string | null;
  appliedAt: string | null;
  expiresAt: string;
  createdAt: string;
  itemCount?: number;
  requester?: { id: string; name: string; role?: string | null };
  confirmer?: { id: string; name: string } | null;
  items?: Array<{
    id: string;
    gradeEntryId: string | null;
    fromStatus: string;
    fromScore: number | null;
    toStatus?: string;
    toScore: number | null;
  }>;
};

export type GradeChangeRequestsResponse = {
  requests: GradeChangeRequest[];
  total: number;
  page: number;
  limit: number;
  pendingCount: number;
  policy: { requireSecondGradeConfirm: boolean };
};

export type GradeChangeRequestDetailItem = {
  id: string;
  gradeEntryId: string | null;
  fromStatus: string;
  fromScore: number | null;
  toScore: number | null;
  fromUpdatedAt?: string | null;
  changed: boolean;
  current: {
    status: string;
    score: number | null;
    updatedAt: string;
    schoolYear?: { id: string; label: string } | null;
    student: { id: string; name: string };
    teacher?: { id: string; name: string };
    subject: { id: string; name: string };
  } | null;
};

export type GradeChangeRequestDetail = {
  request: GradeChangeRequest;
  items: GradeChangeRequestDetailItem[];
  changedCount: number;
  policy: { requireSecondGradeConfirm: boolean };
  canConfirm: boolean;
  confirmError: { code: string; message: string } | null;
  canCancel: boolean;
  canDecline: boolean;
  isRequester: boolean;
};

/** What a return action covers: explicit rows, the whole filter, or whole gradebooks. */
export type ReturnTarget =
  | { mode: "ids"; records: GradeRecord[] }
  | { mode: "filter"; filter: Record<string, unknown>; count: number; label?: string }
  | { mode: "batches"; batches: Array<{ id: string; label: string; count: number }> };

/* ---------------------------------------------------------------------------
 * Gradebook duplicates (Grade Review -> Duplicates)
 * ------------------------------------------------------------------------- */

export type DuplicateWarning =
  | "LAST_COPY"
  | "NEWEST"
  | "SIBLING_UNREVIEWED"
  | "SCOPE_RELEASED";

export type DuplicateBatchCard = {
  batchId: string;
  /** Set only when the copy is archived (deleted). */
  archiveId: string | null;
  isDeleted: boolean;
  isNewest: boolean;
  isSuggestedKeep: boolean;
  status: "SUBMITTED" | "ACCEPTED" | "REJECTED" | "MIXED";
  /** Per-entry status counts (the batch status column can be stale). */
  statusCounts: Record<string, number>;
  teacher: { id: string; name: string } | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  lastMarkUpdatedAt: string | null;
  gradeCount: number;
  studentCount: number;
  columnCount: number;
  averagePercent: number | null;
  internalDuplicateCells: number;
  isReleased: boolean;
  pendingRequest: { id: string; action: string; requestedBy: string } | null;
  overlapWithNewest: number;
  deletedAt: string | null;
  deletedBy: { id: string; name: string } | null;
  deleteReason: string | null;
  canDelete: boolean;
  canRestore: boolean;
  blockReason: "RELEASED" | "PENDING_REQUEST" | null;
  warnings: DuplicateWarning[];
  filters: {
    examId: string | null;
    examComponentId: string | null;
    classId: string | null;
    subjectId: string | null;
    teacherId: string | null;
  };
};

export type DuplicateGroup = {
  key: string;
  identity: {
    classId: string;
    className: string;
    subjectId: string | null;
    subjectName: string;
    subjectCode: string | null;
    assessmentKey: string | null;
    assessmentTitle: string;
    examId: string | null;
    examComponentId: string | null;
    periodId: string | null;
    periodLabel: string | null;
    schoolYearId: string | null;
    schoolYearLabel: string | null;
  };
  copies: number;
  activeCopies: number;
  deletedCopies: number;
  /** Null when the overlap scan was capped. */
  sharedCells: number | null;
  excessCopies: number | null;
  newestAt: string | null;
  suggestedKeepBatchId: string | null;
  batches: DuplicateBatchCard[];
};

export type DuplicatesResponse = {
  groups: DuplicateGroup[];
  total: number;
  page: number;
  limit: number;
  summary: {
    groups: number;
    copies: number;
    activeCopies: number;
    deletedCopies: number;
  };
  facets: {
    subjects: Array<{ id: string; name: string; count: number }>;
    classrooms: Array<{ id: string; name: string; count: number }>;
    teachers: Array<{ id: string; name: string; count: number }>;
    periods: Array<{ id: string; name: string; count: number }>;
    years: Array<{ id: string; label: string; status: string }>;
  } | null;
  truncated: boolean;
};

export type DuplicateDeleteResult = {
  archiveId: string;
  deletedMarks: number;
  deletedStudents: number;
  deletedColumns: number;
  statusCounts: Record<string, number>;
};

export type DuplicateRestoreResult = {
  batchId: string;
  restored: number;
  skipped: Array<{ entryId: string; reason: string }>;
};

export type DuplicateTone =
  | "submitted"
  | "accepted"
  | "rejected"
  | "mixed"
  | "released"
  | "deleted";

/** Strongest state first: deleted, released, then the mark statuses. */
export function duplicateStatusTone(card: DuplicateBatchCard): DuplicateTone {
  if (card.isDeleted) return "deleted";
  if (card.isReleased) return "released";
  const counts = card.statusCounts || {};
  const submitted = counts.SUBMITTED || 0;
  const accepted = (counts.ACCEPTED || 0) + (counts.RELEASED || 0);
  const rejected = counts.REJECTED || 0;
  const kinds = [submitted, accepted, rejected].filter((value) => value > 0).length;
  if (kinds > 1) return "mixed";
  if (submitted) return "submitted";
  if (rejected) return "rejected";
  if (accepted) return "accepted";
  return "mixed";
}

/** Warning codes in severity order (the component localizes them). */
export const DUPLICATE_WARNING_ORDER: DuplicateWarning[] = [
  "LAST_COPY",
  "SCOPE_RELEASED",
  "SIBLING_UNREVIEWED",
  "NEWEST",
];

export function orderedDuplicateWarnings(card: DuplicateBatchCard): DuplicateWarning[] {
  return DUPLICATE_WARNING_ORDER.filter((warning) =>
    (card.warnings || []).includes(warning)
  );
}

/** "Mathematics · Grade 7A · Mid-Term · 2025/2026" */
export function describeDuplicateGroup(group: DuplicateGroup): string {
  return [
    group.identity.subjectName,
    group.identity.className,
    group.identity.assessmentTitle,
    group.identity.schoolYearLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A student's dispute over a finalized online-exam score (F-03). */
export type ScoreAppeal = {
  id: string;
  schoolId: string;
  examId: string;
  attemptId: string;
  studentId: string;
  reason: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "WITHDRAWN" | string;
  decisionNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  rescaledAt?: string | null;
  createdAt: string;
  updatedAt: string;
  studentName?: string;
  examTitle?: string;
};
