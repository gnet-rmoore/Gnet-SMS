import type { Request, Response } from "express";
import { examService } from "../services/examService";
import { gradeReleaseService } from "../services/gradeReleaseService";
import { gradesImportService } from "../services/gradesImportService";
import { gradeChangeRequestService } from "../services/gradeChangeRequestService";
import { isGradeImportRole } from "../domain/gradeImport";
import { EXAM_ROLES } from "../lib/examRoles";
import { actorHasCapability } from "../lib/capabilities";
import { assertParentLinked } from "../lib/identityClient";
import {
  getClassroomMembers,
  getClassroomsByMember,
} from "../lib/classroomClient";

/** Ported verbatim from src/server/controllers/examController.ts */
const FAMILY_ROLES = ["STUDENT", "PARENT"];

/** Strip exam configuration that families must never see. */
function familySafeExam<T extends Record<string, any>>(exam: T, role: string): T {
  if (!FAMILY_ROLES.includes(role) || !exam) return exam;
  const {
    kioskConfig: _kioskConfig,
    retakePolicy: _retakePolicy,
    paperStatus: _paperStatus,
    paperDueAt: _paperDueAt,
    proctorLevel: _proctorLevel,
    maxViolations: _maxViolations,
    schedulingWindowStartAt: _windowStart,
    schedulingWindowEndAt: _windowEnd,
    ...safe
  } = exam as any;
  return safe as T;
}

export const examController = {
  async getPendingGrades(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const page = Number(req.query.page) || 1;
      const limit = Number(req.query.limit) || 20;
      const pendingGrades = await examService.getPendingGrades(schoolId, {
        page,
        limit,
        compact: String(req.query.compact ?? "") === "1",
        includeAssessmentTotals: String(req.query.withTotals ?? "") === "1",
        includeFacets: String(req.query.withFacets ?? "") === "1",
        teacherId: req.query.teacherId ? String(req.query.teacherId) : null,
        classId: req.query.classId ? String(req.query.classId) : null,
      });
      res.json(pendingGrades);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to fetch pending grades",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async getTeacherGradeSubmissions(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const teacherId =
        user.role === "TEACHER" ? user.id : String(req.query.teacherId || user.id);
      if (!teacherId) {
        return res.status(400).json({ error: "teacherId is required" });
      }
      const rows = await examService.getTeacherGradeSubmissions(schoolId, teacherId, {
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 50,
        status: req.query.status ? String(req.query.status) : undefined,
      });
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({
        error: err.message || "Failed to fetch grade submissions",
      });
    }
  },

  async bulkReviewGradeEntries(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (
      !(await actorHasCapability(user, "action.grade_review.decide", [
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "VPI",
        "VPA",
      ]))
    ) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const result = await examService.bulkReviewGradeEntries(
        schoolId,
        { id: user.id, role: user.role, capabilities: user.capabilities },
        req.body
      );
      res.json(result);
    } catch (err: any) {
      const status = err.status || 500;
      res.status(status).json({
        error: err.message || "Failed to review grades",
        code: err.code,
      });
    }
  },

  async getExams(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const hasPaging = req.query.page != null || req.query.pageSize != null;
      const exams = await examService.getExams(schoolId, {
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
        q: req.query.q as string | undefined,
        status: req.query.status as string | undefined,
        periodId: req.query.periodId as string | undefined,
      });
      const role = (req as any).user?.role || "";
      if (hasPaging && exams && typeof exams === "object" && "items" in exams) {
        return res.json({
          ...exams,
          items: (exams as any).items.map((exam: any) => familySafeExam(exam, role)),
        });
      }
      res.json(
        Array.isArray(exams)
          ? exams.map((exam: any) => familySafeExam(exam, role))
          : familySafeExam(exams as any, role)
      );
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch exams" });
    }
  },

  async createExam(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const exam = await examService.createExam(schoolId, req.body);
      res.status(201).json(exam);
    } catch (err: any) {
      const status = err?.status || 500;
      res.status(status).json({ error: err?.message || "Failed to create exam" });
    }
  },

  async updateExam(req: Request, res: Response) {
    const { id } = req.params;
    const user = (req as any).user;

    if (!EXAM_ROLES.examAdmin.includes(user.role as any)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const exam = await examService.updateExam(id, req.body, { id: user.id, role: user.role });
      res.json(exam);
    } catch (err: any) {
      const status = err?.status || 500;
      res.status(status).json({
        error: err?.message || "Failed to update exam",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },

  async deleteExam(req: Request, res: Response) {
    const { id } = req.params;
    const user = (req as any).user;

    if (!EXAM_ROLES.examAdmin.includes(user.role as any)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const result = await examService.deleteExam(id, {
        hard: req.query.hard === "true",
        actorId: user.id,
      });
      res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      res.status(status).json({ error: err?.message || "Failed to delete exam" });
    }
  },

  async getExamById(req: Request, res: Response) {
    const { id } = req.params;
    try {
      const exam = await examService.getExamById(id);
      if (!exam) return res.status(404).json({ error: "Exam not found" });
      const user = (req as any).user;
      res.json(familySafeExam(exam as any, user?.role || ""));
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch exam" });
    }
  },

  async getTeacherClassrooms(req: Request, res: Response) {
    const { id: examId } = req.params;
    const user = (req as any).user;
    try {
      const classrooms = await examService.getTeacherClassrooms(examId, user.id, {
        role: user.role,
        schoolId: user.schoolId,
      });
      res.json(classrooms);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch teacher classrooms" });
    }
  },

  async getSubmissionsSummary(req: Request, res: Response) {
    const { id: examId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const summary = await examService.getSubmissionsSummary(examId);
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch submissions summary" });
    }
  },

  async getExamGrades(req: Request, res: Response) {
    const { id: examId } = req.params;
    const { classroomId, teacherId } = req.query as { classroomId: string; teacherId?: string };
    const user = (req as any).user;

    if (!classroomId) return res.status(400).json({ error: "Classroom ID is required" });

    try {
      const grades = await examService.getExamGrades(examId, classroomId, teacherId, {
        id: user.id,
        role: user.role,
      });
      res.json(grades);
    } catch (err: any) {
      const status = err?.status || 500;
      res.status(status).json({ error: err?.message || "Failed to fetch exam grades" });
    }
  },

  async upsertGradeEntry(req: Request, res: Response) {
    const { id: examId } = req.params;
    const user = (req as any).user;
    try {
      const gradeEntry = await examService.upsertGradeEntry(
        examId,
        user.id,
        user.schoolId,
        req.body,
        { role: user.role }
      );
      res.json(gradeEntry);
    } catch (err: any) {
      res
        .status(err.status || (err.message?.includes("locked") ? 403 : 500))
        .json({ error: err.message });
    }
  },

  async bulkUpsertGradeEntries(req: Request, res: Response) {
    const { id: examId } = req.params;
    const user = (req as any).user;
    try {
      const result = await examService.bulkUpsertGradeEntries(
        examId,
        user.id,
        user.schoolId,
        req.body,
        { role: user.role }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Bulk save failed" });
    }
  },

  async getComponentGrades(req: Request, res: Response) {
    const { schoolId } = req.params;
    const { classId, examComponentId, subjectId } = req.query as {
      classId?: string;
      examComponentId?: string;
      subjectId?: string;
    };
    if (!classId || !examComponentId) {
      return res
        .status(400)
        .json({ error: "classId and examComponentId are required" });
    }
    try {
      const user = (req as any).user;
      const grades = await examService.getComponentGrades(
        schoolId,
        classId,
        examComponentId,
        subjectId,
        { id: user.id, role: user.role }
      );
      res.json(grades);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to fetch grades" });
    }
  },

  async getAssessmentGrades(req: Request, res: Response) {
    const { schoolId } = req.params;
    const { classId, examComponentId, subjectId, periodId } = req.query as {
      classId?: string;
      examComponentId?: string;
      subjectId?: string;
      periodId?: string;
    };
    if (!classId || !examComponentId) {
      return res
        .status(400)
        .json({ error: "classId and examComponentId are required" });
    }
    try {
      const user = (req as any).user;
      const payload = await examService.getAssessmentGrades(
        schoolId,
        classId,
        examComponentId,
        subjectId,
        { id: user.id, role: user.role },
        periodId
      );
      res.json(payload);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to fetch assessment grades",
        ...(err.code ? { code: err.code } : {}),
        ...(err.details ? { details: err.details } : {}),
      });
    }
  },

  async syncGradebookStructureTemplate(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const result = await examService.syncGradebookStructureTemplate(schoolId, {
        force: req.body?.force === true,
        componentId: req.body?.componentId ? String(req.body.componentId) : null,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to sync gradebook structure template",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async getStructureColumnUsage(req: Request, res: Response) {
    const { schoolId } = req.params;
    const columnIds = String(req.query.columnIds || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    try {
      const usage = await examService.getStructureColumnUsage(schoolId, columnIds);
      res.json({ usage });
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to count grade entries",
      });
    }
  },

  async previewColumnFork(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const preview = await examService.previewColumnFork(schoolId, req.body || {});
      res.json(preview);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to preview column fork",
      });
    }
  },

  async forkStructureColumn(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    try {
      const result = await examService.forkStructureColumn(schoolId, user.id, req.body || {});
      res.json(result);
    } catch (err: any) {
      const status = err?.code === "P2002" ? 409 : err.status || 500;
      res.status(status).json({
        error:
          err?.code === "P2002"
            ? "A grade already exists in the target column for one of these students. Nothing was moved."
            : err.message || "Failed to fork column",
      });
    }
  },

  async bulkUpsertComponentGrades(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const result = await examService.bulkUpsertComponentGrades(
        user.id,
        req.params.schoolId,
        req.body,
        { role: user.role }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Bulk save failed" });
    }
  },

  async getGradeImportTemplate(req: Request, res: Response) {
    const user = (req as any).user;
    if (!isGradeImportRole(user?.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const payload = await gradesImportService.buildTemplate(
        req.params.schoolId,
        { id: user.id, role: user.role },
        req.query as Record<string, unknown>
      );
      res.json(payload);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to build grade import template",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async previewGradeImport(req: Request, res: Response) {
    const user = (req as any).user;
    if (!isGradeImportRole(user?.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await gradesImportService.previewImport(
        req.params.schoolId,
        { id: user.id, role: user.role },
        req.body
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to preview grade import",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async commitGradeImport(req: Request, res: Response) {
    const user = (req as any).user;
    if (!isGradeImportRole(user?.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await gradesImportService.commitImport(
        req.params.schoolId,
        { id: user.id, role: user.role },
        req.body
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to import grades",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async getStudentGrades(req: Request, res: Response) {
    const { studentId } = req.params;
    const user = (req as any).user;
    try {
      if (user.role === "STUDENT" && user.id !== studentId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      if (user.role === "PARENT" && !(await assertParentLinked(user.id, studentId))) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      // Teachers only see students they actually teach.
      if (user.role === "TEACHER") {
        const rooms = await getClassroomsByMember(
          user.id,
          ["TEACHER", "CO_TEACHER"],
          user.schoolId
        );
        const allowed = (
          await Promise.all(
            rooms.map((room) =>
              getClassroomMembers(room.id, "STUDENT")
                .then((members) => members.some((member) => member.userId === studentId))
                .catch(() => false)
            )
          )
        ).some(Boolean);
        if (!allowed) return res.status(403).json({ error: "Unauthorized" });
      }
      // Families may read their linked student's grades across a school link;
      // staff are always confined to their own tenant.
      const scopeSchoolId = ["STUDENT", "PARENT"].includes(user.role)
        ? undefined
        : user.schoolId || undefined;
      const grades = await examService.getStudentGrades(studentId, scopeSchoolId, {
        // Staff previews may see approved-but-unreleased marks; families may not.
        includeUnreleased: !["STUDENT", "PARENT"].includes(user.role),
        // F-07: stream eligibility is default-on for grade documents; callers
        // may explicitly opt out with `?streamEligible=0` or `=false`.
        streamEligible:
          req.query.streamEligible !== "0" && req.query.streamEligible !== "false",
      });
      res.json(grades);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to fetch grades" });
    }
  },

  async updateGradeEntryStatus(req: Request, res: Response) {
    const { id } = req.params;
    const user = (req as any).user;

    if (
      !(await actorHasCapability(user, "action.grade_review.decide", [
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "VPI",
        "VPA",
      ]))
    ) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const updated = await examService.updateGradeEntryStatus(
        id,
        { id: user.id, role: user.role, capabilities: user.capabilities },
        req.body
      );
      res.json(updated);
    } catch (err: any) {
      const status = err.status || 500;
      res.status(status).json({
        error: err.message || "Failed to update grade status",
        code: err.code,
      });
    }
  },

  async reopenGradeEntry(req: Request, res: Response) {
    const { id } = req.params;
    const user = (req as any).user;

    if (
      !(await actorHasCapability(user, "action.grade_review.decide", [
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "VPI",
        "VPA",
      ]))
    ) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      // One path: reopen is a one-record RETURN request. A second staff member
      // confirms it unless the school disabled second confirmation, in which
      // case it applies immediately (reason still required, still audited).
      const result = await gradeChangeRequestService.createRequest(
        {
          id: user.id,
          role: user.role,
          schoolId: user.schoolId,
          capabilities: user.capabilities,
          impersonatedBy: user.impersonatedBy,
          impersonationScope: user.impersonationScope,
        },
        String((req as any).resourceSchoolId || user.schoolId || ""),
        {
          action: "RETURN",
          reason: String(req.body?.reason || "").trim(),
          items: [{ gradeEntryId: id }],
        }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to reopen grade",
        code: err.code,
      });
    }
  },

  async releaseGrades(req: Request, res: Response) {
    const { id: examId } = req.params;
    const { isGradesReleased, force } = req.body;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const updated = isGradesReleased
        ? (await gradeReleaseService.release(user, examId, {
            scopeType: req.body.scopeType,
            scopeId: req.body.scopeId,
            classId: req.body.classId,
            subjectId: req.body.subjectId,
            force: force === true,
            excludeStudentIds: Array.isArray(req.body.excludeStudentIds)
              ? req.body.excludeStudentIds
              : undefined,
            reason: req.body.reason,
            includeComponent: req.body.includeComponent,
          })).exam
        : await gradeReleaseService.revokeExam(user, examId, req.body.reason);
      res.json(updated);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to release grades",
        ...(err.code ? { code: err.code } : {}),
        ...(err.readiness ? { readiness: err.readiness } : {}),
      });
    }
  },

  async releaseReadiness(req: Request, res: Response) {
    const { examId } = req.params;
    const user = (req as any).user;
    try {
      const readiness = await gradeReleaseService.readiness(user, examId, {
        scopeType: req.query.scopeType as string | undefined,
        scopeId: req.query.scopeId as string | undefined,
        classId: (req.query.classId as string | undefined) || null,
        subjectId: (req.query.subjectId as string | undefined) || null,
        includeComponent: req.query.includeComponent === "true",
      });
      res.json(readiness);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to compute release readiness",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async releaseScoped(req: Request, res: Response) {
    const { examId } = req.params;
    const user = (req as any).user;
    try {
      const result = await gradeReleaseService.release(user, examId, {
        scopeType: req.body?.scopeType,
        scopeId: req.body?.scopeId,
        classId: req.body?.classId,
        subjectId: req.body?.subjectId,
        force: req.body?.force,
        excludeStudentIds: req.body?.excludeStudentIds,
        reason: req.body?.reason,
        includeComponent: req.body?.includeComponent,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to release grades",
        ...(err.code ? { code: err.code } : {}),
        ...(err.readiness ? { readiness: err.readiness } : {}),
      });
    }
  },

  async revokeRelease(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const result = await gradeReleaseService.revoke(
        user,
        String(req.body.releaseId || ""),
        req.body.reason
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to revoke release",
        ...(err.code ? { code: err.code } : {}),
      });
    }
  },

  async releaseAudit(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    if (user.schoolId !== schoolId) return res.status(403).json({ error: "Unauthorized" });
    try {
      const [releases, audit] = await Promise.all([
        gradeReleaseService.listReleases(schoolId, {
          examId: req.query.examId as string | undefined,
          limit: Number(req.query.limit) || undefined,
        }),
        gradeReleaseService.listAudit(schoolId, {
          limit: Number(req.query.limit) || undefined,
        }),
      ]);
      res.json({ releases, audit });
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to load release history",
      });
    }
  },

  async processResults(req: Request, res: Response) {
    const { id: examId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const results = await examService.processResults(examId, {
        examComponentId: req.query.examComponentId
          ? String(req.query.examComponentId)
          : undefined,
        classId: req.query.classId ? String(req.query.classId) : undefined,
      });
      res.json(results);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  },

  async listGradeEditGrants(req: Request, res: Response) {
    try {
      const { gradeEditGrantService } = await import("../services/gradeEditGrantService");
      const rows = await gradeEditGrantService.list(req.params.schoolId, {
        teacherId: req.query.teacherId ? String(req.query.teacherId) : undefined,
        activeOnly: req.query.activeOnly === "true",
      });
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list grants" });
    }
  },

  async listMyGradeEditGrants(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { gradeEditGrantService } = await import("../services/gradeEditGrantService");
      const rows = await gradeEditGrantService.listMine(req.params.schoolId, user.id);
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list grants" });
    }
  },

  async createGradeEditGrant(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { gradeEditGrantService } = await import("../services/gradeEditGrantService");
      const row = await gradeEditGrantService.create(req.params.schoolId, req.body || {}, {
        id: user.id,
        role: user.role,
      });
      res.status(201).json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to create grant",
        code: err.code,
      });
    }
  },

  async revokeGradeEditGrant(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { gradeEditGrantService } = await import("../services/gradeEditGrantService");
      const row = await gradeEditGrantService.revoke(
        req.params.schoolId,
        req.params.grantId,
        { id: user.id, role: user.role }
      );
      res.json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to revoke grant" });
    }
  },

  async listExamSchedules(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const rows = await examScheduleService.listForExam(req.params.id, user.schoolId);
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list schedules" });
    }
  },

  async listSchoolExamSchedules(req: Request, res: Response) {
    try {
      const fromRaw = req.query.from as string | undefined;
      const toRaw = req.query.to as string | undefined;
      if (!fromRaw || !toRaw) {
        res.status(400).json({ error: "from and to are required", code: "INVALID_RANGE" });
        return;
      }
      const from = new Date(fromRaw);
      const to = new Date(toRaw);
      if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from) {
        res.status(400).json({ error: "Invalid date range", code: "INVALID_RANGE" });
        return;
      }
      if (to.getTime() - from.getTime() > 31 * 24 * 60 * 60 * 1000) {
        res.status(400).json({ error: "Range cannot exceed 31 days", code: "INVALID_RANGE" });
        return;
      }
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const rows = await examScheduleService.listForRange(req.params.schoolId, from, to);
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list schedules" });
    }
  },

  async createExamSchedule(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const row = await examScheduleService.createForExam(
        req.params.id,
        user.schoolId,
        user.id,
        { ...(req.body || {}), actorRole: user.role }
      );
      res.status(201).json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to create schedule",
        code: err.code,
        conflicts: err.conflicts,
      });
    }
  },

  async previewExamScheduleConflicts(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.previewConflicts(req.params.id, user.schoolId, req.body || {})
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to preview schedule conflicts",
        code: err.code,
        conflicts: err.conflicts,
      });
    }
  },

  async proposeAutoExamSchedule(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.proposeAutoSchedule(
          req.params.id,
          user.schoolId,
          req.body
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to propose an exam schedule",
        code: err.code,
        conflicts: err.conflicts,
      });
    }
  },

  async applyAutoExamSchedule(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.applyAutoSchedule(
          req.params.id,
          user.schoolId,
          user.id,
          req.body.proposals || [],
          { actorId: user.id, actorRole: user.role, overrides: req.body.overrides }
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to apply exam schedule",
        code: err.code,
        conflicts: err.conflicts,
      });
    }
  },

  async updateExamSchedule(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const row = await examScheduleService.updateFor(req.params.scheduleId, user.schoolId, {
        ...(req.body || {}),
        actorRole: user.role,
        actorId: user.id,
      });
      res.json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to update schedule",
        code: err.code,
        conflicts: err.conflicts,
      });
    }
  },

  async deleteExamSchedule(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const row = await examScheduleService.deleteFor(req.params.scheduleId, user.schoolId);
      res.json(row);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to delete schedule" });
    }
  },

  async listExamScheduleProctors(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const rows = await examScheduleService.listProctors(
        req.params.scheduleId,
        user.schoolId
      );
      res.json(rows);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to list proctors", code: err.code });
    }
  },

  async setExamScheduleProctors(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const rows = await examScheduleService.setProctors(
        req.params.scheduleId,
        user.schoolId,
        req.body?.proctors || [],
        { actorId: user.id, actorRole: user.role, overrides: req.body?.overrides }
      );
      res.json(rows);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to save proctors", code: err.code });
    }
  },

  async listExamVenues(req: Request, res: Response) {
    try {
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(await examScheduleService.listVenues(req.params.schoolId));
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list exam venues" });
    }
  },

  async createExamVenue(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      const venue = await examScheduleService.createVenue(req.params.schoolId, req.body, user.id);
      res.status(201).json(venue);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to create exam venue",
        code: err.code,
      });
    }
  },

  async updateExamVenue(req: Request, res: Response) {
    try {
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.updateVenue(
          req.params.schoolId,
          req.params.venueId,
          req.body
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to update exam venue",
        code: err.code,
      });
    }
  },

  async listExamScheduleSeats(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(await examScheduleService.listSeats(req.params.scheduleId, user.schoolId));
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list exam seats" });
    }
  },

  async previewExamScheduleSeats(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(await examScheduleService.previewSeats(req.params.scheduleId, user.schoolId));
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to preview exam seating",
        code: err.code,
      });
    }
  },

  async generateExamScheduleSeats(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.generateSeats(
          req.params.scheduleId,
          user.schoolId,
          user.id
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to generate exam seating",
        code: err.code,
      });
    }
  },

  async issueExamAdmitCards(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.issueCards(
          req.params.scheduleId,
          user.schoolId,
          user.id
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to issue admit cards",
        code: err.code,
      });
    }
  },

  async revokeExamAdmitCards(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.revokeCards(
          req.params.scheduleId,
          user.schoolId,
          user.id,
          req.body
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to revoke admit cards",
        code: err.code,
      });
    }
  },

  async sendExamAdmitCards(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.sendCardNotifications(req.params.scheduleId, user.schoolId)
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to send admit cards",
        code: err.code,
      });
    }
  },

  async verifyExamAdmitCard(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.verifyCard(req.params.code, user.schoolId)
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to verify admit card",
        code: err.code,
      });
    }
  },

  async checkInExamAdmitCard(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.checkInCard(
          req.params.code,
          user.schoolId,
          user.id
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to check in admit card",
        code: err.code,
      });
    }
  },

  /** A student's own cards (or a linked parent's), for the timetable page. */
  async listStudentAdmitCards(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examScheduleService } = await import("../services/examScheduleService");
      res.json(
        await examScheduleService.listStudentAdmitCards(
          req.params.studentId,
          user.schoolId,
          { id: user.id, role: user.role }
        )
      );
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to load admit cards",
        code: err.code,
      });
    }
  },

  /** Student files a score appeal for their own attempt (F-03). */
  async createScoreAppeal(req: Request, res: Response) {
    const user = (req as any).user;
    if (user.role !== "STUDENT") {
      return res.status(403).json({ error: "Only students can appeal a score" });
    }
    try {
      const { examAppealService } = await import("../services/examAppealService");
      const data = await examAppealService.createAppeal(
        req.params.attemptId,
        user.id,
        user.schoolId,
        { reason: req.body?.reason }
      );
      res.status(201).json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to file the appeal",
        code: err.code,
      });
    }
  },

  /** Reviewer queue of score appeals. */
  async listScoreAppeals(req: Request, res: Response) {
    try {
      const { examAppealService } = await import("../services/examAppealService");
      const rows = await examAppealService.listAppeals(req.params.schoolId, {
        status: req.query.status ? String(req.query.status) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to load appeals",
        code: err.code,
      });
    }
  },

  /** Accept/reject an appeal (optionally rescore). */
  async decideScoreAppeal(req: Request, res: Response) {
    try {
      const user = (req as any).user;
      const { examAppealService } = await import("../services/examAppealService");
      const data = await examAppealService.decideAppeal(req.params.id, {
        id: user.id,
        schoolId: req.params.schoolId,
        role: user.role,
      }, {
        decision: req.body?.decision,
        note: req.body?.note,
        rescore: req.body?.rescore,
      });
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({
        error: err.message || "Failed to decide the appeal",
        code: err.code,
      });
    }
  },
};
