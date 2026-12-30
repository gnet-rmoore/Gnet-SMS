import express from "express";
import { authenticate, authenticateInternal, requireTenant, requireRoles, requireResourceTenant, requireSchoolMembership } from "../middleware/auth";
import { validateBody, validateQuery } from "../middleware/validate";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { examController } from "../controllers/examController";
import { gradeReviewReportController } from "../controllers/gradeReviewReportController";
import { documentRosterController } from "../controllers/documentRosterController";
import { documentBundleAuditController } from "../controllers/documentBundleAuditController";
import { gradebookScopeController } from "../controllers/gradebookScopeController";
import { requireExamCapability } from "../middleware/examAccess";
import { examRateLimit } from "../middleware/examRateLimit";
import { SCHOOL_EXAM_CREATE_ROLES } from "../lib/examAuthorScope";
import { EXAM_ROLES } from "../lib/examRoles";
import { GRADE_IMPORT_ROLES as DOMAIN_GRADE_IMPORT_ROLES } from "../domain/gradeImport";
import {
  gradeEntryUpsertSchema,
  gradeEntryBulkSchema,
  componentGradeBulkSchema,
  gradebookScopeQuerySchema,
  gradeImportRowsSchema,
  examScheduleCreateSchema,
  examScheduleUpdateSchema,
  examScheduleConflictPreviewSchema,
  examScheduleProctorsSchema,
  examVenueCreateSchema,
  examVenueUpdateSchema,
  examAdmitCardRevokeSchema,
  examAutoScheduleProposalSchema,
  examAutoScheduleApplySchema,
  releaseGradesSchema,
  gradeReleaseSchema,
  gradeReleaseRevokeSchema,
  gradeReviewBatchSchema,
} from "../validation/schemas";

/** Same paths as monolith src/server/routes/examRoutes.ts. */
const router = express.Router();

const EXAM_READ_ROLES = EXAM_ROLES.examRead;
const EXAM_WRITE_ROLES = EXAM_ROLES.examWrite;
/** VPA is a full reviewer alongside VPI (D2). */
const EXAM_ADMIN_ROLES = EXAM_ROLES.examAdmin;
/** Exam sitting schedules are managed by school leadership only — not teachers. */
const SCHEDULE_WRITE_ROLES = EXAM_ROLES.scheduleWrite;
const SCHEDULE_READ_ROLES = EXAM_ROLES.scheduleRead;
const ADMISSION_MANAGE_ROLES = EXAM_ROLES.admissionManage;
const ADMISSION_MANAGE_CAPABILITY = "action.exam_admission.manage";
const EXAM_VENUE_MANAGE_ROLES = EXAM_ROLES.venueManage;
const EXAM_VENUE_MANAGE_CAPABILITY = "action.exam_venues.manage";
const GRADE_IMPORT_ROLES = [...DOMAIN_GRADE_IMPORT_ROLES];

router.get(
  "/api/students/:studentId/grades",
  authenticate,
  requireSchoolMembership,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "TEACHER", "STUDENT", "PARENT", "REGISTRAR"]),
  examController.getStudentGrades
);

router.get(
  "/api/schools/:schoolId/grades/pending",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  examController.getPendingGrades
);

router.get(
  "/api/schools/:schoolId/grades/my-submissions",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "TEACHER"]),
  examController.getTeacherGradeSubmissions
);

router.post(
  "/api/schools/:schoolId/grades/review-batch",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  validateBody(gradeReviewBatchSchema),
  examController.bulkReviewGradeEntries
);

// F-03: score appeals. Students file for their own attempt; reviewers decide.
router.post(
  "/api/exam-attempts/:attemptId/score-appeal",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  examController.createScoreAppeal
);

router.get(
  "/api/schools/:schoolId/exam-score-appeals",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  examController.listScoreAppeals
);

router.post(
  "/api/schools/:schoolId/exam-score-appeals/:id/decision",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  examController.decideScoreAppeal
);

// Grade Review → Reports. Keep `export` before `:section`.
router.get(
  "/api/schools/:schoolId/grade-review/reports/export",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  gradeReviewReportController.exportReport
);

router.get(
  "/api/schools/:schoolId/grade-review/reports/:section",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  gradeReviewReportController.getReport
);

router.get(
  "/api/exams/:examId/classes/:classId/document-roster",
  authenticate,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "REGISTRAR", "TEACHER"]),
  requireResourceTenant(resourceLoaders.exam),
  documentRosterController.getRoster
);

// Assessment-scoped structure: usage preview + grade migration.
router.post(
  "/api/schools/:schoolId/gradebook/column-scope/preview",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "IT_ADMIN", "PRINCIPAL", "VPI", "VPA"]),
  gradebookScopeController.preview
);

router.post(
  "/api/schools/:schoolId/gradebook/column-scope/migrate",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "IT_ADMIN"]),
  gradebookScopeController.migrate
);

router.post(
  "/api/internal/schools/:schoolId/gradebook/scope-removal-preview",
  authenticateInternal,
  gradebookScopeController.internalPreview
);

router.post(
  "/api/internal/schools/:schoolId/gradebook/column-scope/migrate",
  authenticateInternal,
  gradebookScopeController.migrate
);

router.post(
  "/api/schools/:schoolId/document-bundles",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "REGISTRAR", "TEACHER"]),
  documentBundleAuditController.log
);

router.get(
  "/api/schools/:schoolId/document-bundles",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "REGISTRAR"]),
  documentBundleAuditController.list
);

router.get(
  "/api/schools/:schoolId/exams",
  authenticate,
  requireTenant,
  requireRoles(EXAM_READ_ROLES),
  examController.getExams
);

router.post(
  "/api/schools/:schoolId/exams",
  authenticate,
  requireTenant,
  requireRoles(SCHOOL_EXAM_CREATE_ROLES),
  examController.createExam
);

router.get(
  "/api/exams/:id",
  authenticate,
  requireRoles(EXAM_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.getExamById
);

router.put(
  "/api/exams/:id",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.updateExam
);

router.delete(
  "/api/exams/:id",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.deleteExam
);

router.get(
  "/api/schools/:schoolId/exam-schedules",
  authenticate,
  requireTenant,
  requireRoles(SCHEDULE_READ_ROLES),
  examController.listSchoolExamSchedules
);

router.get(
  "/api/schools/:schoolId/exam-venues",
  authenticate,
  requireTenant,
  requireRoles(SCHEDULE_READ_ROLES),
  examController.listExamVenues
);

router.post(
  "/api/schools/:schoolId/exam-venues",
  authenticate,
  requireTenant,
  requireRoles(EXAM_VENUE_MANAGE_ROLES),
  requireExamCapability(EXAM_VENUE_MANAGE_CAPABILITY, EXAM_VENUE_MANAGE_ROLES),
  validateBody(examVenueCreateSchema),
  examController.createExamVenue
);

router.patch(
  "/api/schools/:schoolId/exam-venues/:venueId",
  authenticate,
  requireTenant,
  requireRoles(EXAM_VENUE_MANAGE_ROLES),
  requireExamCapability(EXAM_VENUE_MANAGE_CAPABILITY, EXAM_VENUE_MANAGE_ROLES),
  validateBody(examVenueUpdateSchema),
  examController.updateExamVenue
);

router.get(
  "/api/exams/:id/schedule",
  authenticate,
  requireRoles(EXAM_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.listExamSchedules
);

router.post(
  "/api/exams/:id/schedule",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(examScheduleCreateSchema),
  examController.createExamSchedule
);

router.post(
  "/api/exams/:id/schedule/conflicts",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(examScheduleConflictPreviewSchema),
  examController.previewExamScheduleConflicts
);

router.post(
  "/api/exams/:id/schedule/auto-proposal",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(examAutoScheduleProposalSchema),
  examController.proposeAutoExamSchedule
);

router.post(
  "/api/exams/:id/schedule/auto-apply",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(examAutoScheduleApplySchema),
  examController.applyAutoExamSchedule
);

router.patch(
  "/api/exam-schedules/:scheduleId",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  validateBody(examScheduleUpdateSchema),
  examController.updateExamSchedule
);

router.delete(
  "/api/exam-schedules/:scheduleId",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  examController.deleteExamSchedule
);

router.get(
  "/api/exam-schedules/:scheduleId/proctors",
  authenticate,
  requireRoles(SCHEDULE_READ_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  examController.listExamScheduleProctors
);

router.put(
  "/api/exam-schedules/:scheduleId/proctors",
  authenticate,
  requireRoles(SCHEDULE_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  validateBody(examScheduleProctorsSchema),
  examController.setExamScheduleProctors
);

router.get(
  "/api/exam-schedules/:scheduleId/seats",
  authenticate,
  requireRoles(SCHEDULE_READ_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  examController.listExamScheduleSeats
);

router.post(
  "/api/exam-schedules/:scheduleId/seats/preview",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  examController.previewExamScheduleSeats
);

router.post(
  "/api/exam-schedules/:scheduleId/seats/generate",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  examController.generateExamScheduleSeats
);

router.post(
  "/api/exam-schedules/:scheduleId/admit-cards/issue",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  examController.issueExamAdmitCards
);

router.post(
  "/api/exam-schedules/:scheduleId/admit-cards/revoke",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  validateBody(examAdmitCardRevokeSchema),
  examController.revokeExamAdmitCards
);

router.post(
  "/api/exam-schedules/:scheduleId/admit-cards/send",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examSchedule),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  examController.sendExamAdmitCards
);

router.get(
  "/api/exam-admit-cards/:code/verify",
  authenticate,
  requireRoles(SCHEDULE_READ_ROLES),
  requireResourceTenant(resourceLoaders.examAdmitCard),
  async (req, res, next) => {
    const enabled = process.env.EXAM_RATE_LIMIT_ENABLED !== "false";
    if (!enabled) return next();
    const key = `admit-verify:${(req as any).user?.id || req.ip}`;
    // F-04: verification is a bearer-code lookup, so fail closed when Redis
    // is configured but unavailable (same posture as check-in).
    const limit = await examRateLimit(key, 60, 60, { failClosed: true });
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfter));
      return res.status(429).json({
        error: "Too many requests. Wait a moment and try again.",
        code: "RATE_LIMITED",
        retryAfter: limit.retryAfter,
      });
    }
    next();
  },
  examController.verifyExamAdmitCard
);

router.post(
  "/api/exam-admit-cards/:code/check-in",
  authenticate,
  requireRoles(ADMISSION_MANAGE_ROLES),
  requireResourceTenant(resourceLoaders.examAdmitCard),
  requireExamCapability(ADMISSION_MANAGE_CAPABILITY, ADMISSION_MANAGE_ROLES),
  async (req, res, next) => {
    const enabled = process.env.EXAM_RATE_LIMIT_ENABLED !== "false";
    if (!enabled) return next();
    const key = `admit-checkin:${(req as any).user?.id || req.ip}`;
    // Check-in is a write: fail closed when the limiter itself is broken.
    const limit = await examRateLimit(key, 20, 60, { failClosed: true });
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfter));
      return res.status(429).json({
        error: "Too many check-in attempts. Wait a moment and try again.",
        code: "RATE_LIMITED",
        retryAfter: limit.retryAfter,
      });
    }
    next();
  },
  examController.checkInExamAdmitCard
);

router.get(
  "/api/students/:studentId/exam-admit-cards",
  authenticate,
  // Cross-school parent links are allowed, with assertParentLinked in service.
  requireSchoolMembership,
  requireRoles([
    "STUDENT",
    "PARENT",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "VPI",
    "VPA",
    "SUPER_ADMIN",
  ]),
  examController.listStudentAdmitCards
);

router.get(
  "/api/exams/:id/teacher-classrooms",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.getTeacherClassrooms
);

router.get(
  "/api/exams/:id/submissions-summary",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.getSubmissionsSummary
);

router.get(
  "/api/exams/:id/grades",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.getExamGrades
);

router.post(
  "/api/exams/:id/grades",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(gradeEntryUpsertSchema),
  examController.upsertGradeEntry
);

router.post(
  "/api/exams/:id/grades/bulk",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(gradeEntryBulkSchema),
  examController.bulkUpsertGradeEntries
);

router.get(
  "/api/schools/:schoolId/gradebook/component-grades",
  authenticate,
  requireTenant,
  requireRoles(EXAM_WRITE_ROLES),
  validateQuery(gradebookScopeQuerySchema),
  examController.getComponentGrades
);

router.get(
  "/api/schools/:schoolId/gradebook/assessment-grades",
  authenticate,
  requireTenant,
  requireRoles(EXAM_WRITE_ROLES),
  validateQuery(gradebookScopeQuerySchema),
  examController.getAssessmentGrades
);

router.get(
  "/api/schools/:schoolId/gradebook/import/template",
  authenticate,
  requireTenant,
  requireRoles(GRADE_IMPORT_ROLES),
  examController.getGradeImportTemplate
);

router.post(
  "/api/schools/:schoolId/gradebook/import/preview",
  authenticate,
  requireTenant,
  requireRoles(GRADE_IMPORT_ROLES),
  validateBody(gradeImportRowsSchema),
  examController.previewGradeImport
);

router.post(
  "/api/schools/:schoolId/gradebook/import",
  authenticate,
  requireTenant,
  requireRoles(GRADE_IMPORT_ROLES),
  validateBody(gradeImportRowsSchema),
  examController.commitGradeImport
);

router.post(
  "/api/schools/:schoolId/gradebook/sync-structure-template",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "IT_ADMIN"]),
  examController.syncGradebookStructureTemplate
);

router.get(
  "/api/schools/:schoolId/gradebook/column-usage",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "IT_ADMIN"]),
  examController.getStructureColumnUsage
);

router.post(
  "/api/schools/:schoolId/gradebook/column-fork/preview",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "IT_ADMIN"]),
  examController.previewColumnFork
);

router.post(
  "/api/schools/:schoolId/gradebook/column-fork",
  authenticate,
  requireTenant,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "IT_ADMIN"]),
  examController.forkStructureColumn
);

router.post(
  "/api/schools/:schoolId/gradebook/component-grades/bulk",
  authenticate,
  requireTenant,
  requireRoles(EXAM_WRITE_ROLES),
  validateBody(componentGradeBulkSchema),
  examController.bulkUpsertComponentGrades
);

router.patch(
  "/api/exams/:id/release-grades",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(releaseGradesSchema),
  examController.releaseGrades
);

router.get(
  "/api/exams/:examId/release-readiness",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.releaseReadiness
);

router.post(
  "/api/exams/:examId/release",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(gradeReleaseSchema),
  examController.releaseScoped
);

router.post(
  "/api/exams/:examId/release/revoke",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(gradeReleaseRevokeSchema),
  examController.revokeRelease
);

router.get(
  "/api/schools/:schoolId/grades/release-audit",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  examController.releaseAudit
);

router.post(
  "/api/exams/:id/process-results",
  authenticate,
  requireRoles(EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  examController.processResults
);

router.patch(
  "/api/grade-entries/:id",
  authenticate,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.gradeEntry),
  examController.updateGradeEntryStatus
);

// Deprecated (7.3): kept for the migration, but it now goes through the same
// change-request service (one return path, second confirmation included).
router.post(
  "/api/grade-entries/:id/reopen",
  authenticate,
  requireExamCapability("action.grade_review.decide", EXAM_ADMIN_ROLES),
  requireResourceTenant(resourceLoaders.gradeEntry),
  examController.reopenGradeEntry
);

router.get(
  "/api/schools/:schoolId/grades/edit-grants",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  examController.listGradeEditGrants
);
router.get(
  "/api/schools/:schoolId/grades/edit-grants/mine",
  authenticate,
  requireTenant,
  requireRoles(EXAM_WRITE_ROLES),
  examController.listMyGradeEditGrants
);
router.post(
  "/api/schools/:schoolId/grades/edit-grants",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  examController.createGradeEditGrant
);
router.post(
  "/api/schools/:schoolId/grades/edit-grants/:grantId/revoke",
  authenticate,
  requireTenant,
  requireRoles(EXAM_ADMIN_ROLES),
  examController.revokeGradeEditGrant
);

export default router;
