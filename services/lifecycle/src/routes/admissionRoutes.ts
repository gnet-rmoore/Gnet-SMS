import express from "express";
import {
  authenticate,
  requireTenant,
  requireResourceTenant,
  requireCapability,
  requireRoles,
  authenticateInternal,
} from "../middleware/auth";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { validateBody } from "../middleware/validate";
import {
  admissionCreateSchema,
  admissionDocumentReviewSchema,
  admissionDocumentSchema,
  admissionEnrollSchema,
  admissionEntranceCompleteSchema,
  admissionEntranceFeeSchema,
  admissionPatchSchema,
  admissionTransitionSchema,
  admissionWithdrawSchema,
} from "../validation/admissionSchemas";
import { admissionController } from "../controllers/admissionController";
import { entranceController } from "../controllers/entranceController";
import { entranceExamController } from "../controllers/entranceExamController";
import { legacyEntranceToken } from "../lib/publicRequest";

const router = express.Router();

const STAFF = ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"];

router.get(
  "/api/schools/:schoolId/applications",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  admissionController.getApplications
);

router.get(
  "/api/schools/:schoolId/applications/funnel",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  admissionController.getFunnel
);

router.get(
  "/api/schools/:schoolId/applications/export.csv",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  admissionController.exportCsv
);

router.post(
  "/api/schools/:schoolId/applications",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  validateBody(admissionCreateSchema),
  admissionController.createApplication
);

router.get(
  "/api/schools/:schoolId/placement-summary",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  admissionController.getPlacementSummary
);

router.post(
  "/api/schools/:schoolId/applications/bulk-transition",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  admissionController.bulkTransition
);

router.post(
  "/api/schools/:schoolId/applications/bulk-enroll",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  admissionController.bulkEnroll
);

router.get(
  "/api/applications/:id/next-action",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.getNextAction
);

router.get(
  "/api/applications/:id/events",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.getEvents
);

router.get(
  "/api/applications/:id/emails",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.getEmails
);

router.patch(
  "/api/applications/:id",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionPatchSchema),
  admissionController.updateApplication
);

router.post(
  "/api/applications/:id/transition",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionTransitionSchema),
  admissionController.transition
);

router.post(
  "/api/applications/:id/enroll",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionEnrollSchema),
  admissionController.enroll
);

router.post(
  "/api/applications/:id/entrance-complete",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionEntranceCompleteSchema),
  admissionController.completeEntrance
);

router.post(
  "/api/applications/:id/entrance/invite/resend",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.resendEntranceInvite
);

// Explicit name for the action: this withdraws the application, it never deletes it.
router.post(
  "/api/applications/:id/withdraw",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionWithdrawSchema.optional().default({})),
  admissionController.withdraw
);

// Deprecated alias kept for older clients; it withdraws (never hard-deletes).
router.delete(
  "/api/applications/:id",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.application),
  (_req, res, next) => {
    res.setHeader("Deprecation", "true");
    res.setHeader("Link", '</api/applications/:id/withdraw>; rel="successor-version"');
    next();
  },
  validateBody(admissionWithdrawSchema.optional().default({})),
  admissionController.withdraw
);

router.post(
  "/api/applications/:id/documents",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionDocumentSchema),
  admissionController.addDocument
);

router.post(
  "/api/applications/:id/documents/presign",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.createUpload
);

router.post(
  "/api/applications/:id/documents/confirm",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.confirmUpload
);

router.patch(
  "/api/applications/:id/documents/:docId",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionDocumentReviewSchema),
  admissionController.reviewDocument
);

router.get(
  "/api/applications/:id/documents/:docId/url",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  admissionController.getDocumentUrl
);

router.post(
  "/api/applications/:id/create-entrance-fee",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "ACCOUNTANT"]),
  requireResourceTenant(resourceLoaders.application),
  validateBody(admissionEntranceFeeSchema),
  admissionController.createEntranceFee
);

router.post(
  "/api/applications/:id/assign-classroom",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.application),
  admissionController.assignClassroom
);

router.get(
  "/api/schools/:schoolId/my-applications",
  authenticate,
  requireTenant,
  admissionController.getMyApplications
);

// Entrance exam: subject/question catalog (staff; teachers may submit questions)
router.get(
  "/api/schools/:schoolId/entrance-subjects",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  entranceExamController.listSubjects
);
router.post(
  "/api/schools/:schoolId/entrance-subjects",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.createSubject
);
router.patch(
  "/api/schools/:schoolId/entrance-subjects/:subjectId",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.updateSubject
);
router.get(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  entranceExamController.listQuestions
);
router.get(
  "/api/schools/:schoolId/entrance-question-bank",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", STAFF),
  entranceExamController.listQuestionBank
);
router.post(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.createQuestion
);
router.post(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions/import",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.importQuestions
);
router.post(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions/submit",
  authenticate,
  requireTenant,
  requireRoles(["TEACHER", "SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.submitQuestion
);
router.patch(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions/:questionId",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.updateQuestion
);
router.delete(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions/:questionId",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.deleteQuestion
);
router.post(
  "/api/schools/:schoolId/entrance-subjects/:subjectId/questions/:questionId/review",
  authenticate,
  requireTenant,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  entranceExamController.reviewQuestion
);

// Entrance exam: per-application schedule approval, papers, results, decision
router.post(
  "/api/applications/:id/entrance/approve",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.reviewSchedule
);
router.get(
  "/api/applications/:id/entrance/papers",
  authenticate,
  requireCapability("action.admissions.manage", STAFF),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.listPapers
);
router.post(
  "/api/applications/:id/entrance/papers",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.issuePaper
);
router.post(
  "/api/applications/:id/entrance/papers/:paperId/grade",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.gradePaper
);
router.post(
  "/api/applications/:id/entrance/papers/:paperId/void",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.voidPaper
);
router.post(
  "/api/applications/:id/entrance/results",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.recordResult
);
router.post(
  "/api/applications/:id/entrance/decision",
  authenticate,
  requireCapability("action.admissions.manage", ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL"]),
  requireResourceTenant(resourceLoaders.application),
  entranceExamController.decide
);

// Public applicant endpoints. The entrance token travels in the
// x-entrance-token header, never in the URL (access logs, Referer, history).
router.get("/api/public/schools/:slug/classrooms", admissionController.publicClassrooms);
router.get("/api/public/entrance", entranceController.getEntrance);
router.post("/api/public/entrance/book", entranceController.book);
router.post("/api/public/entrance/reschedule", entranceController.reschedule);
router.post("/api/public/entrance/cancel", entranceController.cancel);
router.get("/api/public/entrance/papers", entranceExamController.applicantPapers);
router.post("/api/public/entrance/papers/:paperId/start", entranceExamController.applicantStart);
router.post("/api/public/entrance/papers/:paperId/save", entranceExamController.applicantSave);
router.post("/api/public/entrance/papers/:paperId/submit", entranceExamController.applicantSubmit);
// Deprecated path-token aliases: keep an already-open old SPA tab working for
// one token lifetime. New links never put the token in the URL.
router.get("/api/public/entrance/:token", legacyEntranceToken, entranceController.getEntrance);
router.post("/api/public/entrance/:token/book", legacyEntranceToken, entranceController.book);
router.post("/api/public/entrance/:token/reschedule", legacyEntranceToken, entranceController.reschedule);
router.post("/api/public/entrance/:token/cancel", legacyEntranceToken, entranceController.cancel);
router.get("/api/public/entrance/:token/papers", legacyEntranceToken, entranceExamController.applicantPapers);
router.post("/api/public/entrance/:token/papers/:paperId/start", legacyEntranceToken, entranceExamController.applicantStart);
router.post("/api/public/entrance/:token/papers/:paperId/save", legacyEntranceToken, entranceExamController.applicantSave);
router.post("/api/public/entrance/:token/papers/:paperId/submit", legacyEntranceToken, entranceExamController.applicantSubmit);
router.post(
  "/api/public/applications",
  validateBody(admissionCreateSchema),
  admissionController.publicCreate
);
router.post(
  "/api/public/applications/:id/email-verification/send",
  admissionController.publicSendApplicationEmailVerification
);
router.post(
  "/api/public/applications/:id/email-verification/confirm",
  admissionController.publicConfirmApplicationEmailVerification
);
router.post("/api/public/applications/verify-returning", admissionController.publicVerifyReturning);
router.get("/api/public/applications/lookup", admissionController.publicStatusLookup);
router.get("/api/public/applications/:id/status", admissionController.publicStatus);
router.post("/api/public/applications/:id/documents", admissionController.publicAddDocument);
router.post("/api/public/applications/:id/documents/presign", admissionController.publicCreateUpload);
router.post("/api/public/applications/:id/documents/confirm", admissionController.publicConfirmUpload);

router.post(
  "/api/internal/applications/fee-paid",
  authenticateInternal,
  admissionController.feePaidInternal
);

router.post(
  "/api/internal/applications/reconcile-fees",
  authenticateInternal,
  admissionController.reconcileFeesInternal
);

router.get(
  "/api/internal/schools/:schoolId/admission-stats",
  authenticateInternal,
  admissionController.getAdmissionStatsInternal
);

export default router;
