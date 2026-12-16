import type { Request, Response } from "express";
import { assertTeacherCanAccessClassGroup } from "../lib/gradeAccess";
import { documentRosterService } from "../services/documentRosterService";

export const documentRosterController = {
  async getRoster(req: Request, res: Response) {
    const { examId, classId } = req.params;
    const user = (req as any).user;
    try {
      if (user?.role === "TEACHER") {
        await assertTeacherCanAccessClassGroup(user.id, classId, user.role);
      }
      const streamRaw = String(req.query.stream || "").toUpperCase();
      if (streamRaw && streamRaw !== "ARTS" && streamRaw !== "SCIENCE") {
        return res.status(400).json({ error: "stream must be ARTS or SCIENCE" });
      }
      const stream =
        streamRaw === "ARTS" || streamRaw === "SCIENCE" ? streamRaw : null;
      const rawAssessmentIds = req.query.assessmentIds;
      // Accept both repeated params (?assessmentIds=a&assessmentIds=b) and a
      // comma list; ignore any object-shaped input instead of stringifying it.
      const assessmentIds = [
        ...new Set(
          (Array.isArray(rawAssessmentIds)
            ? rawAssessmentIds
            : typeof rawAssessmentIds === "string"
              ? rawAssessmentIds.split(",")
              : []
          )
            .map((id) => (typeof id === "string" ? id.trim() : ""))
            .filter(Boolean)
        ),
      ];
      if (assessmentIds.length > 6) {
        return res.status(400).json({ error: "assessmentIds is limited to 6" });
      }
      // Family-facing copies are always released-only; staff may opt out.
      const FAMILY_ROLES = ["PARENT", "STUDENT", "GUARDIAN"];
      const role = String(user?.role || "").toUpperCase();
      const requested = String(req.query.includeUnreleased ?? "").toLowerCase();
      const includeUnreleased =
        !FAMILY_ROLES.includes(role) &&
        requested !== "false" &&
        requested !== "0";
      const payload = await documentRosterService.getRoster({
        schoolId: user.schoolId,
        examId,
        classId,
        cursor: req.query.cursor ? String(req.query.cursor) : null,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
        stream,
        types: req.query.types ? String(req.query.types) : null,
        assessmentIds,
        includeUnreleased,
      });
      res.json(payload);
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to load the document roster",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },
};
