import type { Request, Response } from "express";
import prisma from "../lib/prisma";
import { assertParentLinked, getIdentityUser, getIdentityUsersByIds } from "../lib/identityClient";
import { getClassroomMembers } from "../lib/classroomClient";
import { assertTeacherCanAccessClassGroup } from "../lib/gradeAccess";
import { gradeReleaseService } from "../services/gradeReleaseService";
import { appBaseUrl } from "../lib/appUrl";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import { gradesheetVerificationService } from "../services/gradesheetVerificationService";

export const gradesheetVerificationController = {
  /**
   * Issue (or fetch) the verification code for one student's grade sheet.
   * Mirrors the grade sheet PDF authorization: student self, linked parent,
   * or staff.
   */
  async issue(req: Request, res: Response) {
    const { examId } = req.params;
    const user = (req as any).user;
    const { studentId, assessmentIds } = (req.body || {}) as {
      studentId?: unknown;
      assessmentIds?: unknown;
    };

    try {
      if (!studentId || typeof studentId !== "string") {
        return res.status(400).json({ error: "studentId is required" });
      }
      if (user.role === "STUDENT" && user.id !== studentId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      if (user.role === "PARENT" && !(await assertParentLinked(user.id, studentId))) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      if (["STUDENT", "PARENT"].includes(user.role)) {
        // GradeScopeRelease is the source of truth; the Exam mirror misses
        // component/period releases and per-student exclusions.
        const exam = await prisma.exam.findFirst({
          where: { id: examId, schoolId: user.schoolId },
          select: { examComponentId: true },
        });
        if (!exam) {
          return res.status(404).json({ error: "Exam not found" });
        }
        const examComponent = exam.examComponentId
          ? await prisma.examComponent.findUnique({
              where: { id: exam.examComponentId },
              select: { periodId: true },
            })
          : null;
        const releases = await gradeReleaseService.releasesForStudent(
          studentId,
          user.schoolId
        );
        const entries = await prisma.gradeEntry.findMany({
          where: {
            studentId,
            schoolId: user.schoolId,
            OR: [
              { examId },
              ...(exam.examComponentId
                ? [{ examComponentId: exam.examComponentId }]
                : []),
            ],
          },
          select: {
            studentId: true,
            schoolId: true,
            classId: true,
            subjectId: true,
            examId: true,
            examComponentId: true,
            status: true,
            examComponent: { select: { periodId: true } },
          },
        });
        const visible = entries.some((entry) =>
          isGradeVisibleToFamily(
            {
              studentId: entry.studentId,
              schoolId: entry.schoolId,
              classId: entry.classId,
              subjectId: entry.subjectId,
              examId: entry.examId,
              examComponentId: entry.examComponentId,
              periodId:
                entry.examComponent?.periodId ?? examComponent?.periodId ?? null,
              status: entry.status,
            },
            releases
          )
        );
        if (!visible) {
          return res.status(403).json({ error: "Grades for this exam have not been released yet" });
        }
      } else {
        const student = await getIdentityUser(studentId);
        if (!student || student.schoolId !== user.schoolId) {
          return res.status(403).json({ error: "Unauthorized" });
        }
      }

      const ids = Array.isArray(assessmentIds)
        ? [
            ...new Set(
              assessmentIds
                .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
                .map((x) => x.trim())
            ),
          ].slice(0, 20)
        : [];
      if (ids.length) {
        const count = await prisma.examComponent.count({
          where: { id: { in: ids }, schoolId: user.schoolId },
        });
        if (count !== ids.length) {
          return res.status(400).json({ error: "Unknown assessment" });
        }
      }

      const row = await gradesheetVerificationService.issueFor({
        schoolId: user.schoolId,
        studentId,
        examId,
        assessmentIds: ids,
        issuedBy: user.id,
      });
      res.json({
        code: row.code,
        url: `${appBaseUrl()}/verify/gradesheet/${encodeURIComponent(row.code)}`,
      });
    } catch (err: any) {
      res.status(err?.status || 500).json({ error: err?.message || "Failed to issue verification" });
    }
  },

  /** Batched QR issuance for a class document bundle. */
  async issueBulk(req: Request, res: Response) {
    const { examId } = req.params;
    const user = (req as any).user;
    const body = (req.body || {}) as {
      studentIds?: unknown;
      assessmentIds?: unknown;
      classId?: unknown;
    };
    try {
      const classId = body.classId ? String(body.classId) : null;
      if (!classId) {
        return res.status(400).json({ error: "classId is required" });
      }
      if (user?.role === "TEACHER") {
        await assertTeacherCanAccessClassGroup(user.id, classId, user.role);
      }
      const requestedIds = Array.isArray(body.studentIds)
        ? [
            ...new Set(
              body.studentIds
                .filter((id): id is string => typeof id === "string" && Boolean(id.trim()))
                .map((id) => id.trim())
            ),
          ]
        : [];
      if (!requestedIds.length) {
        return res.status(400).json({ error: "studentIds is required" });
      }
      if (requestedIds.length > 200) {
        return res.status(400).json({ error: "At most 200 students per bulk request" });
      }
      const studentIds = requestedIds;
      const users = await getIdentityUsersByIds(studentIds);
      const foreign = studentIds.filter((id) => {
        const student = users.get(id);
        return !student || student.schoolId !== user.schoolId;
      });
      if (foreign.length) {
        return res.status(403).json({
          error: "One or more students do not belong to this school",
          code: "STUDENT_TENANT_MISMATCH",
        });
      }
      const classMembers = await getClassroomMembers(classId, "STUDENT");
      const classMemberIds = new Set(classMembers.map((member) => member.userId));
      const outsideClass = studentIds.filter((id) => !classMemberIds.has(id));
      if (outsideClass.length) {
        return res.status(403).json({
          error: "One or more students are not in this class",
          code: "STUDENT_NOT_IN_CLASS",
        });
      }
      const assessmentIds = Array.isArray(body.assessmentIds)
        ? [
            ...new Set(
              body.assessmentIds
                .filter((id): id is string => typeof id === "string" && Boolean(id.trim()))
                .map((id) => id.trim())
            ),
          ].slice(0, 20)
        : [];
      if (assessmentIds.length) {
        const count = await prisma.examComponent.count({
          where: { id: { in: assessmentIds }, schoolId: user.schoolId },
        });
        if (count !== assessmentIds.length) {
          return res.status(400).json({ error: "Unknown assessment" });
        }
      }
      const result = await gradesheetVerificationService.issueManyFor({
        schoolId: user.schoolId,
        studentIds,
        examId,
        assessmentIds,
        issuedBy: user.id,
      });
      const base = appBaseUrl();
      res.json({
        ...result,
        codes: result.codes.map((item) => ({
          ...item,
          url: `${base}/verify/gradesheet/${encodeURIComponent(item.code)}`,
        })),
      });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to issue verification codes",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },

  /** Public QR lookup. Never returns marks or personal contact data. */
  async verify(req: Request, res: Response) {
    try {
      const result = await gradesheetVerificationService.verify(
        String(req.params.code || "")
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Verification failed" });
    }
  },
};
