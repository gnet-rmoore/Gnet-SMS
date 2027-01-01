import express from "express";
import { authenticate, requireTenant, requireRoles, requireResourceTenant } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { requireExamCapability, requirePaperAuthor } from "../middleware/examAccess";
import { examPaperController } from "../controllers/examPaperController";
import {
  examPaperClaimSchema,
  examPaperDraftSchema,
  examPaperPresignSchema,
  examPaperConfirmPdfSchema,
  examPaperReviewSchema,
  examPaperRosterSchema,
  examPaperDuplicateSchema,
  examPaperRestoreSchema,
  examPaperLifecycleSchema,
} from "../validation/schemas";

const router = express.Router();

import { EXAM_ROLES } from "../lib/examRoles";

const WRITE = [...EXAM_ROLES.examWrite];
const REVIEW = [...EXAM_ROLES.paperReview];

router.get(
  "/api/schools/:schoolId/exam-papers/pending",
  authenticate,
  requireTenant,
  requireRoles(REVIEW),
  examPaperController.listPending
);

router.post(
  "/api/exam-papers/:packageId/review",
  authenticate,
  requireResourceTenant(resourceLoaders.examPaperPackage),
  requireExamCapability("action.exam_paper.approve", REVIEW),
  validateBody(examPaperReviewSchema),
  examPaperController.review
);

router.get(
  "/api/exams/:id/paper",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  examPaperController.getPaper
);

router.post(
  "/api/exams/:id/paper/claim",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(examPaperClaimSchema),
  examPaperController.claimPaper
);

router.put(
  "/api/exams/:id/paper",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperDraftSchema),
  examPaperController.updatePaper
);

router.post(
  "/api/exams/:id/paper/submit",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  examPaperController.submit
);

router.post(
  "/api/exams/:id/paper/withdraw",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperLifecycleSchema),
  examPaperController.withdraw
);

router.post(
  "/api/exams/:id/paper/reopen",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperLifecycleSchema),
  examPaperController.reopen
);

router.post(
  "/api/exam-papers/:packageId/reopen",
  authenticate,
  requireResourceTenant(resourceLoaders.examPaperPackage),
  requireExamCapability("action.exam_paper.approve", REVIEW),
  validateBody(examPaperLifecycleSchema),
  examPaperController.reopenPackage
);

router.post(
  "/api/exams/:id/paper/duplicate",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperDuplicateSchema),
  examPaperController.duplicate
);

router.post(
  "/api/exams/:id/paper/pdf/presign",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperPresignSchema),
  examPaperController.presignPdf
);

router.post(
  "/api/exams/:id/paper/pdf/confirm",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperConfirmPdfSchema),
  examPaperController.confirmPdf
);

router.delete(
  "/api/exams/:id/paper/pdf",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  examPaperController.clearPdf
);

router.get(
  "/api/exams/:id/paper/pdf",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  examPaperController.pdfDownload
);

router.put(
  "/api/exams/:id/paper/roster",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperRosterSchema),
  examPaperController.setRoster
);

router.get(
  "/api/exams/:id/paper/revisions",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  examPaperController.listRevisions
);

router.get(
  "/api/exams/:id/paper/revisions/:revisionId",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  examPaperController.getRevision
);

router.post(
  "/api/exams/:id/paper/revisions/:revisionId/restore",
  authenticate,
  requireRoles(WRITE),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(examPaperRestoreSchema),
  examPaperController.restoreRevision
);

export default router;
