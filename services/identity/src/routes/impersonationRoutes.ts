import express from "express";
import { authenticate, requireCapability, requireTenant } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { loginRateLimiter } from "../middleware/rateLimit";
import { impersonationController } from "../controllers/impersonationController";
import {
  endImpersonationSchema,
  impersonateTeacherSchema,
} from "../validation/schemas";

/**
 * School-level teacher impersonation.
 *
 * The gateway maps the `impersonation` suffix to this service. Starting
 * requires `action.impersonate.teacher`; ending never does (the capability may
 * have been revoked while the impersonation was active).
 */
const router = express.Router();

router.post(
  "/api/schools/:schoolId/impersonation/teachers/:teacherId",
  authenticate,
  requireTenant,
  requireCapability("action.impersonate.teacher", ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]),
  loginRateLimiter,
  validateBody(impersonateTeacherSchema),
  impersonationController.impersonateTeacher
);

router.post(
  "/api/schools/:schoolId/impersonation/end",
  authenticate,
  requireTenant,
  loginRateLimiter,
  validateBody(endImpersonationSchema),
  impersonationController.end
);

export default router;
