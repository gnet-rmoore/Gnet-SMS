import type { Request, Response } from "express";
import { examPaperService } from "../services/examPaperService";

const REVIEWER_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];
const TEACHER_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA", "TEACHER"];

function isReviewer(role: string) {
  return role === "SUPER_ADMIN" || REVIEWER_ROLES.includes(role);
}

export const examPaperController = {
  async getPaper(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role) && !["STUDENT", "PARENT"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      // Students/parents get limited view via online exams list; full paper for staff
      if (["STUDENT", "PARENT"].includes(user.role)) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      const data = await examPaperService.getPaperView(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to load paper" });
    }
  },

  async claimPaper(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.claimPaper(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role },
        req.body || {}
      );
      res.status(201).json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to claim paper", code: err.code });
    }
  },

  async updatePaper(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.updateDraft(
        req.params.id,
        user.schoolId,
        user.id,
        req.body || {},
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to update paper", code: err.code });
    }
  },

  async presignPdf(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.presignPdf(
        req.params.id,
        user.schoolId,
        user.id,
        String(req.body?.fileName || "paper.pdf"),
        String(req.body?.mimeType || "application/pdf"),
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to presign" });
    }
  },

  async confirmPdf(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.confirmPdf(
        req.params.id,
        user.schoolId,
        user.id,
        req.body,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to confirm PDF" });
    }
  },

  async clearPdf(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.clearPdf(
        req.params.id,
        user.schoolId,
        user.id,
        req.body?.baseContentVersion ?? req.query.baseContentVersion,
        { id: user.id, role: user.role }
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to clear PDF" });
    }
  },

  async duplicate(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.duplicate(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role },
        { title: req.body?.title }
      );
      res.status(201).json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to duplicate paper", code: err.code });
    }
  },

  async submit(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.submit(
        req.params.id,
        user.schoolId,
        user.id,
        { id: user.id, role: user.role },
        req.body?.baseContentVersion
      );
      res.json(data);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to submit", code: err.code });
    }
  },

  async listPending(req: Request, res: Response) {
    const user = (req as any).user;
    if (!isReviewer(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const rows = await examPaperService.listPendingEnriched(req.params.schoolId, {
        ...(req.query as any),
        reviewerId: user.id,
      });
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list" });
    }
  },

  async review(req: Request, res: Response) {
    const user = (req as any).user;
    if (!isReviewer(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.review(
        req.params.packageId,
        user.schoolId,
        user.id,
        req.body,
        user.role
      );
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to review" });
    }
  },

  async pdfDownload(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const data = await examPaperService.pdfDownloadUrl(req.params.id, user.schoolId);
      res.json(data);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to get PDF" });
    }
  },

  async setRoster(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const rows = await examPaperService.setRoster(
        req.params.id,
        user.schoolId,
        req.body?.entries || [],
        { id: user.id, role: user.role },
        req.body?.baseContentVersion
      );
      res.json(rows);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to save roster", code: err.code });
    }
  },

  async listRevisions(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const rows = await examPaperService.listRevisions(req.params.id, user.schoolId);
      res.json(rows);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Failed to list revisions" });
    }
  },

  async getRevision(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const row = await examPaperService.getRevision(
        req.params.id,
        user.schoolId,
        req.params.revisionId
      );
      res.json(row);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to load version", code: err.code });
    }
  },

  async restoreRevision(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await examPaperService.restoreRevision(
        req.params.id,
        user.schoolId,
        user.id,
        req.params.revisionId,
        { id: user.id, role: user.role },
        req.body?.baseContentVersion,
        { force: req.body?.force, reason: req.body?.reason }
      );
      res.json(result);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to restore version", code: err.code });
    }
  },
  async withdraw(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await examPaperService.withdraw(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role },
        {
          reason: req.body?.reason,
          baseContentVersion: req.body?.baseContentVersion,
        }
      );
      res.json(result);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to withdraw paper", code: err.code });
    }
  },

  async reopen(req: Request, res: Response) {
    const user = (req as any).user;
    if (!TEACHER_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    try {
      const result = await examPaperService.reopen(
        req.params.id,
        user.schoolId,
        { id: user.id, role: user.role },
        {
          reason: req.body?.reason,
          force: req.body?.force,
          baseContentVersion: req.body?.baseContentVersion,
        }
      );
      res.json(result);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to reopen paper", code: err.code });
    }
  },

  async reopenPackage(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const result = await examPaperService.reopenPackage(
        req.params.packageId,
        user.schoolId,
        { id: user.id, role: user.role },
        {
          reason: req.body?.reason,
          force: req.body?.force,
          baseContentVersion: req.body?.baseContentVersion,
        }
      );
      res.json(result);
    } catch (err: any) {
      res
        .status(err.status || 500)
        .json({ error: err.message || "Failed to reopen paper", code: err.code });
    }
  },
};
