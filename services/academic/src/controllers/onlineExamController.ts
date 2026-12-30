import type { Request, Response } from "express";
import { onlineExamService } from "../services/onlineExamService";
import { assertParentLinked, assertTeacherClassAccess } from "../lib/identityClient";

function staffCanAuthor(role: string) {
  return ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"].includes(role);
}

/** Client fingerprint / attempt session sent by the kiosk (EP-09). */
function attemptClient(req: Request) {
  const sessionId = req.headers["x-attempt-session"];
  const userAgent = req.headers["user-agent"];
  return {
    ip: req.ip,
    userAgent: userAgent ? String(userAgent) : null,
    sessionId: sessionId ? String(sessionId) : null,
  };
}

export const onlineExamController = {
  async updateOnlineConfig(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const exam = await onlineExamService.updateOnlineConfig(
        req.params.id,
        user.schoolId,
        req.body,
        { id: user.id, role: user.role }
      );
      res.json(exam);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to update config", code: err.code });
    }
  },

  async getQuestions(req: Request, res: Response) {
    const user = (req as any).user;
    const includeKeys = staffCanAuthor(user.role);
    try {
      const data = await onlineExamService.getQuestions(
        req.params.id,
        includeKeys,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load questions" });
    }
  },

  async replaceQuestions(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.replaceQuestions(
        req.params.id,
        user.schoolId,
        req.body?.questions ?? req.body,
        { id: user.id, role: user.role },
        req.body?.baseContentVersion,
        { force: req.body?.force, reason: req.body?.reason }
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to save questions", code: err.code });
    }
  },

  async previewQuestionImport(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.previewQuestionImport(
        req.params.id,
        user.schoolId,
        req.body?.rows ?? [],
        {
          force: req.body?.force,
          reason: req.body?.reason,
          actor: { id: user.id, role: user.role },
        }
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to preview import", code: err.code });
    }
  },

  async importQuestions(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.importQuestions(
        req.params.id,
        user.schoolId,
        req.body?.rows ?? [],
        { id: user.id, role: user.role },
        req.body?.baseContentVersion,
        { force: req.body?.force, reason: req.body?.reason }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to import questions",
        code: err.code,
        rows: err.rows,
      });
    }
  },

  async listOnlineExams(req: Request, res: Response) {
    const user = (req as any).user;
    const { schoolId } = req.params;
    try {
      if (user.role === "STUDENT") {
        const rows = await onlineExamService.listOnlineExamsForStudent(schoolId, user.id);
        return res.json(rows);
      }
      if (user.role === "PARENT") {
        const studentId = String(req.query.studentId || "");
        if (!studentId) {
          return res.status(400).json({ error: "studentId is required" });
        }
        const ok = await assertParentLinked(user.id, studentId);
        if (!ok) return res.status(403).json({ error: "Forbidden" });
        const rows = await onlineExamService.listOnlineExamsForStudent(schoolId, studentId);
        return res.json(rows);
      }
      if (staffCanAuthor(user.role)) {
        const { examService } = await import("../services/examService");
        const exams = await examService.getExams(schoolId);
        const list = Array.isArray(exams) ? exams : (exams as any).items || [];
        return res.json(list.filter((e: any) => e.isOnline));
      }
      return res.status(403).json({ error: "Unauthorized" });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list online exams" });
    }
  },

  async listStudentAttempts(req: Request, res: Response) {
    const user = (req as any).user;
    const { studentId } = req.params;
    try {
      const rows = await onlineExamService.listAttemptsForStudent(
        user.schoolId,
        studentId,
        { id: user.id, role: user.role }
      );
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list attempts" });
    }
  },

  async listExamAttempts(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const rows = await onlineExamService.listAttemptsForExam(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role }
      );
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list attempts" });
    }
  },

  async startAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can start an exam attempt" });
    }
    try {
      const data = await onlineExamService.startAttempt(
        req.params.id,
        user.id,
        user.schoolId,
        req.body?.accepted === true,
        req.body?.screenShareConsented === true,
        attemptClient(req)
      );
      res.status(201).json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({
          error: err.message || "Failed to start attempt",
          code: err.code,
          ...(err.details ? { details: err.details } : {}),
        });
    }
  },

  /** Student self-service ticket when a sitting window blocks access (A-21). */
  async requestSittingCorrection(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can request a sitting correction" });
    }
    try {
      const data = await onlineExamService.requestSittingCorrection(
        req.params.id,
        user.id,
        user.schoolId,
        req.body || {}
      );
      res.status(201).json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to submit request", code: err.code });
    }
  },

  /** Resume the student's active attempt for an exam (server-authoritative clock). */
  async resumeAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can resume an attempt" });
    }
    try {
      const data = await onlineExamService.getActiveAttempt(req.params.id, user.id, attemptClient(req));
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to resume attempt" });
    }
  },

  /** Student-safe exam intro (no questions, keys or staff configuration). */
  async getStudentIntro(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can open the exam intro" });
    }
    try {
      const data = await onlineExamService.getStudentIntro(
        req.params.id,
        user.schoolId,
        user.id
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load exam" });
    }
  },

  /** Client heartbeat so proctors can show connection state. */
  async heartbeat(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.heartbeat(req.params.attemptId, user.id, attemptClient(req));
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to record heartbeat" });
    }
  },

  /** Finalize attempts whose deadline has passed (idempotent server sweep). */
  async sweepExpiredAttempts(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const data = await onlineExamService.sweepExpiredAttempts(undefined, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to sweep attempts" });
    }
  },

  async getAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      if (user.role === "STUDENT") {
        const data = await onlineExamService.getAttemptForStudent(req.params.attemptId, user.id);
        return res.json(data);
      }
      if (user.role === "PARENT") {
        const attempt = await onlineExamService.getResults(req.params.attemptId, {
          id: user.id,
          role: "PARENT",
        });
        return res.json(attempt);
      }
      if (staffCanAuthor(user.role)) {
        const data = await onlineExamService.getResults(req.params.attemptId, {
          id: user.id,
          role: user.role,
        });
        return res.json(data);
      }
      return res.status(403).json({ error: "Unauthorized" });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load attempt" });
    }
  },

  /** CSV export of one attempt: score breakdown, answers and violations. */
  async exportAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const csv = await onlineExamService.exportAttemptCsv(
        req.params.attemptId,
        user.schoolId
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="attempt-${req.params.attemptId}.csv"`
      );
      res.send(csv);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to export the attempt" });
    }
  },

  /** D-08 repair list: finalized attempts with ungraded non-essay answers. */
  async listUngradedAttempts(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.listUngradedFinalizedAttempts(user.schoolId, {
        examId: req.query.examId ? String(req.query.examId) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list attempts" });
    }
  },

  /** Audited bulk rescore of an exam's finalized attempts (E-03). */
  async rescoreExam(req: Request, res: Response) {
    const user = (req as any).user;
    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.rescoreExamAttempts(
        req.params.id,
        user.schoolId,
        user.id,
        {
          attemptIds: Array.isArray(req.body?.attemptIds) ? req.body.attemptIds : undefined,
          all: req.body?.all === true,
          reason: req.body?.reason,
          dryRun: req.body?.dryRun === true,
        }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to rescore", code: err.code });
    }
  },

  async saveAnswers(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.saveAnswers(
        req.params.attemptId,
        user.id,
        req.body?.answers || [],
        attemptClient(req)
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to save answers", code: err.code });
    }
  },

  async reportViolation(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.reportViolation(
        req.params.attemptId,
        user.id,
        req.body?.type,
        req.body?.detail
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to record violation" });
    }
  },

  async submitAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.submitAttempt(
        req.params.attemptId,
        user.id,
        attemptClient(req)
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to submit", code: err.code });
    }
  },

  async getResults(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const data = await onlineExamService.getResults(req.params.attemptId, {
        id: user.id,
        role: user.role,
      });
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load results" });
    }
  },

  /** Staff dry run of a real exam (read-only). */
  async getExamPreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.getExamPreview(req.params.id, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load preview" });
    }
  },

  /** Staff dry-run scoring of a real exam (no attempt is recorded). */
  async scoreExamPreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const includeKeys = await onlineExamService.canViewAnswerKeys(req.params.id, {
        id: user.id,
        role: user.role,
      });
      const data = await onlineExamService.scoreExamPreview(
        req.params.id,
        user.schoolId,
        req.body?.answers || [],
        includeKeys
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to score preview" });
    }
  },

  /** Create a shareable demo link for an exam (staff only, no attempt persistence). */
  async createDemoLink(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.createDemoLink(req.params.id, user.schoolId);
      res.json({ success: true, ...data });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to create demo link" });
    }
  },

  /** Resolve a demo link into a student-ready kiosk preview (no attempt rows). */
  async getDemoPreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can open a demo link" });
    }
    const token = String(req.headers["x-demo-token"] || "");
    if (!token) return res.status(400).json({ error: "Demo token is required" });
    try {
      const data = await onlineExamService.getDemoPreview(token, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load the demo" });
    }
  },

  /** Score a demo-link run without persisting an attempt. */
  async scoreDemoPreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can submit a demo" });
    }
    const token = String(req.headers["x-demo-token"] || "");
    if (!token) return res.status(400).json({ error: "Demo token is required" });
    try {
      const data = await onlineExamService.scoreDemoPreview(
        token,
        user.schoolId,
        req.body?.answers || []
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to score the demo" });
    }
  },

  /** Built-in sample paper for the student-experience demo. */
  async getSamplePreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.getSamplePreview();
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load sample" });
    }
  },

  /** Dry-run scoring of the built-in sample paper. */
  async scoreSamplePreview(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.scoreSamplePreview(req.body?.answers || []);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to score sample" });
    }
  },

  /** Live snapshot of in-progress attempts for an exam. */
  async getLiveAttempts(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.getLiveAttempts(req.params.id, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load live attempts" });
    }
  },

  /** Get retake eligibility for a student. */
  async getRetakeEligibility(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can check retake eligibility" });
    }
    try {
      const data = await onlineExamService.getRetakeEligibility(req.params.id, user.id);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to check retake eligibility" });
    }
  },

  /** Start a retake attempt (student-initiated). */
  async startRetakeAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can start a retake" });
    }
    try {
      const data = await onlineExamService.startAttempt(
        req.params.id,
        user.id,
        user.schoolId,
        req.body?.accepted === true,
        req.body?.screenShareConsented === true,
        attemptClient(req)
      );
      res.status(201).json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to start retake", code: err.code });
    }
  },

  /** Push exam results to gradebook (teacher-initiated). */
  async pushToGradebook(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const { attemptId, pushAll, dryRun, force } = req.body;

      // For single attempt push, verify teacher has access to the class
      if (attemptId) {
        const attempt = await onlineExamService.getAttemptForStaff(attemptId, user.schoolId);
        if (attempt.examId !== req.params.id) {
          return res.status(400).json({ error: "Attempt does not belong to this exam" });
        }
        const exam = await onlineExamService.getQuestions(req.params.id, false);
        if (exam.exam?.classId) {
          await assertTeacherClassAccess(user.id, exam.exam.classId, user.role);
        }
      } else if (pushAll) {
        // For bulk push, verify teacher has access to the exam's class
        const exam = await onlineExamService.getQuestions(req.params.id, false);
        if (exam.exam?.classId) {
          await assertTeacherClassAccess(user.id, exam.exam.classId, user.role);
        }
      }

      if (pushAll) {
        const bulk = await onlineExamService.bulkPushToGradebook(req.params.id, user.id, {
          dryRun,
          force,
          limit: req.body?.limit,
          cursor: req.body?.cursor,
        });
        const results = bulk.results;
        res.json({
          dryRun: Boolean(dryRun),
          pushed: results.filter((r) => r.success).length,
          skipped: results.filter((r) => r.status === "SKIPPED").length,
          failed: results.filter((r) => r.status === "FAILED").length,
          nextCursor: bulk.nextCursor,
          details: results,
        });
      } else if (attemptId) {
        const gradeEntry = await onlineExamService.pushToGradebook(
          req.params.id,
          attemptId,
          user.id,
          { force: force === true, reason: req.body?.reason }
        );
        res.json(gradeEntry);
      } else {
        res.status(400).json({ error: "attemptId or pushAll is required" });
      }
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to push to gradebook" });
    }
  },

  /** Proctor: send a warning banner to a student. */
  async warnStudent(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.warnStudent(
        req.params.attemptId,
        user.schoolId,
        req.body?.message
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to warn student" });
    }
  },

  /** Proctor: flag/unflag an attempt for review. */
  async flagAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.flagAttempt(
        req.params.attemptId,
        user.schoolId,
        req.body?.flagged === true,
        req.body?.note
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to flag attempt" });
    }
  },

  /** Proctor: force-submit an attempt. */
  async forceSubmitAttempt(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.forceSubmitAttempt(
        req.params.attemptId,
        user.schoolId,
        user.id,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to force-submit" });
    }
  },

  /** Proctor: extend a student's time. */
  async extendAttemptTime(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.extendAttemptTime(
        req.params.attemptId,
        user.schoolId,
        req.body?.extraMinutes,
        { id: user.id, role: user.role },
        req.body?.reason
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to extend time" });
    }
  },

  /** Proctor: request a second-proctor-approved reopen with a point penalty. */
  async requestAttemptReset(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.requestAttemptReset(
        req.params.attemptId,
        user.schoolId,
        { id: user.id, role: user.role },
        {
          reason: req.body?.reason,
          penaltyPoints: req.body?.penaltyPoints,
          extraMinutes: req.body?.extraMinutes,
        }
      );
      res.status(201).json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to request a reset", code: err.code });
    }
  },

  /** Proctor: approve or reject another proctor's reset request. */
  async decideAttemptReset(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.decideAttemptReset(
        req.params.requestId,
        user.schoolId,
        { id: user.id, role: user.role },
        {
          approve: req.body?.approve === true,
          note: req.body?.note,
          extraMinutes: req.body?.extraMinutes,
        }
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to decide the reset", code: err.code });
    }
  },

  /** Proctor: withdraw your own pending reset request. */
  async cancelAttemptReset(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.cancelAttemptReset(
        req.params.requestId,
        user.schoolId,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to cancel the reset", code: err.code });
    }
  },

  /** Proctor: pending/recent reset requests for an exam. */
  async listAttemptResets(req: Request, res: Response) {    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.listAttemptResetRequests(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list resets" });
    }
  },

  /** Student: screen-capture config (SCREEN_VIEW + consent). */
  async getScreenCaptureConfig(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") return res.status(403).json({ error: "Unauthorized" });
    try {
      const data = await onlineExamService.getScreenCaptureConfig(req.params.attemptId, user.id);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load screen config" });
    }
  },

  /** Student: presigned upload URL for a screen frame. */
  async createScreenFrameUpload(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") return res.status(403).json({ error: "Unauthorized" });
    try {
      const data = await onlineExamService.createScreenFrameUpload(
        req.params.attemptId,
        user.id,
        user.schoolId,
        req.body?.mimeType
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to create frame upload" });
    }
  },

  /** Student: confirm a frame upload (notifies proctors). */
  async markScreenFrameUploaded(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") return res.status(403).json({ error: "Unauthorized" });
    try {
      const data = await onlineExamService.markScreenFrameUploaded(
        req.params.attemptId,
        req.params.frameId,
        user.id,
        req.body?.byteSize
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to confirm frame upload" });
    }
  },

  /** Staff: recent screen frames for an attempt (signed URLs). */
  async listProctorFrames(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.listProctorFrames(req.params.attemptId, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load frames" });
    }
  },

  /** Staff: manually mark an essay answer (null resets to pending). */
  async markEssayAnswer(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await onlineExamService.markEssayAnswer(
        req.params.attemptId,
        req.params.questionId,
        user.schoolId,
        req.body?.pointsAwarded ?? null,
        { id: user.id, role: user.role },
        req.body?.reason
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to mark essay answer" });
    }
  },

  /** Update retake policy for an exam. */
  async updateRetakePolicy(req: Request, res: Response) {
    const user = (req as any).user;
    if (!staffCanAuthor(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const exam = await onlineExamService.updateOnlineConfig(
        req.params.id,
        user.schoolId,
        { retakePolicy: req.body },
        { id: user.id, role: user.role }
      );
      res.json(exam);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to update retake policy" });
    }
  },
};
