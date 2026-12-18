/**
 * Formatted Excel export for Grade Review Reports.
 *
 * Excel carries structure and formatting that CSV cannot: several sheets,
 * a title row per sheet, header rows with an auto-filter and sensible column
 * widths. (Cell colours and charts are Excel features SheetJS does not write;
 * the styled HTML report covers charts and the chart/table toggle.)
 */
import * as XLSX from "xlsx";
import type {
  GradeReviewReportSections,
  ResolvedReportScope,
  SchoolRecommendation,
} from "../reportTypes";

type SheetSpec = {
  name: string;
  title: string;
  headers: string[];
  rows: Array<Array<unknown>>;
  widths?: number[];
};

/** Excel sheet names: max 31 chars, no []:*?/\. */
export function safeSheetName(name: string): string {
  return String(name || "Sheet").replace(/[\[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet";
}

function cellValue(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return String(value);
}

function toWorksheet(spec: SheetSpec): XLSX.WorkSheet {
  const aoa: unknown[][] = [
    [spec.title],
    [],
    spec.headers,
    ...spec.rows.map((row) => row.map(cellValue)),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet["!cols"] = (spec.widths || spec.headers.map(() => 18)).map((wch) => ({ wch }));
  if (spec.headers.length > 1) {
    sheet["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: spec.headers.length - 1 } },
    ];
  }
  if (spec.rows.length) {
    sheet["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 2, c: 0 },
        e: { r: 2 + spec.rows.length, c: spec.headers.length - 1 },
      }),
    };
  }
  return sheet;
}

export function buildExcelReport(input: {
  scope?: ResolvedReportScope;
  sections: Partial<GradeReviewReportSections>;
  recommendations?: SchoolRecommendation[];
  generatedAt?: string;
}): XLSX.WorkBook {
  const { scope, sections } = input;
  const submission = sections.submission;
  const passFail = sections.passFail;
  const audit = sections.audit;
  const recommendations = input.recommendations ?? sections.recommendations ?? [];
  const sheets: SheetSpec[] = [];

  sheets.push({
    name: "Summary",
    title: `Grade Review Report · ${scope?.schoolName || "School"} · ${scope?.schoolYearLabel || scope?.schoolYearKey || "Active year"}`,
    headers: ["Metric", "Value"],
    widths: [32, 40],
    rows: [
      ["Scope", scope?.componentLabel || scope?.periodLabel || "Term"],
      ["Grade mode", scope?.statusMode || "OFFICIAL"],
      ["Pass mark", `${scope?.threshold ?? passFail?.threshold ?? ""}%`],
      ["Generated", input.generatedAt || new Date().toISOString()],
      ...Object.entries(scope?.filters || {})
        .filter(([, value]) => Boolean(value))
        .map(([key, value]) => [`Filter · ${key}`, String(value)]),
      ["Submitted cells %", submission?.submittedPct ?? ""],
      ["Expected cells", submission?.expectedCells ?? ""],
      ["Submitted cells", submission?.submittedCells ?? ""],
      ["Roster", passFail?.roster ?? ""],
      ["Graded", passFail?.graded ?? ""],
      ["Passed", passFail?.passed ?? ""],
      ["Failed", passFail?.failed ?? ""],
      ["Ungraded", passFail?.ungraded ?? ""],
      ["Average score", passFail?.averageScore ?? ""],
      ["Median score", passFail?.medianScore ?? ""],
      ["Audit · students", audit?.summary?.studentsAudited ?? ""],
      ["Audit · expected cells", audit?.summary?.expectedCells ?? ""],
      ["Recommendations", recommendations.length],
    ],
  });

  sheets.push({
    name: "Submission",
    title: "Submission compliance by assessment",
    headers: ["Assessment", "Expected", "Submitted", "%"],
    widths: [36, 12, 12, 10],
    rows: (submission?.byComponent || []).map((row) => [
      row.label,
      row.expected,
      row.submitted,
      row.pct,
    ]),
  });

  sheets.push({
    name: "Pass Fail",
    title: "Pass / fail overview",
    headers: ["Outcome", "Students", "%"],
    widths: [24, 12, 12],
    rows: [
      ["Passed", passFail?.passed ?? "", passFail?.passPctOfGraded ?? ""],
      ["Failed", passFail?.failed ?? "", passFail?.failPctOfGraded ?? ""],
      ["Ungraded", passFail?.ungraded ?? "", ""],
      ["Average score", passFail?.averageScore ?? "", ""],
      ["Median score", passFail?.medianScore ?? "", ""],
      ["Highest", passFail?.highestScore ?? "", ""],
      ["Lowest", passFail?.lowestScore ?? "", ""],
    ],
  });

  sheets.push({
    name: "Letters",
    title: "Letter distribution",
    headers: ["Letter", "Students", "%"],
    widths: [12, 12, 12],
    rows: (passFail?.letterDistribution || []).map((row) => [row.letter, row.count, row.pct]),
  });

  sheets.push({
    name: "Trend",
    title: "Pass / submission by period",
    headers: ["Period", "Roster", "Graded", "Passed", "Failed", "Ungraded", "Pass %", "Submitted %"],
    widths: [22, 10, 10, 10, 10, 10, 10, 12],
    rows: (sections.trend || []).map((row) => [
      row.label,
      row.roster,
      row.graded,
      row.passed,
      row.failed,
      row.ungraded,
      row.passPct,
      row.submittedPct,
    ]),
  });

  for (const [dimension, rows] of Object.entries(sections.breakdowns || {})) {
    if (!Array.isArray(rows) || !rows.length) continue;
    sheets.push({
      name: safeSheetName(dimension),
      title: `Breakdown · ${dimension.replace(/_/g, " ").toLowerCase()}`,
      headers: ["Group", "Roster", "Graded", "Passed", "Failed", "Ungraded", "Pass %", "Average"],
      widths: [28, 10, 10, 10, 10, 10, 10, 10],
      rows: rows.map((row) => [
        row.label,
        row.roster,
        row.graded,
        row.passed,
        row.failed,
        row.ungraded,
        row.passPctOfGraded,
        row.averageScore,
      ]),
    });
  }

  const performers = sections.performers;
  sheets.push({
    name: "Performers",
    title: "Top performers (school-wide)",
    headers: ["Rank", "Student", "Average", "Letter", "Subjects", "Class", "Division"],
    widths: [8, 30, 10, 8, 10, 22, 22],
    rows: (performers?.schoolWide || []).map((row) => [
      row.rank,
      row.name,
      row.overallAverage,
      row.letter,
      row.subjectsGraded,
      row.className,
      row.divisionName,
    ]),
  });

  sheets.push({
    name: "Honor Roll",
    title: "Honor roll",
    headers: ["Band", "Student", "Average", "GPA", "Class", "Division"],
    widths: [18, 30, 10, 8, 22, 22],
    rows: (sections.honorRoll || []).map((row) => [
      String(row.band || "").replace(/_/g, " "),
      row.name,
      row.overallAverage,
      row.gpa,
      row.className,
      row.divisionName,
    ]),
  });

  sheets.push({
    name: "Promotion",
    title: "Double-promotion candidates (advisory)",
    headers: ["Student", "Class", "Current grade", "Next grade", "Proposed", "Average", "Blockers"],
    widths: [28, 20, 14, 14, 14, 10, 30],
    rows: (sections.doublePromotion || []).map((row) => [
      row.name,
      row.className,
      row.currentGradeLevel,
      row.nextGradeLevel,
      row.proposedGradeLevel,
      row.overallAverage,
      row.blockers.join(", "),
    ]),
  });

  sheets.push({
    name: "Teacher Perf.",
    title: "Teacher performance",
    headers: ["Teacher", "Expected", "Complete", "Late", "Accept %", "Median review (h)", "Index", "Band"],
    widths: [28, 10, 10, 8, 10, 14, 10, 14],
    rows: (sections.teacherPerformance || []).map((row) => [
      row.teacherName,
      row.expectedAssignments,
      row.completeAssignments,
      row.lateAssignments,
      row.acceptanceRate,
      row.medianReviewHours,
      row.indexScore,
      row.indexBand,
    ]),
  });

  sheets.push({
    name: "Audit",
    title: "Gradebook audit · students",
    headers: ["Student", "Class", "Expected", "Scored", "Zero", "Average %", "Classification", "Flags"],
    widths: [28, 20, 10, 10, 8, 10, 16, 30],
    rows: (audit?.rows || []).map((row) => [
      row.name,
      row.className,
      row.expectedCells,
      row.scoredCells,
      row.zeroCells,
      row.numericAverage,
      row.classification,
      row.flags.join(", "),
    ]),
  });

  sheets.push({
    name: "Recommendations",
    title: "Recommendations for school review",
    headers: ["Severity", "Title", "Detail"],
    widths: [12, 40, 80],
    rows: recommendations.map((item) => [item.severity, item.title, item.detail]),
  });

  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const spec of sheets) {
    let name = safeSheetName(spec.name);
    let suffix = 2;
    while (used.has(name)) {
      name = safeSheetName(`${spec.name} ${suffix++}`);
    }
    used.add(name);
    XLSX.utils.book_append_sheet(workbook, toWorksheet(spec), name);
  }
  return workbook;
}

/** XLSX bytes, ready for a Blob download. */
export function excelReportBytes(input: Parameters<typeof buildExcelReport>[0]): Uint8Array {
  return XLSX.write(buildExcelReport(input), { bookType: "xlsx", type: "array" });
}
