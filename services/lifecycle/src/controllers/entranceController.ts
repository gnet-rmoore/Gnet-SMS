import type { Request, Response } from "express";
import { entranceService } from "../services/entranceService";
import { allowRequest } from "../domain/admissionReporting";

function limited(req: Request, res: Response, key: string, limit: number): boolean {
  const ip = String(req.ip || "unknown");
  if (allowRequest(`${key}:${ip}`, limit)) return false;
  res.status(429).json({ error: "Too many requests. Try again shortly." });
  return true;
}

export const entranceController = {
  async getEntrance(req: Request, res: Response) {
    try {
      if (limited(req, res, "entrance-view", 30)) return;
      const result = await entranceService.getPublicEntrance(String(req.params.token || ""));
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async book(req: Request, res: Response) {
    try {
      if (limited(req, res, "entrance-mutate", 10)) return;
      const result = await entranceService.reschedule(
        String(req.params.token || ""),
        String(req.body?.slotId || ""),
        "BOOK"
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async reschedule(req: Request, res: Response) {
    try {
      if (limited(req, res, "entrance-mutate", 10)) return;
      const result = await entranceService.reschedule(
        String(req.params.token || ""),
        String(req.body?.slotId || ""),
        "RESCHEDULE"
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },

  async cancel(req: Request, res: Response) {
    try {
      if (limited(req, res, "entrance-mutate", 10)) return;
      const result = await entranceService.cancel(String(req.params.token || ""));
      res.json(result);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
  },
};
