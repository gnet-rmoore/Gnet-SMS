import express from "express";
import { authenticate, requireRoles, requireResourceTenant } from "../middleware/auth";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { gradesheetVerificationController } from "../controllers/gradesheetVerificationController";
import { examRateLimit } from "../middleware/examRateLimit";

const router = express.Router();

const PDF_READ_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER", "STUDENT", "PARENT", "REGISTRAR"];
const PDF_WRITE_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"];

/** Throttle the public QR lookup per IP (fails open without Redis). */
const publicVerifyLimiter = async (req: any, res: any, next: any) => {
  const ip = String(req.ip || req.headers["x-forwarded-for"] || "unknown");
  const r = await examRateLimit(`gradesheet-verify:${ip}`, 60, 60);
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

export default router;
