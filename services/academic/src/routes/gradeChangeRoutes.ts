import express from "express";
import type { NextFunction, Request, Response } from "express";
import { authenticate, requireTenant, requireResourceTenant } from "../middleware/auth";
import { validateBody, validateQuery } from "../middleware/validate";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { requireExamCapability } from "../middleware/examAccess";
import { actorHasCapability } from "../lib/capabilities";
import { gradeChangeController } from "../controllers/gradeChangeController";
import {
  gradeChangeRequestCreateSchema,
  gradeChangeRequestDecisionSchema,
  gradeChangeRequestListQuerySchema,
  gradeRecordsQuerySchema,
  gradeScoreOverrideSchema,
} from "../validation/schemas";

const router = express.Router();

/**
 * VPA is a full reviewer (D2). TEACHER appears in the records list only: the
 * service narrows teachers to their own entries.
 */
export const GRADE_RECORDS_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];
const RECORDS_VIEW_ROLES = [...GRADE_RECORDS_ROLES, "TEACHER"];

/** List/detail is open to requesters AND confirmers; the service scopes rows. */
function requireAnyGradeCapability(capabilityKeys: string[], legacyRoles: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    for (const key of capabilityKeys) {
      const ok = await actorHasCapability(
        {
          id: user.id,
          role: user.role,
          schoolId: user.schoolId,
          capabilities: user.capabilities,
        },
        key,
        legacyRoles
      );
      if (ok) return next();
    }
    return res.status(403).json({ error: "Forbidden: Insufficient privileges" });
  };
}

/**
 * Rollout flag (phase 7): GRADE_RECORDS_ENABLED=false turns the new surfaces
 * off without shipping a new SPA build. The capability gates still apply.
 */
function requireGradeRecordsRollout(req: Request, res: Response, next: NextFunction) {
  if (String(process.env.GRADE_RECORDS_ENABLED ?? "true").toLowerCase() === "false") {
    return res.status(503).json({
      error: "Grade records are not enabled",
      code: "FEATURE_DISABLED",
    });
  }
  return next();
}

router.use(requireGradeRecordsRollout);

router.get(
  "/api/schools/:schoolId/grade-records",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_records.view", RECORDS_VIEW_ROLES),
  validateQuery(gradeRecordsQuerySchema),
  gradeChangeController.listRecords
);

router.post(
  "/api/grade-entries/:id/override-score",
  authenticate,
  requireExamCapability("action.grade_records.edit", GRADE_RECORDS_ROLES),
  requireResourceTenant(resourceLoaders.gradeEntry),
  validateBody(gradeScoreOverrideSchema),
  gradeChangeController.overrideScore
);

router.post(
  "/api/schools/:schoolId/grade-change-requests",
  authenticate,
  requireTenant,
  requireExamCapability("action.grade_change.request", GRADE_RECORDS_ROLES),
  validateBody(gradeChangeRequestCreateSchema),
  gradeChangeController.createRequest
);

router.get(
  "/api/schools/:schoolId/grade-change-requests",
  authenticate,
  requireTenant,
  requireAnyGradeCapability(
    ["action.grade_change.request", "action.grade_change.confirm"],
    GRADE_RECORDS_ROLES
  ),
  validateQuery(gradeChangeRequestListQuerySchema),
  gradeChangeController.listRequests
);

router.get(
  "/api/grade-change-requests/:id",
  authenticate,
  requireResourceTenant(resourceLoaders.gradeChangeRequest),
  requireAnyGradeCapability(
    ["action.grade_change.request", "action.grade_change.confirm"],
    GRADE_RECORDS_ROLES
  ),
  gradeChangeController.getRequest
);

// Known limit (C11): capabilities ride the JWT (max 8h), so a revoked
// confirm capability keeps working until the token expires. The confirm
// service re-checks the request state and both actors server-side.
// C14 decision: a confirmer needs the capability and the same school; role
// rank is not compared, so a custom role holding the capability is equal to a
// built-in role by design.
router.post(
  "/api/grade-change-requests/:id/confirm",
  authenticate,
  requireResourceTenant(resourceLoaders.gradeChangeRequest),
  requireExamCapability("action.grade_change.confirm", GRADE_RECORDS_ROLES),
  validateBody(gradeChangeRequestDecisionSchema),
  gradeChangeController.confirmRequest
);

router.post(
  "/api/grade-change-requests/:id/decline",
  authenticate,
  requireResourceTenant(resourceLoaders.gradeChangeRequest),
  requireExamCapability("action.grade_change.confirm", GRADE_RECORDS_ROLES),
  validateBody(gradeChangeRequestDecisionSchema),
  gradeChangeController.declineRequest
);

router.post(
  "/api/grade-change-requests/:id/cancel",
  authenticate,
  requireResourceTenant(resourceLoaders.gradeChangeRequest),
  requireExamCapability("action.grade_change.request", GRADE_RECORDS_ROLES),
  gradeChangeController.cancelRequest
);

export default router;
