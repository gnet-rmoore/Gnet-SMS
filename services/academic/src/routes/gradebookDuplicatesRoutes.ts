import express from "express";
import { authenticate, requireTenant } from "../middleware/auth";
import { validateBody, validateQuery } from "../middleware/validate";
import { requireExamCapability } from "../middleware/examAccess";
import {
  requireDuplicatesRollout,
  requireGradeRecordsRollout,
} from "../middleware/featureFlags";
import { GRADE_RECORDS_STAFF_ROLES } from "../domain/gradeChangeRequest";
import { gradebookDuplicatesController } from "../controllers/gradebookDuplicatesController";
import {
  gradebookDeleteSchema,
  gradebookDuplicateListQuerySchema,
  gradebookRestoreSchema,
} from "../validation/schemas";

const router = express.Router();

/**
 * Duplicate gradebook maintenance (Grade Review -> Duplicates).
 *
 * The list requires the review capability, not `action.grade_records.view`:
 * teachers hold records-view by default and must never see school-wide
 * duplicates. Mutations require records-edit, which teachers do not hold.
 */
router.get(
  "/api/schools/:schoolId/grade-review/duplicates",
  authenticate,
  requireTenant,
  requireGradeRecordsRollout,
  requireDuplicatesRollout,
  requireExamCapability("action.grade_review.decide", GRADE_RECORDS_STAFF_ROLES),
  validateQuery(gradebookDuplicateListQuerySchema),
  gradebookDuplicatesController.list
);

router.post(
  "/api/schools/:schoolId/grade-review/duplicates/batches/:batchId/delete",
  authenticate,
  requireTenant,
  requireGradeRecordsRollout,
  requireDuplicatesRollout,
  requireExamCapability("action.grade_records.edit", GRADE_RECORDS_STAFF_ROLES),
  validateBody(gradebookDeleteSchema),
  gradebookDuplicatesController.deleteCopy
);

router.post(
  "/api/schools/:schoolId/grade-review/duplicates/archives/:archiveId/restore",
  authenticate,
  requireTenant,
  requireGradeRecordsRollout,
  requireDuplicatesRollout,
  requireExamCapability("action.grade_records.edit", GRADE_RECORDS_STAFF_ROLES),
  validateBody(gradebookRestoreSchema),
  gradebookDuplicatesController.restore
);

export default router;
