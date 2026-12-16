import type { Request, Response } from "express";
import { gradebookDuplicatesService } from "../services/gradebookDuplicatesService";

function actorFrom(req: Request) {
  const user = (req as any).user;
  return {
    id: user.id,
    role: user.role,
    schoolId: user.schoolId,
    capabilities: user.capabilities,
  };
}

/**
 * The academic Express error handler always answers 500, so expected 4xx
 * errors must be mapped here (same pattern as gradeChangeController).
 */
function sendError(res: Response, err: any, fallback: string) {
  const status = Number(err?.status) || 500;
  return res.status(status).json({
    error: err?.message || fallback,
    ...(err?.code ? { code: err.code } : {}),
    ...(err?.skipped ? { skipped: err.skipped } : {}),
  });
}

export const gradebookDuplicatesController = {
  async list(req: Request, res: Response) {
    try {
      const data = await gradebookDuplicatesService.listDuplicates(
        req.params.schoolId,
        req.query as any,
        actorFrom(req)
      );
      res.json(data);
    } catch (err: any) {
      sendError(res, err, "Failed to load gradebook duplicates");
    }
  },

  async deleteCopy(req: Request, res: Response) {
    try {
      const data = await gradebookDuplicatesService.deleteGradebook(
        req.params.schoolId,
        req.params.batchId,
        { reason: String(req.body?.reason || "") },
        actorFrom(req)
      );
      res.json(data);
    } catch (err: any) {
      sendError(res, err, "Failed to delete the gradebook copy");
    }
  },

  async restore(req: Request, res: Response) {
    try {
      const data = await gradebookDuplicatesService.restoreArchive(
        req.params.schoolId,
        req.params.archiveId,
        { note: req.body?.note ? String(req.body.note) : undefined },
        actorFrom(req)
      );
      res.json(data);
    } catch (err: any) {
      sendError(res, err, "Failed to restore the gradebook copy");
    }
  },
};
