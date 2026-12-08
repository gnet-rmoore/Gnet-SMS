import express from "express";
import { authenticate, requireTenant, requireRoles, requireResourceTenant } from "../middleware/auth";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { pdfController } from "../controllers/pdfController";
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

// Public QR verification lookup (no auth). Declared before exam routes so it
// never collides with `/api/exams/:examId/...` patterns.
router.get(
  "/api/public/gradesheets/verify/:code",
  publicVerifyLimiter,
  gradesheetVerificationController.verify
);

// Issue the QR verification code for a grade sheet.
router.post(
  "/api/exams/:examId/gradesheet/verification",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  gradesheetVerificationController.issue
);

// Grade Sheet PDF generation
router.get(
  "/api/exams/:examId/gradesheet/:studentId/pdf",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  pdfController.generateGradeSheetPDF
);

// Report Card PDF generation
router.get(
  "/api/exams/:examId/report-card/:studentId/pdf",
  authenticate,
  requireRoles(PDF_READ_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  pdfController.generateReportCardPDF
);

// Bulk Grade Sheet PDF (for class)
router.get(
  "/api/exams/:examId/gradesheet/class/:classId/pdf",
  authenticate,
  requireRoles(PDF_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  pdfController.generateBulkGradeSheetPDF
);

export default router;