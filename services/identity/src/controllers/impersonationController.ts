import type { Request, Response } from "express";
import { schoolImpersonationService } from "../services/schoolImpersonationService";

function actorFrom(req: Request) {
  const user = (req as any).user || {};
  return {
    id: String(user.id || ""),
    role: String(user.role || ""),
    schoolId: user.schoolId ?? null,
    impersonatedBy: user.impersonatedBy ?? null,
    capabilities: Array.isArray(user.capabilities) ? user.capabilities : null,
    email: user.email ?? null,
    name: user.name ?? null,
  };
}

/** The identity error handler always answers 500, so map expected errors here. */
function sendErr(res: Response, err: any, fallback: string) {
  return res.status(Number(err?.status) || 500).json({
    error: err?.message || fallback,
    ...(err?.code ? { code: err.code } : {}),
  });
}

export const impersonationController = {
  async impersonateTeacher(req: Request, res: Response) {
    try {
      res.json(
        await schoolImpersonationService.startForTeacher({
          schoolId: req.params.schoolId,
          teacherId: req.params.teacherId,
          body: {
            reason: req.body?.reason,
            minutes: req.body?.minutes,
          },
          actor: actorFrom(req),
          req,
        })
      );
    } catch (err: any) {
      sendErr(res, err, "Failed to start impersonation");
    }
  },

  async end(req: Request, res: Response) {
    try {
      res.json(
        await schoolImpersonationService.end(
          actorFrom(req),
          { impersonationId: req.body?.impersonationId },
          req
        )
      );
    } catch (err: any) {
      sendErr(res, err, "Failed to end impersonation");
    }
  },
};
