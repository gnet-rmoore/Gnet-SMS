import type { Request, Response } from "express";
import {
  parseReportScopeQuery,
} from "../lib/gradeReviewReportScope";
import { gradeReviewReportService } from "../services/gradeReviewReportService";

const REPORT_SECTIONS = new Set([
  "overview",
  "submissions",
  "teachers",
  "students",
  "demographics",
  "performers",
  "audit",
  "recommendations",
  "honorroll",
  "promotion",
  "teacherperformance",
  "all",
]);

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function csvBlocks(value: unknown, path = "report"): string[] {
  if (Array.isArray(value)) {
    if (!value.length) return [`# ${path}`, "", ""];
    if (value.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
      const headers = [
        ...new Set(value.flatMap((item) => Object.keys(item as Record<string, unknown>))),
      ];
      return [
        `# ${path}`,
        headers.map(csvCell).join(","),
        ...value.map((item) =>
          headers
            .map((header) => csvCell((item as Record<string, unknown>)[header]))
            .join(",")
        ),
        "",
      ];
    }
    return [`# ${path}`, value.map(csvCell).join(","), ""];
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      csvBlocks(child, `${path}.${key}`)
    );
  }
  return [`${path},${csvCell(value)}`];
}

export const gradeReviewReportController = {
  async getReport(req: Request, res: Response) {
    const { schoolId } = req.params;
    const section = String(req.params.section || "overview").toLowerCase();
    try {
      if (!REPORT_SECTIONS.has(section)) {
        return res.status(400).json({
          error: "Unknown report section",
          code: "INVALID_SECTION",
        });
      }
      const scope = parseReportScopeQuery(req.query as Record<string, unknown>);
      const payload = await gradeReviewReportService.getReport(
        schoolId,
        scope,
        section
      );
      res.json(payload);
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to build the report",
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.details ? { details: err.details } : {}),
      });
    }
  },

  async exportReport(req: Request, res: Response) {
    const { schoolId } = req.params;
    const section = String(req.query.section || "all").toLowerCase();
    try {
      if (!REPORT_SECTIONS.has(section)) {
        return res.status(400).json({
          error: "Unknown report section",
          code: "INVALID_SECTION",
        });
      }
      const scope = parseReportScopeQuery(req.query as Record<string, unknown>);
      const payload = await gradeReviewReportService.getReport(
        schoolId,
        scope,
        section === "all" ? "all" : section
      );
      const meta = [
        `School,${csvCell(payload.scope.schoolName)}`,
        `Report,${csvCell(
          payload.scope.scopeType === "YEAR"
            ? "Year"
            : payload.scope.scopeType === "COMPONENT"
              ? payload.scope.componentLabel
              : payload.scope.periodLabel
        )}`,
        `Scope,${csvCell(payload.scope.periodKindLabel)}`,
        `Academic year,${csvCell(payload.scope.schoolYearKey)}`,
        `Generated,${csvCell(payload.generatedAt)}`,
        `Threshold,${csvCell(payload.threshold)}`,
        `Mode,${csvCell(payload.scope.statusMode)}`,
        `Filters,${csvCell(JSON.stringify(payload.scope.filters))}`,
        "",
      ];
      const body = csvBlocks(payload.data, section);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="GNET_GradeReview_${section}_${payload.scope.schoolYearKey || "year"}.csv"`
      );
      res.send([...meta, ...body].join("\r\n"));
    } catch (err: any) {
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to export the report",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  },
};
