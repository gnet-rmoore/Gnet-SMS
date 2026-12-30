import express from "express";
import { authenticate, requireRoles, requireResourceTenant } from "../middleware/auth";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { gradesheetVerificationController } from "../controllers/gradesheetVerificationController";
import { gradesheetArtifactController } from "../controllers/gradesheetArtifactController";
import { examRateLimit } from "../middleware/examRateLimit";
import { validateBody } from "../middleware/validate";
import { z } from "zod";

const router = express.Router();

import { EXAM_ROLES } from "../lib/examRoles";

const PDF_READ_ROLES = [...EXAM_ROLES.pdfRead];
const PDF_WRITE_ROLES = [...EXAM_ROLES.pdfWrite];

/**
 * F-04: throttle the public QR lookup per IP. This is an unauthenticated
 * bearer-code endpoint, so fail closed when Redis is configured but down.
 */
const publicVerifyLimiter = async (req: any, res: any, next: any) => {
  const ip = String(req.ip || req.headers["x-forwarded-for"] || "unknown");
  const r = await examRateLimit(`gradesheet-verify:${ip}`, 60, 60, { failClosed: true });
  if (!r.allowed) {
    res.setHeader("Retry-After", String(r.retryAfter));
    return res.status(429).json({ error: "Too many verification requests" });
  }
  next();
};

const movedToStudentDocuments = (_req: any, res: any) => {
  res.status(410).json({
    error:
      "This server-rendered PDF endpoint has been retired. Open Student Documents to preview and download the school's selected template.",
    code: "DOCUMENT_RENDERER_MOVED",
  });
};

// Public QR verification lookup (no auth). Declared before exam routes so it
// never collides with `/api/exams/:examId/...` patterns.
router.get(
  "/api/public/gradesheets/verify/:code",
  publicVerifyLimiter,
  gradesheetVerificationController.verify
);

// Issue the QR verification code for a grade sheet.
router.post(
  "/api/exams/:examId/gradesheet/verification/bulk",
  authenticate,
  requireRoles([...PDF_WRITE_ROLES, "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.exam),
  gradesheetVerificationController.issueBulk
);

router.post(
  "/api/exams/:examId/gradesheet/verification",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  gradesheetVerificationController.issue
);

// Server-rendered PDFs were a second, simplified renderer that diverged from
// the SPA templates and touched models absent from the academic schema. The
// SPA is now the single renderer; keep the routes for a clear 410 instead of a
// 500 or a visually different document.
router.get(
  "/api/exams/:examId/gradesheet/:studentId/pdf",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  movedToStudentDocuments
);

router.get(
  "/api/exams/:examId/report-card/:studentId/pdf",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  movedToStudentDocuments
);

router.get(
  "/api/exams/:examId/gradesheet/class/:classId/pdf",
  authenticate,
  requireRoles(PDF_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  movedToStudentDocuments
);

// A-28: versioned, hash-bound PDF artifacts tied to a QR verification code.
// Base64 body stays within the app's 2mb express.json limit.
router.post(
  "/api/gradesheets/:code/artifact/:documentType",
  authenticate,
  requireRoles([...PDF_WRITE_ROLES, "REGISTRAR"]),
  requireResourceTenant(resourceLoaders.gradeSheetVerification),
  validateBody(z.object({ pdfBase64: z.string().min(100).max(2_800_000) })),
  gradesheetArtifactController.store
);

router.get(
  "/api/gradesheets/:code/artifact/:documentType",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.gradeSheetVerification),
  gradesheetArtifactController.download
);

export default router;
