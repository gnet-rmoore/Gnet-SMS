import { z } from "zod";
import { VIOLATION_TYPES } from "../lib/onlineExamKiosk";

/**
 * A grade is either a finite, non-negative number or an explicit blank.
 * Empty strings and nulls must stay blank: `z.coerce.number()` would turn
 * both into 0 and silently record a zero instead of clearing the cell.
 */
const gradeValueSchema = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : value),
  z.union([z.coerce.number().finite().nonnegative(), z.null()])
);

/** Only the two statuses a teacher may write directly; review is a separate endpoint. */
const gradeWriteStatusSchema = z.enum(["DRAFT", "SUBMITTED"]);

/** Ported from src/server/validation/schemas.ts (exam grade subset only). */
export const gradeEntryUpsertSchema = z.object({
  studentId: z.string().min(1),
  grade: gradeValueSchema,
  status: gradeWriteStatusSchema,
  classId: z.string().min(1),
  subjectId: z.string().min(1),
  examComponentId: z.string().optional().nullable(),
  structureColumnId: z.string().min(1).optional().nullable(),
  isIncomplete: z.boolean().optional(),
  incompleteNote: z.string().max(500).nullable().optional(),
});

export const gradeEntryBulkSchema = z.object({
  classId: z.string().min(1),
  subjectId: z.string().min(1),
  status: gradeWriteStatusSchema,
  examComponentId: z.string().optional().nullable(),
  structureColumnId: z.string().min(1).optional().nullable(),
  entries: z
    .array(
      z.object({
        studentId: z.string().min(1),
        grade: gradeValueSchema,
      })
    )
    .min(1)
    .max(500),
});

/** Bulk approve/reject from the Grade Review queue; bounded (R-11). */
export const gradeReviewBatchSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(500),
    status: z.enum(["ACCEPTED", "REJECTED"]),
    feedback: z.string().max(5000).nullable().optional(),
  })
  .refine((value) => value.status !== "REJECTED" || Boolean((value.feedback || "").trim()), {
    message: "Feedback is required when rejecting grades",
    path: ["feedback"],
  });

export const componentGradeBulkSchema = z.object({  classId: z.string().min(1),
  subjectId: z.string().min(1),
  examComponentId: z.string().min(1),
  periodId: z.string().min(1).optional(),
  status: gradeWriteStatusSchema,
  entries: z
    .array(
      z.object({
        studentId: z.string().min(1),
        grade: gradeValueSchema,
        structureColumnId: z.string().min(1).optional().nullable(),
        isIncomplete: z.boolean().optional(),
        incompleteNote: z.string().max(500).nullable().optional(),
      })
    )
    .min(1)
    .max(2000),
});

/** Query for the structure-driven gradebook reads (class + assessment). */
export const gradebookScopeQuerySchema = z.object({
  classId: z.string().min(1),
  examComponentId: z.string().min(1),
  subjectId: z.string().min(1).optional(),
  periodId: z.string().min(1).optional(),
});

/**
 * Grade records listing (staff view across every status). `status` is a
 * comma list validated against the known statuses in the service so the
 * published enum stays in one place.
 */
export const gradeRecordsQuerySchema = z.object({
  status: z.string().max(120).optional(),
  teacherId: z.string().min(1).optional(),
  classId: z.string().min(1).optional(),
  subjectId: z.string().min(1).optional(),
  periodId: z.string().min(1).optional(),
  examComponentId: z.string().min(1).optional(),
  examId: z.string().min(1).optional(),
  studentId: z.string().min(1).optional(),
  submissionBatchId: z.string().min(1).optional(),
  schoolYearId: z.string().min(1).optional(),
  released: z.enum(["0", "1"]).optional(),
  q: z.string().trim().max(120).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  unbatched: z.enum(["0", "1"]).optional(),
  groupBy: z.enum(["record", "batch"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Staff return (or un-approve) of already-approved grades. */
export const gradeChangeRequestCreateSchema = z
  .object({
    action: z.enum(["RETURN", "REJECT_APPROVED"]),
    reason: z.string().trim().min(10).max(2000),
    /** Explicit ids ... */
    items: z
      .array(z.object({ gradeEntryId: z.string().min(1) }))
      .min(1)
      .max(500)
      .optional(),
    /** ... or a server-side selection: the server resolves and caps it (C4). */
    filter: gradeRecordsQuerySchema.omit({ page: true, limit: true, groupBy: true }).optional(),
    /** ... or whole gradebooks: every approved entry of these submission batches. */
    submissionBatchIds: z.array(z.string().min(1)).min(1).max(50).optional(),
    /** Idempotency key so a retried bulk create does not duplicate the request. */
    groupKey: z.string().trim().min(1).max(120).optional(),
  })
  .refine(
    (value) =>
      (value.items?.length ?? 0) > 0 ||
      Object.keys(value.filter || {}).length > 0 ||
      (value.submissionBatchIds?.length ?? 0) > 0,
    {
      message: "Select grade records to return",
      path: ["items"],
    }
  );

export const gradeChangeRequestDecisionSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});

/** Requests list: view is an enum so an unknown value cannot widen the query. */
export const gradeChangeRequestListQuerySchema = z.object({
  view: z.enum(["mine", "awaiting", "history"]).optional(),
  status: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/** Direct, audited edit of an approved score (no second staff, see D1). */
export const gradeScoreOverrideSchema = z.object({
  score: z.coerce.number().finite().nonnegative(),
  reason: z.string().trim().min(10).max(2000),
});

/** Release is an explicit boolean toggle; never trust a truthy string. */
export const releaseGradesSchema = z.object({
  isGradesReleased: z.boolean(),
  /** Allow releasing approved grades while other marks are still under review. */
  force: z.boolean().optional(),
  scopeType: z.enum(["EXAM", "COMPONENT", "PERIOD"]).optional(),
  scopeId: z.string().min(1).optional(),
  excludeStudentIds: z.array(z.string().min(1)).max(5000).optional(),
  reason: z.string().max(2000).optional(),
  includeComponent: z.boolean().optional(),
});

export const gradeReleaseSchema = z.object({
  scopeType: z.enum(["EXAM", "COMPONENT", "PERIOD"]).optional(),
  scopeId: z.string().min(1).optional(),
  classId: z.string().min(1).nullable().optional(),
  subjectId: z.string().min(1).nullable().optional(),
  force: z.boolean().optional(),
  excludeStudentIds: z.array(z.string().min(1)).max(5000).optional(),
  reason: z.string().max(2000).optional(),
  includeComponent: z.boolean().optional(),
});

export const gradeReleaseRevokeSchema = z.object({
  releaseId: z.string().min(1),
  reason: z.string().max(2000).optional(),
});

export const gradeImportRowsSchema = z.object({
  classId: z.string().min(1),
  gradingClassroomId: z.string().min(1),
  subjectId: z.string().min(1),
  sourceFileName: z.string().max(200).default("grades-import.xlsx"),
  academicYearId: z.string().max(80).optional(),
  periodId: z.string().max(80).optional(),
  stream: z.string().max(20).optional(),
  rows: z
    .array(
      z.object({
        studentId: z.string().min(1),
        studentName: z.string().max(200).optional().nullable(),
        studentNumber: z.string().max(80).optional().nullable(),
        subjectId: z.string().min(1),
        subjectName: z.string().max(200).optional().nullable(),
        gradingClassroomId: z.string().min(1),
        assessmentId: z.string().min(1),
        assessmentLabel: z.string().max(200).optional().nullable(),
        structureColumnId: z.string().min(1),
        stream: z.string().max(20).optional().nullable(),
        columnCode: z.string().max(80).optional().nullable(),
        columnLabel: z.string().max(200).optional().nullable(),
        grade: z.union([z.string().max(50), z.number(), z.null()]).optional(),
        isIncomplete: z.boolean().optional(),
        incompleteNote: z.string().max(500).optional().nullable(),
        notes: z.string().max(500).optional().nullable(),
        __sourceRow: z.coerce.number().int().positive().optional().nullable(),
      })
    )
    .min(1)
    .max(5000),
});

export const onlineExamKioskConfigSchema = z.object({
  requireFullscreen: z.boolean().optional(),
  requireScreenShare: z.boolean().optional(),
  maxViolations: z.coerce.number().int().min(0).max(50).optional(),
  warnAt: z.coerce.number().int().min(0).max(50).optional(),
  blockedEvents: z.array(z.enum(VIOLATION_TYPES)).max(20).optional(),
  allowReconnect: z.boolean().optional(),
});

export const onlineExamRetakePolicyBaseSchema = z.object({
  maxRetakes: z.coerce.number().int().min(0).max(10).optional(),
  waitingPeriodHours: z.coerce.number().int().min(0).max(168).optional(),
  scoreRetention: z.enum(["best", "last", "average"]).optional(),
});

export const onlineExamRetakePolicySchema = onlineExamRetakePolicyBaseSchema.refine((data) => {
  // If retake policy is provided (any field), maxRetakes must be > 0
  const hasPolicy = data.maxRetakes != null || data.waitingPeriodHours != null || data.scoreRetention != null;
  if (hasPolicy && (data.maxRetakes == null || data.maxRetakes <= 0)) {
    return false;
  }
  return true;
}, {
  message: "maxRetakes must be greater than 0 when retake policy is enabled",
  path: ["maxRetakes"],
});

export const onlineExamConfigSchema = z.object({
  isOnline: z.boolean().optional(),
  duration: z.coerce.number().int().min(1).max(600).optional(),
  maxViolations: z.coerce.number().int().min(0).max(50).optional(),
  showResultsImmediately: z.boolean().optional(),
  instructions: z.string().max(20000).nullable().optional(),
  classId: z.string().nullable().optional(),
  subjectId: z.string().nullable().optional(),
  paperDueAt: z.coerce.date().nullable().optional(),
  proctorLevel: z.enum(["OFF", "MONITOR", "SCREEN_VIEW"]).optional(),
  kioskConfig: onlineExamKioskConfigSchema.nullable().optional(),
  retakePolicy: onlineExamRetakePolicyBaseSchema.nullable().optional(),
  autoPostGrades: z.boolean().optional(),
  /// EP-11: admin override of an approved paper's integrity settings.
  overrideReason: z.string().max(2000).optional(),
  baseContentVersion: z.coerce.number().int().positive().optional(),
});

export const onlineQuestionSchema = z.object({
  type: z.enum(["MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK", "ESSAY"]),
  prompt: z.string().min(1).max(120000),
  points: z.coerce.number().positive().max(100),
  correctAnswer: z.string().max(2000).optional().nullable(),
  correctBoolean: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  choices: z
    .array(
      z.object({
        label: z.string().max(4).optional(),
        text: z.string().min(1).max(40000),
        isCorrect: z.boolean(),
      })
    )
    .optional(),
});

const examScheduleBaseSchema = z.object({
  classId: z.string().nullable().optional(),
  room: z.string().max(120).nullable().optional(),
  session: z.string().max(120).nullable().optional(),
  invigilatorId: z.string().nullable().optional(),
  venueIds: z.array(z.string().min(1)).max(20).optional(),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  note: z.string().max(1000).nullable().optional(),
  overrides: z
    .array(
      z.object({
        code: z.string().min(1).max(80),
        reason: z.string().trim().min(10).max(500),
      })
    )
    .max(20)
    .optional(),
});

export const examScheduleCreateSchema = examScheduleBaseSchema;

export const examScheduleUpdateSchema = examScheduleBaseSchema.partial();

export const examScheduleConflictPreviewSchema = examScheduleBaseSchema.extend({
  ignoreScheduleId: z.string().uuid().optional(),
  proctors: z
    .array(
      z.object({
        userId: z.string().min(1),
        role: z.string().max(40).optional(),
      })
    )
    .max(50)
    .optional(),
});

export const subjectClassScopeBatchSchema = z.object({
  assignments: z
    .array(
      z.object({
        subjectId: z.string().min(1),
        classroomId: z.string().min(1),
        classGroupId: z.string().min(1).optional(),
        scope: z.enum(["ALL", "ARTS", "SCIENCE"]),
        source: z.string().max(40).optional(),
        allowAllStudents: z.boolean().optional(),
        // Nullable on purpose: the DB column is nullable and older clients
        // send null when a row has no exception.
        exceptionReason: z.string().trim().max(500).nullish(),
      })
    )
    .min(1)
    .max(200),
}).superRefine((value, ctx) => {
  for (const item of value.assignments) {
    if (item.allowAllStudents && item.scope === "ALL") {
      ctx.addIssue({
        code: "custom",
        message: "An all-students exception requires an Arts or Science scope",
        path: ["assignments"],
      });
    }
    if (item.allowAllStudents && !item.exceptionReason?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "A reason is required for an all-students exception",
        path: ["assignments"],
      });
    }
  }
});

export const examVenueCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  capacity: z.coerce.number().int().min(1).max(10000),
});

export const examVenueUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  capacity: z.coerce.number().int().min(1).max(10000).optional(),
  isActive: z.boolean().optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: "At least one venue field is required",
});

export const examAdmitCardRevokeSchema = z.object({
  allocationIds: z.array(z.string().min(1)).max(500).optional(),
  all: z.boolean().optional(),
  /** Checked-in students are protected unless this is explicitly set (S-09). */
  includeCheckedIn: z.boolean().optional(),
  reason: z.string().trim().min(3).max(500),
}).refine((data) => data.all === true || Boolean(data.allocationIds?.length), {
  message: "Select card allocations or choose all cards",
});

export const examProctorRoles = ["INVIGILATOR", "LEAD", "IT_SUPPORT"] as const;

export const examScheduleProctorsSchema = z.object({
  proctors: z
    .array(
      z.object({
        userId: z.string().uuid(),
        role: z.enum(examProctorRoles).default("INVIGILATOR"),
      })
    )
    .max(50),
  overrides: z
    .array(
      z.object({
        code: z.string().min(1).max(80),
        reason: z.string().trim().min(10).max(500),
      })
    )
    .max(20)
    .optional(),
});

const autoScheduleResourcesSchema = z.object({
  classId: z.string().min(1),
  venueIds: z.array(z.string().min(1)).max(20).default([]),
  proctors: z
    .array(
      z.object({
        userId: z.string().uuid(),
        role: z.enum(examProctorRoles).default("INVIGILATOR"),
      })
    )
    .max(50)
    .default([]),
});

export const examAutoScheduleProposalSchema = autoScheduleResourcesSchema.extend({
  rangeStart: z.coerce.date(),
  rangeEnd: z.coerce.date(),
  durationMinutes: z.coerce.number().int().min(1).max(600),
});

export const examAutoScheduleApplySchema = z.object({
  proposals: z
    .array(
      autoScheduleResourcesSchema.extend({
        startAt: z.coerce.date(),
        endAt: z.coerce.date(),
      })
    )
    .min(1)
    .max(50),
  overrides: z
    .array(z.object({ code: z.string().min(1), reason: z.string().max(1000) }))
    .max(50)
    .optional(),
});

export const sittingCorrectionRequestSchema = z.object({
  reason: z.string().trim().min(10).max(1000),
  errorCode: z.string().max(80).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const onlineExamQuestionsSchema = z.object({
  questions: z.array(onlineQuestionSchema).max(200),
  /// Paper optimistic-lock token (EP-07); stale -> 409 PAPER_CONTENT_CHANGED.
  baseContentVersion: z.coerce.number().int().positive().optional(),
  /// Admin override after attempts exist: archives the old questions (EP-04).
  force: z.boolean().optional(),
  reason: z.string().max(2000).optional(),
});

/** Spreadsheet question import: rows are client-parsed; the server validates. */
export const questionImportRowsSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).max(500),
  sourceFileName: z.string().max(255).optional(),
  baseContentVersion: z.coerce.number().int().positive().optional(),
  force: z.boolean().optional(),
  reason: z.string().max(2000).optional(),
});

export const onlineExamAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedChoiceId: z.string().nullable().optional(),
        textAnswer: z.string().max(10000).nullable().optional(),
      })
    )
    .min(1)
    .max(100),
});

/** Staff preview scoring accepts any subset of answers (including none). */
export const onlineExamPreviewScoreSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedChoiceId: z.string().nullable().optional(),
        textAnswer: z.string().max(10000).nullable().optional(),
      })
    )
    .max(100)
    .optional(),
});

export const onlineExamViolationSchema = z.object({
  type: z.enum(VIOLATION_TYPES),
  detail: z.string().max(500).optional().nullable(),
});

export const proctorWarnSchema = z.object({
  message: z.string().max(300).optional(),
});

export const proctorFlagSchema = z.object({
  flagged: z.boolean(),
  note: z.string().max(300).optional().nullable(),
});

export const proctorExtendSchema = z.object({
  extraMinutes: z.coerce.number().int().min(1).max(180),
  /** A-22: reason persisted on ExamAttemptActionAudit for time extensions. */
  reason: z.string().trim().max(1000).optional(),
});

export const onlineExamPushGradebookSchema = z.object({
  attemptId: z.string().optional(),
  pushAll: z.boolean().optional(),
  /** Preview only — compute the outcome without writing to the gradebook. */
  dryRun: z.boolean().optional(),
  /** Overwrite human-entered grades (bulk push). */
  force: z.boolean().optional(),
}).refine((data) => (data.attemptId ? 1 : 0) + (data.pushAll ? 1 : 0) === 1, {
  message: "Exactly one of attemptId or pushAll must be provided",
  path: ["attemptId"],
});

/** Manual essay marking. `pointsAwarded: null` resets the answer to pending. */
export const essayGradeSchema = z.object({
  pointsAwarded: z.coerce.number().min(0).nullable(),
  /** A-23: required for changing an existing mark. */
  reason: z.string().trim().max(1000).optional(),
});

/** Proctor asks for a second-proctor-approved reopen with a point penalty. */
export const attemptResetRequestSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  penaltyPoints: z.coerce.number().min(0).max(1000).optional(),
  extraMinutes: z.coerce.number().int().min(1).max(180).optional(),
});

/** Second proctor approves or rejects the reopen. */
export const attemptResetDecisionSchema = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(500).optional(),
  extraMinutes: z.coerce.number().int().min(1).max(180).optional(),
});

/** Proctor screen-frame upload request/confirmation (Phase 3). */
export const screenFrameSchema = z.object({
  mimeType: z.string().max(80).optional(),
  byteSize: z.coerce.number().int().min(0).optional(),
});

export const examPaperClaimSchema = z.object({
  classId: z.string().trim().min(1).max(100).optional(),
  subjectId: z.string().trim().min(1).max(100).optional(),
});

export const examPaperDraftSchema = z.object({
  classId: z.string().trim().min(1).max(100).optional(),
  subjectId: z.string().trim().min(1).max(100).optional(),
  deliveryMode: z.enum(["ONLINE", "OFFLINE", "HYBRID"]).optional(),
  instructions: z.string().max(20000).nullable().optional(),
  maxViolations: z.coerce.number().int().min(0).max(50).optional(),
  /// Optimistic-lock token returned by GET /paper; stale -> 409 PAPER_CONTENT_CHANGED.
  baseContentVersion: z.coerce.number().int().positive().optional(),
});

export const examPaperPresignSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.literal("application/pdf"),
});

export const examPaperConfirmPdfSchema = z.object({
  storageKey: z.string().min(1),
  fileUrl: z.string().min(1).optional(),
  fileName: z.string().min(1).max(200),
  baseContentVersion: z.coerce.number().int().positive().optional(),
});

export const examPaperReviewSchema = z.object({
  action: z.enum(["APPROVE", "RETURN"]),
  feedback: z.string().max(5000).optional().nullable(),
  deliveryMode: z.enum(["ONLINE", "OFFLINE", "HYBRID"]).optional(),
  duration: z.coerce.number().int().min(1).max(600).optional(),
});

export const examPaperDuplicateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});

export const examPaperRosterSchema = z.object({
  entries: z
    .array(
      z.object({
        studentId: z.string().min(1),
        leg: z.enum(["ONLINE", "OFFLINE"]),
      })
    )
    .max(2000),
  baseContentVersion: z.coerce.number().int().positive().optional(),
});

export const examPaperRestoreSchema = z.object({
  baseContentVersion: z.coerce.number().int().positive().optional(),
  /// Admin override after attempts exist: archives the old questions (EP-04).
  force: z.boolean().optional(),
  reason: z.string().max(2000).optional(),
});

/** Withdraw (SUBMITTED -> DRAFT) and reopen (APPROVED -> RETURNED). */
export const examPaperLifecycleSchema = z.object({
  reason: z.string().max(2000).optional(),
  force: z.boolean().optional(),
  baseContentVersion: z.coerce.number().int().positive().optional(),
});

export const securityPolicySchema = z.object({
  passwordMinLength: z.coerce.number().int().min(6).max(32),
  requireStrongPassword: z.boolean(),
  sessionIdleMinutes: z.coerce.number().int().min(0).max(10080), // max 7 days
  forcePasswordChangeDays: z.coerce.number().int().min(0).max(365),
  mfaMode: z.enum(["OFF", "OPTIONAL", "REQUIRED"]),
  mfaRequiredRoles: z.array(z.string()).optional(),
  allowSmsMfa: z.boolean(),
});

// ---------------------------------------------------------------------------
// Question bank (reusable school questions)
// ---------------------------------------------------------------------------

/** Subject/grade tagging + sharing visibility shared by all bank writes. */
const questionBankTaxonomySchema = z.object({
  subjectId: z.string().nullable().optional(),
  gradeLevelId: z.string().nullable().optional(),
  topic: z.string().max(200).nullable().optional(),
  tags: z.union([z.string().max(2000), z.array(z.string().max(40)).max(20)]).optional(),
  difficulty: z.coerce.number().int().min(1).max(5).nullable().optional(),
  mediaUrl: z.string().max(2000).nullable().optional(),
  visibility: z.enum(["PRIVATE", "SHARED"]).optional(),
});

export const questionBankCreateSchema = questionBankTaxonomySchema.extend({
  questions: z.array(onlineQuestionSchema).min(1).max(200),
});

export const questionBankUpdateSchema = questionBankTaxonomySchema.extend({
  question: onlineQuestionSchema,
});

/** Copy questions from an exam into the bank (copy-on-insert source). */
export const questionBankSaveFromExamSchema = questionBankTaxonomySchema.extend({
  questionIds: z.array(z.string().min(1)).max(200).optional(),
  confirmSharedAnswerKeys: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Transcripts (registrar prepares ? principal/VPI/VPA approves)
// ---------------------------------------------------------------------------

export const transcriptPrepareSchema = z.object({
  studentId: z.string().min(1),
  templateKey: z.enum(["classic", "modern", "executive"]).optional().nullable(),
  academicYear: z.string().max(20).optional().nullable(),
  gradeLevel: z.string().max(100).optional().nullable(),
});

export const transcriptReviewSchema = z.object({
  comment: z.string().max(2000).optional().nullable(),
});

// ---------------------------------------------------------------------------
// Gradebook duplicates (Grade Review -> Duplicates)
// ---------------------------------------------------------------------------

export const gradebookDuplicateListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  q: z.string().trim().max(120).optional(),
  classId: z.string().min(1).optional(),
  subjectId: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  periodId: z.string().min(1).optional(),
  /** AcademicYear id or "ALL" (every year). */
  schoolYearId: z.string().min(1).max(60).optional(),
  includeDeleted: z.enum(["0", "1"]).optional(),
  onlyUnresolved: z.enum(["0", "1"]).optional(),
  includeSummary: z.enum(["0", "1"]).optional(),
  includeFacets: z.enum(["0", "1"]).optional(),
});

export const gradebookDeleteSchema = z.object({
  reason: z.string().trim().min(10).max(500),
});

export const gradebookRestoreSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
