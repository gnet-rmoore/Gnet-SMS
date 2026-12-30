import type { Request, Response } from "express";
import { gradesheetArtifactService } from "../services/gradesheetArtifactService";

/** A-28: persist and download versioned, release-gated document PDFs. */
export const gradesheetArtifactController = {
  async store(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const result = await gradesheetArtifactService.store({
        verificationCode: String(req.params.code || ""),
        documentType: String(req.params.documentType || ""),
        pdf: String(req.body?.pdfBase64 || ""),
        schoolId: user.schoolId,
        actor: { id: user.id, role: user.role, schoolId: user.schoolId },
      });
      res.status(201).json(result);
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to store document artifact",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },

  async download(req: Request, res: Response) {
    const user = (req as any).user;
    try {
      const result = await gradesheetArtifactService.download({
        verificationCode: String(req.params.code || ""),
        documentType: String(req.params.documentType || ""),
        schoolId: user.schoolId,
        viewer: { id: user.id, role: user.role, schoolId: user.schoolId },
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${result.fileName}"`);
      res.setHeader("X-Document-Sha256", result.sha256);
      res.setHeader("Cache-Control", "private, no-store");
      res.send(result.pdf);
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to download document",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },
};
