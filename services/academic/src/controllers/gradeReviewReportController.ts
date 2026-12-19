import type { Request, Response } from "express";
import {
  parseReportScopeQuery,
} from "../lib/gradeReviewReportScope";
import { gradeReviewReportService } from "../services/gradeReviewReportService";
import { sendApiError } from "../../../shared/src/lib/apiError";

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

/**
 * Spreadsheet apps execute cells that start with =, +, -, @, tab or CR. Prefix
 * an apostrophe so a student name like `=HYPERLINK(...)` is exported as text.
 */
function neutralizeFormula(raw: string): string {
  return /^\s*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  const safe = neutralizeFormula(raw);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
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
      sendApiError(res, err, "Failed to build the report");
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
      const safeYear = String(payload.scope.schoolYearKey || "year").replace(
        /[^A-Za-z0-9._-]+/g,
        "_"
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="GNET_GradeReview_${section}_${safeYear}.csv"`
      );
      res.send([...meta, ...body].join("\r\n"));
    } catch (err: any) {
      sendApiError(res, err, "Failed to export the report");
    }
  },
};
