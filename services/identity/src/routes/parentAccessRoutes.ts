import express from "express";
import { parentAccessController } from "../controllers/parentAccessController";
import { parentStudentLinkController } from "../controllers/parentStudentLinkController";
import {
  PARENT_STUDENT_LINK_CAPABILITY,
  PARENT_STUDENT_LINK_ROLES,
} from "../domain/parentStudentLink";
import {
  authenticate,
  authenticateSuperAdmin,
  requireCapability,
  requireNotImpersonating,
  requireResourceTenant,
  requireRoles,
  requireTenant,
} from "../middleware/auth";
import { parentPhoneVerifyRateLimiter } from "../middleware/rateLimit";
import { validateBody } from "../middleware/validate";
import { parentAccessService } from "../services/parentAccessService";
import {
  parentAccessReviewSchema,
  parentPasswordResetSchema,
  parentPhoneCodeSchema,
  parentPhoneEnabledSchema,
  parentPhoneRequestSchema,
  parentStudentLinkSchema,
  parentStudentUnlinkSchema,
} from "../validation/schemas";

const router = express.Router();
const ADMIN_ROLES = ["SCHOOL_ADMIN", "REGISTRAR", "PRINCIPAL", "IT_ADMIN"];
const ADMIN_CAPABILITY = "action.parent_access.manage";

router.post(
  "/api/parents/me/phone-login-request",
  authenticate,
  requireRoles(["PARENT"]),
  validateBody(parentPhoneRequestSchema),
  parentAccessController.submitPhoneRequest
);
router.get(
  "/api/parents/me/phone-login-request",
  authenticate,
  requireRoles(["PARENT"]),
  parentAccessController.myStatus
);
router.post(
  "/api/parents/me/phone-login-request/:id/send-code",
  authenticate,
  requireRoles(["PARENT"]),
  parentAccessController.sendVerificationCode
);
router.post(
  "/api/parents/me/phone-login-request/:id/verify",
  authenticate,
  requireRoles(["PARENT"]),
  parentPhoneVerifyRateLimiter,
  validateBody(parentPhoneCodeSchema),
  parentAccessController.verifyPhone
);

router.get(
  "/api/schools/:schoolId/parent-phone-login-requests",
  authenticate,
  requireTenant,
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  parentAccessController.listRequests
);
router.get(
  "/api/schools/:schoolId/parent-access",
  authenticate,
  requireTenant,
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  parentAccessController.listDirectory
);
router.post(
  "/api/parent-phone-login-requests/:id/approve",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) => parentAccessService.getRequestSchoolId(String(req.params.id || ""))),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  validateBody(parentAccessReviewSchema),
  parentAccessController.approveRequest
);
router.post(
  "/api/parent-phone-login-requests/:id/reject",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) => parentAccessService.getRequestSchoolId(String(req.params.id || ""))),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  validateBody(parentAccessReviewSchema),
  parentAccessController.rejectRequest
);
router.patch(
  "/api/users/:userId/parent-login",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) =>
    parentAccessService.getUserSchoolId(String(req.params.userId || ""), String(req.user?.schoolId || ""))
  ),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  validateBody(parentPhoneEnabledSchema),
  parentAccessController.setPhoneEnabled
);
router.post(
  "/api/users/:userId/parent-access-code/regenerate",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) =>
    parentAccessService.getUserSchoolId(String(req.params.userId || ""), String(req.user?.schoolId || ""))
  ),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  parentAccessController.regenerateCode
);
router.post(
  "/api/users/:userId/parent-access-code/reveal",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) =>
    parentAccessService.getUserSchoolId(String(req.params.userId || ""), String(req.user?.schoolId || ""))
  ),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  parentAccessController.revealCode
);
router.post(
  "/api/users/:userId/parent-password/reset",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) =>
    parentAccessService.getUserSchoolId(String(req.params.userId || ""), String(req.user?.schoolId || ""))
  ),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  validateBody(parentPasswordResetSchema),
  parentAccessController.resetParentPassword
);
router.post(
  "/api/users/:userId/parent-login/reset-lockout",
  authenticate,
  requireNotImpersonating,
  requireResourceTenant((req) =>
    parentAccessService.getUserSchoolId(String(req.params.userId || ""), String(req.user?.schoolId || ""))
  ),
  requireRoles(ADMIN_ROLES),
  requireCapability(ADMIN_CAPABILITY, ADMIN_ROLES),
  parentAccessController.resetLockout
);

router.get(
  "/api/schools/:schoolId/parent-student-links/parents",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  parentStudentLinkController.listParents
);
router.get(
  "/api/schools/:schoolId/parent-student-links/students",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  parentStudentLinkController.listStudents
);
router.get(
  "/api/schools/:schoolId/parents/:parentId/children",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  parentStudentLinkController.listChildren
);
router.get(
  "/api/schools/:schoolId/students/:studentId/parents",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  parentStudentLinkController.listParentsForStudent
);
router.post(
  "/api/schools/:schoolId/parent-student-links",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  validateBody(parentStudentLinkSchema),
  parentStudentLinkController.link
);
router.post(
  "/api/schools/:schoolId/parent-student-links/unlink",
  authenticate,
  requireTenant,
  requireRoles([...PARENT_STUDENT_LINK_ROLES]),
  requireCapability(PARENT_STUDENT_LINK_CAPABILITY, [...PARENT_STUDENT_LINK_ROLES]),
  validateBody(parentStudentUnlinkSchema),
  parentStudentLinkController.unlink
);

router.post(
  "/api/super-admin/schools/:id/parents/:userId/parent-access-code/regenerate",
  authenticateSuperAdmin,
  parentAccessController.superAdminRegenerateCode
);
router.patch(
  "/api/super-admin/schools/:id/parents/:userId/parent-login",
  authenticateSuperAdmin,
  parentAccessController.superAdminSetPhoneEnabled
);
router.post(
  "/api/super-admin/schools/:id/parents/:userId/parent-login/reset-lockout",
  authenticateSuperAdmin,
  parentAccessController.superAdminResetLockout
);

export default router;
