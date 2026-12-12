import type { Request, Response } from "express";
import { assertTeacherCanAccessClassGroup } from "../lib/gradeAccess";
import { getClassroomById } from "../lib/classroomClient";
import prisma from "../lib/prisma";
import { documentBundleAuditService } from "../services/documentBundleAuditService";

export const documentBundleAuditController = {
  async log(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const classId = body.classId ? String(body.classId) : null;
      const examId = body.examId ? String(body.examId) : null;
      if (examId) {
        const exam = await prisma.exam.findFirst({
          where: { id: examId, schoolId },
          select: { id: true },
        });
        if (!exam) {
          return res.status(400).json({ error: "Exam not found for this school" });
        }
      }
      if (user?.role === "TEACHER" && classId) {
        await assertTeacherCanAccessClassGroup(user.id, classId, user.role);
      }
      if (user?.role === "TEACHER" && !classId) {
        return res.status(400).json({ error: "classId is required for a teacher bundle" });
      }
      if (classId) {
        const classroom = await getClassroomById(classId);
        if (!classroom || classroom.schoolId !== schoolId) {
          return res.status(400).json({ error: "Classroom not found for this school" });
        }
      }
      const kinds = Array.isArray(body.kinds)
        ? [...new Set(body.kinds.map(String))].filter((kind) =>
            ["GRADE_SHEET", "REPORT_CARD"].includes(kind)
          )
        : [];
      const row = await documentBundleAuditService.log({
        schoolId,
        actorId: user.id,
        examId,
        classId,
        kinds,
        studentCount: Math.max(0, Number(body.studentCount) || 0),
        fileCount: Math.max(0, Number(body.fileCount) || 0),
        bytes: Math.max(0, Number(body.bytes) || 0),
      });
      res.status(201).json({ id: row.id, at: row.createdAt });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to record the document bundle",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },

  async list(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const items = await documentBundleAuditService.list(
        schoolId,
        Number(req.query.limit) || 10
      );
      res.json({ items });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to load document bundles",
      });
    }
  },
};
