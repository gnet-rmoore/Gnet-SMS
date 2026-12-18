import express from "express";
import { authController } from "../controllers/authController";
import { validateBody } from "../middleware/validate";
import {
  accessCodeLoginSchema,
  forgotPasswordSchema,
  loginSchema,
  phoneCodeSendSchema,
  phoneLoginSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "../validation/schemas";
import {
  loginRateLimiter,
  parentAccessCodeRateLimiter,
  parentPhoneLoginRateLimiter,
  parentPhoneSendRateLimiter,
} from "../middleware/rateLimit";
import { authenticate, requireNotImpersonating } from "../middleware/auth";
import { mfaController } from "../controllers/mfaController";

const router = express.Router();

router.post("/api/auth/login", loginRateLimiter, validateBody(loginSchema), authController.login);
router.post(
  "/api/auth/parent/access-code/login",
  parentAccessCodeRateLimiter,
  validateBody(accessCodeLoginSchema),
  authController.parentAccessCodeLogin
);
router.post(
  "/api/auth/parent/phone/send-code",
  parentPhoneSendRateLimiter,
  validateBody(phoneCodeSendSchema),
  authController.parentPhoneSendCode
);
router.post(
  "/api/auth/parent/phone/login",
  parentPhoneLoginRateLimiter,
  validateBody(phoneLoginSchema),
  authController.parentPhoneLogin
);
router.get("/api/auth/me", authenticate, authController.me);
router.post("/api/auth/logout", authenticate, authController.logout);
router.post(
  "/api/auth/forgot-password",
  loginRateLimiter,
  validateBody(forgotPasswordSchema),
  authController.forgotPassword
);
router.post(
  "/api/auth/reset-password",
  loginRateLimiter,
  validateBody(resetPasswordSchema),
  authController.resetPassword
);
router.post(
  "/api/auth/verify-email",
  validateBody(verifyEmailSchema),
  authController.verifyEmail
);
router.post(
  "/api/auth/resend-verification",
  loginRateLimiter,
  validateBody(forgotPasswordSchema),
  authController.resendVerification
);
router.post(
  "/api/super-admin/auth/login",
  loginRateLimiter,
  validateBody(loginSchema),
  authController.superAdminLogin
);

// Credential/security mutations are refused from an impersonated session:
// an impersonator must never be able to lock the target out of their account.
router.post("/api/auth/mfa/enroll/start", authenticate, requireNotImpersonating, mfaController.enrollStart);
router.post("/api/auth/mfa/enroll/confirm", authenticate, requireNotImpersonating, mfaController.enrollConfirm);
router.post("/api/auth/mfa/verify", loginRateLimiter, mfaController.verify);
router.get("/api/auth/mfa/status", authenticate, mfaController.status);
router.delete("/api/auth/mfa", authenticate, requireNotImpersonating, mfaController.disable);
router.post("/api/auth/mfa/enroll/sms/start", authenticate, requireNotImpersonating, mfaController.enrollSmsStart);
router.post("/api/auth/mfa/enroll/sms/confirm", authenticate, requireNotImpersonating, mfaController.enrollSmsConfirm);
router.post("/api/auth/mfa/send-sms", loginRateLimiter, mfaController.sendLoginSms);

export default router;
