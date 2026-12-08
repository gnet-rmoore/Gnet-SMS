import type { Request, Response } from "express";
import prisma from "../lib/prisma";
import { assertParentLinked } from "../lib/identityClient";
import { appBaseUrl } from "../lib/appUrl";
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
