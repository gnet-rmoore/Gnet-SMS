import type { Response } from "express";
import { parentStudentLinkService } from "../services/parentStudentLinkService";
import { canManageParentStudentLinks } from "../domain/parentStudentLink";

function errorStatus(err: any): number {
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 600) return err.status;
  return 500;
}

function sendError(res: Response, err: any) {
  return res.status(errorStatus(err)).json({
    error: err?.message || "Parent-student link request failed",
    code: err?.code || "PARENT_STUDENT_LINK_FAILED",
  });
}

function assertManager(req: any, schoolId: string) {
  if (!canManageParentStudentLinks(req.user, schoolId)) {
    throw Object.assign(new Error("Forbidden: Insufficient privileges"), {
      code: "FORBIDDEN",
      status: 403,
    });
  }
}

export const parentStudentLinkController = {
  async listParents(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.listCandidateParents(schoolId, {
          q: req.query.q ? String(req.query.q) : undefined,
          page: req.query.page,
          pageSize: req.query.pageSize,
        })
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },

  async listStudents(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.listCandidateStudents(schoolId, {
          q: req.query.q ? String(req.query.q) : undefined,
          page: req.query.page,
          pageSize: req.query.pageSize,
          parentId: req.query.parentId ? String(req.query.parentId) : undefined,
        })
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },

  async listChildren(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.listParentChildren(
          schoolId,
          String(req.params.parentId || "")
        )
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },

  async listParentsForStudent(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.listStudentParents(
          schoolId,
          String(req.params.studentId || "")
        )
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },

  async link(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.linkParentStudents(
          schoolId,
          { id: String(req.user?.id || ""), role: req.user?.role },
          String(req.body?.parentId || ""),
          req.body?.studentIds as string[]
        )
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },

  async unlink(req: any, res: Response) {
    try {
      const schoolId = String(req.params.schoolId || "");
      assertManager(req, schoolId);
      return res.json(
        await parentStudentLinkService.unlinkParentStudents(
          schoolId,
          { id: String(req.user?.id || ""), role: req.user?.role },
          String(req.body?.parentId || ""),
          req.body?.studentIds as string[],
          req.body?.reason
        )
      );
    } catch (err: any) {
      return sendError(res, err);
    }
  },
};
