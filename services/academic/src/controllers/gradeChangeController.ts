import type { Request, Response } from "express";
import { gradeRecordsService } from "../services/gradeRecordsService";
import { gradeChangeRequestService } from "../services/gradeChangeRequestService";
import {
  canAccessGradeRecords,
  canEditApprovedScore,
  type GradeChangeAction,
} from "../domain/gradeChangeRequest";

function actorFrom(req: Request) {
  const user = (req as any).user;
  return {
    id: user.id,
    role: user.role,
    schoolId: user.schoolId,
    capabilities: user.capabilities,
    impersonatedBy: user.impersonatedBy,
    impersonationScope: user.impersonationScope,
  };
}

function sendError(res: Response, err: any, fallback: string) {
  const status = Number(err?.status) || 500;
  return res.status(status).json({
    error: err?.message || fallback,
    ...(err?.code ? { code: err.code } : {}),
    ...(err?.matchCount != null ? { matchCount: err.matchCount } : {}),
    ...(err?.changedCount != null ? { changedCount: err.changedCount } : {}),
    ...(err?.requestId ? { requestId: err.requestId } : {}),
  });
}

export const gradeChangeController = {
  async listRecords(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      const result = await gradeRecordsService.listGradeRecords(
        req.params.schoolId,
        req.query as Record<string, unknown>,
        actor,
        canAccessGradeRecords(actor)
      );
      res.json(result);
    } catch (err: any) {
      sendError(res, err, "Failed to load grade records");
    }
  },

  async createRequest(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      const result = await gradeChangeRequestService.createRequest(
        actor,
        req.params.schoolId,
        {
          action: String(req.body.action).toUpperCase() as GradeChangeAction,
          reason: req.body.reason,
          items: req.body.items,
          filter: req.body.filter || null,
          submissionBatchIds: req.body.submissionBatchIds,
          groupKey: req.body.groupKey || null,
        }
      );
      res.status(result.applied ? 200 : 201).json(result);
    } catch (err: any) {
      sendError(res, err, "Failed to create the grade change request");
    }
  },

  async listRequests(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      const result = await gradeChangeRequestService.listRequests(actor, req.params.schoolId, {
        view: (req.query.view as any) || undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        page: Number(req.query.page) || undefined,
        limit: Number(req.query.limit) || undefined,
      });
      res.json(result);
    } catch (err: any) {
      sendError(res, err, "Failed to load grade change requests");
    }
  },

  async getRequest(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      res.json(await gradeChangeRequestService.getRequest(req.params.id, actor));
    } catch (err: any) {
      sendError(res, err, "Failed to load the grade change request");
    }
  },

  async confirmRequest(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      const result = await gradeChangeRequestService.confirmRequest(req.params.id, actor, {
        note: req.body?.note,
      });
      res.json(result);
    } catch (err: any) {
      sendError(res, err, "Failed to confirm the grade change request");
    }
  },

  async declineRequest(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      res.json(
        await gradeChangeRequestService.declineRequest(req.params.id, actor, {
          note: req.body?.note,
        })
      );
    } catch (err: any) {
      sendError(res, err, "Failed to decline the grade change request");
    }
  },

  async cancelRequest(req: Request, res: Response) {
    const actor = actorFrom(req);
    try {
      res.json(await gradeChangeRequestService.cancelRequest(req.params.id, actor));
    } catch (err: any) {
      sendError(res, err, "Failed to cancel the grade change request");
    }
  },

  async overrideScore(req: Request, res: Response) {
    const actor = actorFrom(req);
    if (!canEditApprovedScore(actor)) {
      return res.status(403).json({ error: "You cannot edit approved scores.", code: "FORBIDDEN" });
    }
    try {
      const updated = await gradeChangeRequestService.overrideScore(req.params.id, actor, {
        score: req.body.score,
        reason: req.body.reason,
      });
      res.json(updated);
    } catch (err: any) {
      sendError(res, err, "Failed to update the score");
    }
  },
};
