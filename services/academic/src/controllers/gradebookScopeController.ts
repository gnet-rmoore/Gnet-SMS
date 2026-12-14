import type { Request, Response } from "express";
import { sendApiError } from "../../../shared/src/lib/apiError";
import { gradebookScopeService } from "../services/gradebookScopeService";

function parseMappings(body: any) {
  const raw = Array.isArray(body?.mappings) ? body.mappings : [];
  return raw
    .map((mapping: any) => ({
      assessment: String(mapping?.assessment || "").trim(),
      fromColumnId: String(mapping?.fromColumnId || "").trim(),
      toColumnId: String(mapping?.toColumnId || "").trim(),
    }))
    .filter(
      (mapping: any) =>
        mapping.assessment && mapping.fromColumnId && mapping.toColumnId
    );
}

export const gradebookScopeController = {
  /** Saved vs next structure document → how many stored grades would be hidden. */
  async preview(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const before =
        req.body?.before !== undefined
          ? typeof req.body.before === "string"
            ? req.body.before
            : JSON.stringify(req.body.before)
          : null;
      const after =
        req.body?.after !== undefined
          ? typeof req.body.after === "string"
            ? req.body.after
            : JSON.stringify(req.body.after)
          : null;
      if (!before || !after) {
        return res.status(400).json({
          error: "before and after structure documents are required",
        });
      }
      res.json(
        await gradebookScopeService.previewScopeRemoval({ schoolId, beforeRaw: before, afterRaw: after })
      );
    } catch (err: any) {
      sendApiError(res, err, "Failed to preview the scope change");
    }
  },

  /** Internal counterpart used by Identity before persisting a School update. */
  async internalPreview(req: Request, res: Response) {
    const { schoolId } = req.params;
    try {
      const before = req.body?.before ?? null;
      const after = req.body?.after ?? null;
      if (before == null || after == null) {
        return res.status(400).json({
          error: "before and after structure documents are required",
        });
      }
      res.json(
        await gradebookScopeService.previewScopeRemoval({
          schoolId,
          beforeRaw: typeof before === "string" ? before : JSON.stringify(before),
          afterRaw: typeof after === "string" ? after : JSON.stringify(after),
        })
      );
    } catch (err: any) {
      sendApiError(res, err, "Failed to preview the scope change");
    }
  },

  async migrate(req: Request, res: Response) {
    const { schoolId } = req.params;
    const user = (req as any).user;
    try {
      const mappings = parseMappings(req.body);
      if (!mappings.length) {
        return res.status(400).json({ error: "At least one mapping is required" });
      }
      res.json(
        await gradebookScopeService.migrate({
          schoolId,
          // Tenant callers always have a user; internal callers may pass one.
          actorId: user?.id || String(req.body?.actorId || "system"),
          mappings,
          apply: req.body?.apply === true,
          clamp: req.body?.clamp === true,
          entryIds: Array.isArray(req.body?.entryIds)
            ? req.body.entryIds.map(String)
            : undefined,
        })
      );
    } catch (err: any) {
      sendApiError(res, err, "Failed to migrate the scoped grades");
    }
  },
};
