import express from "express";
import {
  authenticate,
  requireTenant,
  requireSchoolMembership,
  requireRoles,
  requireResourceTenant,
} from "../middleware/auth";
import { EXAM_ROLES } from "../lib/examRoles";
import { requirePaperAuthor } from "../middleware/examAccess";
import { validateBody } from "../middleware/validate";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { onlineExamController } from "../controllers/onlineExamController";
import { examRateLimit } from "../middleware/examRateLimit";
import {
  onlineExamConfigSchema,
  onlineExamQuestionsSchema,
  questionImportRowsSchema,
  onlineExamAnswersSchema,
  onlineExamPreviewScoreSchema,
  onlineExamViolationSchema,
  onlineExamRetakePolicySchema,
  onlineExamPushGradebookSchema,
  proctorWarnSchema,
  proctorFlagSchema,
  proctorExtendSchema,
  attemptResetRequestSchema,
  attemptResetDecisionSchema,
  essayGradeSchema,
  screenFrameSchema,
  sittingCorrectionRequestSchema,
} from "../validation/schemas";

const router = express.Router();

const EXAM_READ_ROLES = [...EXAM_ROLES.examRead];
const EXAM_WRITE_ROLES = [...EXAM_ROLES.examWrite];
const EXAM_AUTHOR_ROLES = [...EXAM_ROLES.examWrite];

// Enabled by default; set EXAM_RATE_LIMIT_ENABLED=false only for local dev.
const RL_ENABLED = process.env.EXAM_RATE_LIMIT_ENABLED !== "false";
async function rlOrPass(
  key: string,
  limit: number,
  windowSec: number,
  req: any,
  res: any,
  opts: { failClosed?: boolean } = {}
) {
  if (!RL_ENABLED) return true;
  const r = await examRateLimit(key, limit, windowSec, opts);
  if (!r.allowed) {
    res.setHeader("Retry-After", String(r.retryAfter));
    res.setHeader("X-RateLimit-Limit", String(r.limit));
    res.setHeader("X-RateLimit-Remaining", String(r.remaining));
    res.status(429).json({
      error: "Too many requests. Wait a moment and try again.",
      code: "RATE_LIMITED",
      retryAfter: r.retryAfter,
    });
    return false;
  }
  return true;
}

// Staff preview/demo routes (no attempt persistence). Static "preview/sample"
// does not collide with the `/api/exams/:id/...` patterns below.
router.get(
  "/api/exams/preview/sample",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  onlineExamController.getSamplePreview
);

router.post(
  "/api/exams/preview/sample/score",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  validateBody(onlineExamPreviewScoreSchema),
  onlineExamController.scoreSamplePreview
);

// Shareable demo links. Staff issue a link for a real exam; any student in the
// same school can open it and run the kiosk without an attempt being recorded.
// The link is a signed, self-expiring token — nothing is persisted.
router.post(
  "/api/exams/:id/demo-link",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  // Teachers may only demo exams whose paper they authored (EP-33/P-06).
  requirePaperAuthor(),
  async (req, res, next) => {
    const user = (req as any).user;
    const ok = await rlOrPass(`demo-create:${user?.id || req.ip}`, 10, 60, req, res, {
      failClosed: true,
    });
    if (ok) next();
  },
  onlineExamController.createDemoLink
);

// The token travels in the `x-demo-token` header, never the URL, so it cannot
// end up in access logs or proxies (P-06).
router.get(
  "/api/exams/demo",
  authenticate,
  requireRoles(["STUDENT"]),
  async (req, res, next) => {
    const user = (req as any).user;
    const ok = await rlOrPass(`demo-view:${user?.id || req.ip}`, 30, 60, req, res, {
      failClosed: true,
    });
    if (ok) next();
  },
  onlineExamController.getDemoPreview
);

router.post(
  "/api/exams/demo/score",
  authenticate,
  requireRoles(["STUDENT"]),
  validateBody(onlineExamPreviewScoreSchema),
  async (req, res, next) => {
    const user = (req as any).user;
    const ok = await rlOrPass(`demo-score:${user?.id || req.ip}`, 20, 60, req, res, {
      failClosed: true,
    });
    if (ok) next();
  },
  onlineExamController.scoreDemoPreview
);

router.get(
  "/api/schools/:schoolId/online-exams",
  authenticate,
  requireTenant,
  requireRoles(EXAM_READ_ROLES),
  onlineExamController.listOnlineExams
);

router.get(
  "/api/students/:studentId/exam-attempts",
  authenticate,
  requireSchoolMembership,
  requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "TEACHER", "STUDENT", "PARENT"]),
  onlineExamController.listStudentAttempts
);

router.patch(
  "/api/exams/:id/online-config",
  authenticate,
  requireRoles(EXAM_AUTHOR_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(onlineExamConfigSchema),
  onlineExamController.updateOnlineConfig
);

// E-03: audited bulk rescore (dry run supported).
router.post(
  "/api/exams/:id/rescore",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.rescoreExam
);

router.get(
  "/api/exams/:id/questions",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.getQuestions
);

router.get(
  "/api/exams/:id/online-preview",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.getExamPreview
);

router.post(
  "/api/exams/:id/online-preview/score",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(onlineExamPreviewScoreSchema),
  onlineExamController.scoreExamPreview
);

router.put(
  "/api/exams/:id/questions",
  authenticate,
  requireRoles(EXAM_AUTHOR_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(onlineExamQuestionsSchema),
  onlineExamController.replaceQuestions
);

router.post(
  "/api/exams/:id/questions/import/preview",
  authenticate,
  requireRoles(EXAM_AUTHOR_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(questionImportRowsSchema),
  onlineExamController.previewQuestionImport
);

router.post(
  "/api/exams/:id/questions/import",
  authenticate,
  requireRoles(EXAM_AUTHOR_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  requirePaperAuthor(),
  validateBody(questionImportRowsSchema),
  onlineExamController.importQuestions
);

router.get(
    "/api/exams/:id/attempts",
    authenticate,
    requireRoles(EXAM_WRITE_ROLES),
    requireResourceTenant(resourceLoaders.exam),
    onlineExamController.listExamAttempts
  );

  router.get(
    "/api/exams/:id/live-attempts",
    authenticate,
    requireRoles(EXAM_WRITE_ROLES),
    requireResourceTenant(resourceLoaders.exam),
    onlineExamController.getLiveAttempts
  );

  router.post(
  "/api/exams/:id/attempts",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  async (req, res, next) => {
    const key = `start:${(req as any).user?.id || req.ip}`;
    // Starting an attempt is expensive (paper, eligibility, seat checks):
    // fail closed when Redis is configured but broken.
    const ok = await rlOrPass(key, 10, 60, req, res, { failClosed: true });
    if (!ok) return;
    next();
  },
  onlineExamController.startAttempt
);

router.post(
  "/api/exams/:id/sitting-correction-requests",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(sittingCorrectionRequestSchema),
  onlineExamController.requestSittingCorrection
);

// Student-safe exam intro: never exposes questions, keys or staff settings.
router.get(
  "/api/exams/:id/student-intro",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.getStudentIntro
);

router.get(
  "/api/exams/:id/attempt",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.resumeAttempt
);

router.get(
  "/api/exam-attempts/:attemptId",
  authenticate,
  requireRoles(EXAM_READ_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.getAttempt
);

router.patch(
  "/api/exam-attempts/:attemptId/answers",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(onlineExamAnswersSchema),
  async (req, res, next) => {
    const key = `answers:${req.params.attemptId}`;
    // Autosave flushes are frequent by design; bucket per attempt (student ×
    // exam) and keep the limit far above a normal kiosk cadence. Fail open:
    // a limiter outage must never drop answers (N-05).
    const ok = await rlOrPass(key, 240, 60, req, res);
    if (!ok) return;
    next();
  },
  onlineExamController.saveAnswers
);

router.post(
  "/api/exam-attempts/:attemptId/violations",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(onlineExamViolationSchema),
  async (req, res, next) => {
    const key = `viol:${req.params.attemptId}`;
    const ok = await rlOrPass(key, 30, 60, req, res);
    if (!ok) return;
    next();
  },
  onlineExamController.reportViolation
);

router.post(
  "/api/exam-attempts/:attemptId/heartbeat",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  async (req, res, next) => {
    const key = `hb:${req.params.attemptId}`;
    const ok = await rlOrPass(key, 90, 60, req, res);
    if (!ok) return;
    next();
  },
  onlineExamController.heartbeat
);

router.post(
  "/api/exam-attempts/:attemptId/submit",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  async (req, res, next) => {
    const key = `submit:${req.params.attemptId}`;
    // Submits are final: fail closed when the limiter itself is broken.
    const ok = await rlOrPass(key, 6, 60, req, res, { failClosed: true });
    if (!ok) return;
    next();
  },
  onlineExamController.submitAttempt
);

router.get(
  "/api/exam-attempts/:attemptId/results",
  authenticate,
  requireRoles(EXAM_READ_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.getResults
);

// F-06: per-attempt CSV export (staff).
router.get(
  "/api/exam-attempts/:attemptId/export",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.exportAttempt
);

// D-08: finalized attempts that still hold ungraded non-essay answers.
router.get(
  "/api/schools/:schoolId/exam-ungraded-attempts",
  authenticate,
  requireTenant,
  requireRoles(EXAM_WRITE_ROLES),
  onlineExamController.listUngradedAttempts
);

// Retake eligibility & retake attempt (student)
router.get(
  "/api/exams/:id/retake-eligibility",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.getRetakeEligibility
);

router.post(
  "/api/exams/:id/retake",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.exam),
  async (req, res, next) => {
    const key = `retake:${(req as any).user?.id || req.ip}`;
    const ok = await rlOrPass(key, 6, 60, req, res, { failClosed: true });
    if (!ok) return;
    next();
  },
  onlineExamController.startRetakeAttempt
);

// Gradebook push (teacher)
router.post(
  "/api/exams/:id/push-to-gradebook",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(onlineExamPushGradebookSchema),
  onlineExamController.pushToGradebook
);

// Retake policy config (teacher)
router.patch(
  "/api/exams/:id/retake-policy",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  validateBody(onlineExamRetakePolicySchema),
  onlineExamController.updateRetakePolicy
);

// Live Proctor actions (staff, school-scoped).
router.post(
  "/api/exam-attempts/:attemptId/warn",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(proctorWarnSchema),
  onlineExamController.warnStudent
);

router.post(
  "/api/exam-attempts/:attemptId/flag",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(proctorFlagSchema),
  onlineExamController.flagAttempt
);

router.post(
  "/api/exam-attempts/:attemptId/force-submit",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.forceSubmitAttempt
);

router.post(
  "/api/exam-attempts/:attemptId/extend",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(proctorExtendSchema),
  onlineExamController.extendAttemptTime
);

// Reopen an attempt auto-submitted at the violation limit: one proctor
// requests, a different one approves, and an optional point penalty applies.
router.post(
  "/api/exam-attempts/:attemptId/reset-request",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(attemptResetRequestSchema),
  onlineExamController.requestAttemptReset
);

router.post(
  "/api/exam-attempt-resets/:requestId/decision",
  authenticate,
  requireSchoolMembership,
  requireRoles(EXAM_WRITE_ROLES),
  validateBody(attemptResetDecisionSchema),
  onlineExamController.decideAttemptReset
);

router.post(
  "/api/exam-attempt-resets/:requestId/cancel",
  authenticate,
  requireSchoolMembership,
  requireRoles(EXAM_WRITE_ROLES),
  onlineExamController.cancelAttemptReset
);

router.get(
  "/api/exams/:id/attempt-resets",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.exam),
  onlineExamController.listAttemptResets
);

// Live screen view (Phase 3): student-captured frames, proctor-signed reads.
router.get(
  "/api/exam-attempts/:attemptId/screen-config",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.getScreenCaptureConfig
);

router.post(
  "/api/exam-attempts/:attemptId/screen-frame",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(screenFrameSchema),
  onlineExamController.createScreenFrameUpload
);

router.post(
  "/api/exam-attempts/:attemptId/screen-frame/:frameId/uploaded",
  authenticate,
  requireRoles(["STUDENT"]),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(screenFrameSchema),
  onlineExamController.markScreenFrameUploaded
);

router.get(
  "/api/exam-attempts/:attemptId/frames",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  onlineExamController.listProctorFrames
);

// Manual essay marking (staff, school-scoped).
router.patch(
  "/api/exam-attempts/:attemptId/answers/:questionId/grade",
  authenticate,
  requireRoles(EXAM_WRITE_ROLES),
  requireResourceTenant(resourceLoaders.examAttempt),
  validateBody(essayGradeSchema),
  onlineExamController.markEssayAnswer
);

// Ops/manual trigger for the server-side expired-attempt sweep.
router.post(
  "/api/exams/sweep-expired",
  authenticate,
  requireSchoolMembership,
  requireRoles(["SCHOOL_ADMIN"]),
  onlineExamController.sweepExpiredAttempts
);

export default router;
