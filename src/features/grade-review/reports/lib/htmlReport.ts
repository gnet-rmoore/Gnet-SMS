/**
 * Styled, self-contained HTML report export.
 *
 * CSV is plain text by definition - it cannot carry headings styling, colours,
 * charts or toggles. This generator produces one portable .html file (inline
 * CSS/SVG, no external assets) that opens in any browser, toggles every
 * section between chart and table, and can be printed to PDF.
 */
import type {
  GradeReviewReportSections,
  ResolvedReportScope,
  SchoolRecommendation,
} from "../reportTypes";

const COLORS = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  line: "#e2e8f0",
  indigo: "#4f46e5",
  emerald: "#059669",
  amber: "#b45309",
  rose: "#e11d48",
  slate: "#f8fafc",
};

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmt(value: unknown, suffix = ""): string {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? `${number}${suffix}` : escapeHtml(value);
}

/** Inline SVG horizontal bars - no scripts, no external images. */
function barChart(
  rows: Array<{ label: string; value: number | null | undefined; suffix?: string; color?: string }>,
  opts: { max?: number; width?: number } = {}
): string {
  const data = rows.filter((row) => row.value != null && Number.isFinite(Number(row.value)));
  if (!data.length) return `<p class="empty">No chart data.</p>`;
  const width = opts.width ?? 640;
  const label = 190;
  const track = width - label - 60;
  const max = opts.max ?? Math.max(1, ...data.map((row) => Number(row.value)));
  const rowHeight = 24;
  const height = data.length * rowHeight + 8;
  const bars = data
    .map((row, index) => {
      const value = Number(row.value);
      const w = Math.max(2, Math.round((value / max) * track));
      const y = index * rowHeight + 6;
      return `
        <text x="0" y="${y + 11}" font-size="11" fill="${COLORS.body}">${escapeHtml(row.label).slice(0, 28)}</text>
        <rect x="${label}" y="${y}" width="${track}" height="14" rx="4" fill="#eef2ff"></rect>
        <rect x="${label}" y="${y}" width="${w}" height="14" rx="4" fill="${row.color || COLORS.indigo}"></rect>
        <text x="${label + track + 6}" y="${y + 11}" font-size="10" font-weight="700" fill="${COLORS.ink}">${fmt(value, row.suffix ?? "")}</text>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img">${bars}</svg>`;
}

function table(headers: string[], rows: Array<Array<unknown>>): string {
  if (!rows.length) return `<p class="empty">No records for this scope.</p>`;
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell) => `<td>${cell == null || cell === "" ? "—" : escapeHtml(cell)}</td>`)
          .join("")}</tr>`
    )
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** One section card with a chart/table toggle (pure CSS via a checkbox). */
function block(input: {
  id: string;
  title: string;
  note?: string;
  chart?: string;
  tableHtml?: string;
}): string {
  const hasChart = Boolean(input.chart);
  const hasTable = Boolean(input.tableHtml);
  const toggle = hasChart && hasTable;
  return `
  <section class="block" id="${escapeHtml(input.id)}">
    <header>
      <h2>${escapeHtml(input.title)}</h2>
      ${toggle ? `<label class="switch"><input type="checkbox" checked><span>Charts</span></label>` : ""}
    </header>
    ${input.note ? `<p class="note">${escapeHtml(input.note)}</p>` : ""}
    <div class="body">
      ${hasChart ? `<div class="chart">${input.chart}</div>` : ""}
      ${hasTable ? `<div class="table">${input.tableHtml}</div>` : ""}
    </div>
  </section>`;
}

function kpi(label: string, value: unknown, hint?: string): string {
  return `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value">${escapeHtml(value)}</div>${hint ? `<div class="kpi-hint">${escapeHtml(hint)}</div>` : ""}</div>`;
}

export function buildHtmlReport(input: {
  scope?: ResolvedReportScope;
  sections: Partial<GradeReviewReportSections>;
  recommendations?: SchoolRecommendation[];
  generatedAt?: string;
}): string {
  const { scope, sections } = input;
  const submission = sections.submission;
  const passFail = sections.passFail;
  const trend = sections.trend || [];
  const breakdowns = sections.breakdowns || {};
  const performers = sections.performers;
  const honorRoll = sections.honorRoll || [];
  const promotion = sections.doublePromotion || [];
  const teacherPerformance = sections.teacherPerformance || [];
  const audit = sections.audit;
  const recommendations = input.recommendations ?? sections.recommendations ?? [];
  const generatedAt = input.generatedAt || new Date().toISOString();
  const filterChips = Object.entries(scope?.filters || {})
    .filter(([, value]) => Boolean(value))
    .map(([key, value]) => `${key}: ${value}`);

  const blocks: string[] = [];

  blocks.push(
    block({
      id: "submission",
      title: "Submission compliance",
      note: `${fmt(submission?.submittedPct, "%")} of expected cells submitted · ${fmt(submission?.submittedCells)} / ${fmt(submission?.expectedCells)}`,
      chart: barChart(
        (submission?.byComponent || []).map((row) => ({
          label: row.label,
          value: row.pct,
          suffix: "%",
        }))
      ),
      tableHtml: table(
        ["Assessment", "Expected", "Submitted", "%"],
        (submission?.byComponent || []).map((row) => [row.label, row.expected, row.submitted, `${row.pct}%`])
      ),
    })
  );

  blocks.push(
    block({
      id: "passFail",
      title: "Pass / fail overview",
      note: `${fmt(passFail?.passed)} passed · ${fmt(passFail?.failed)} failed · ${fmt(passFail?.ungraded)} ungraded · pass mark ${fmt(passFail?.threshold ?? scope?.threshold, "%")}`,
      chart: barChart(
        (passFail?.letterDistribution || []).map((row) => ({
          label: `Letter ${row.letter}`,
          value: row.count,
          color: COLORS.emerald,
        }))
      ),
      tableHtml: table(
        ["Outcome", "Students", "% graded"],
        [
          ["Passed", passFail?.passed, `${passFail?.passPctOfGraded ?? 0}%`],
          ["Failed", passFail?.failed, `${passFail?.failPctOfGraded ?? 0}%`],
          ["Ungraded", passFail?.ungraded, "—"],
          ["Average score", passFail?.averageScore, "—"],
          ["Median score", passFail?.medianScore, "—"],
        ]
      ),
    })
  );

  if (trend.length) {
    blocks.push(
      block({
        id: "trend",
        title: "Period trend",
        chart: barChart(trend.map((row) => ({ label: row.label, value: row.passPct, suffix: "%" }))),
        tableHtml: table(
          ["Period", "Roster", "Graded", "Passed", "Pass %", "Submitted %"],
          trend.map((row) => [row.label, row.roster, row.graded, row.passed, `${row.passPct}%`, `${row.submittedPct}%`])
        ),
      })
    );
  }

  for (const [dimension, rows] of Object.entries(breakdowns)) {
    if (!Array.isArray(rows) || !rows.length) continue;
    blocks.push(
      block({
        id: `breakdown-${dimension.toLowerCase()}`,
        title: `Breakdown · ${dimension.replace(/_/g, " ").toLowerCase()}`,
        chart: barChart(rows.slice(0, 12).map((row) => ({ label: row.label, value: row.averageScore }))),
        tableHtml: table(
          ["Group", "Roster", "Graded", "Passed", "Failed", "Pass %", "Avg"],
          rows.map((row) => [row.label, row.roster, row.graded, row.passed, row.failed, `${row.passPctOfGraded}%`, row.averageScore])
        ),
      })
    );
  }

  if (performers?.schoolWide?.length) {
    blocks.push(
      block({
        id: "performers",
        title: "Top performers",
        tableHtml: table(
          ["Rank", "Student", "Average", "Letter", "Class"],
          performers.schoolWide.map((row) => [row.rank, row.name, Number(row.overallAverage).toFixed(2), row.letter, row.className])
        ),
      })
    );
  }

  if (honorRoll.length) {
    blocks.push(
      block({
        id: "honorroll",
        title: "Honor roll",
        chart: barChart(
          ["PRINCIPALS_LIST", "HONOR_ROLL", "MERIT", "NEAR_MISS"].map((band) => ({
            label: band.replace(/_/g, " "),
            value: honorRoll.filter((row) => row.band === band).length,
          }))
        ),
        tableHtml: table(
          ["Band", "Student", "Average", "GPA", "Class"],
          honorRoll.map((row) => [String(row.band).replace(/_/g, " "), row.name, Number(row.overallAverage).toFixed(1), row.gpa, row.className])
        ),
      })
    );
  }

  if (promotion.length) {
    blocks.push(
      block({
        id: "promotion",
        title: "Double-promotion candidates",
        tableHtml: table(
          ["Student", "Class", "Current", "Proposed", "Average", "Blockers"],
          promotion.map((row) => [
            row.name,
            row.className,
            row.currentGradeLevel,
            row.proposedGradeLevel,
            Number(row.overallAverage).toFixed(2),
            row.blockers.join(", "),
          ])
        ),
      })
    );
  }

  if (teacherPerformance.length) {
    blocks.push(
      block({
        id: "teacherPerformance",
        title: "Teacher performance",
        chart: barChart(teacherPerformance.map((row) => ({ label: row.teacherName, value: row.indexScore, color: COLORS.amber }))),
        tableHtml: table(
          ["Teacher", "Complete", "Late", "Accept %", "Index", "Band"],
          teacherPerformance.map((row) => [row.teacherName, row.completeAssignments, row.lateAssignments, row.acceptanceRate, row.indexScore, row.indexBand])
        ),
      })
    );
  }

  if (audit) {
    blocks.push(
      block({
        id: "audit",
        title: "Gradebook audit",
        note: `${fmt(audit.summary?.studentsAudited)} students audited · ${fmt(audit.summary?.expectedCells)} expected cells`,
        chart: barChart(
          [
            { label: "No grades", value: audit.summary?.noGradeStudents, color: COLORS.rose },
            { label: "All-zero", value: audit.summary?.zeroOnlyStudents, color: COLORS.amber },
            { label: "Partial", value: audit.summary?.partialStudents, color: COLORS.indigo },
            { label: "Complete", value: audit.summary?.completeStudents, color: COLORS.emerald },
          ]
        ),
        tableHtml: table(
          ["Student", "Class", "Expected", "Scored", "Avg %", "Classification", "Flags"],
          (audit.rows || []).map((row) => [row.name, row.className, row.expectedCells, row.scoredCells, row.numericAverage, row.classification, row.flags.join(", ")])
        ),
      })
    );
  }

  if (recommendations.length) {
    blocks.push(
      block({
        id: "recommendations",
        title: "Recommendations",
        tableHtml: table(
          ["Severity", "Title", "Detail"],
          recommendations.map((item) => [item.severity, item.title, item.detail])
        ),
      })
    );
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grade Review Report · ${escapeHtml(scope?.schoolName || "School")}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f1f5f9; color: ${COLORS.ink}; font: 14px/1.5 "Inter", "Segoe UI", Arial, sans-serif; }
  .page { max-width: 980px; margin: 24px auto; padding: 0 16px 40px; }
  .hero { background: #fff; border-top: 6px solid ${COLORS.indigo}; border-radius: 16px; padding: 28px 30px; margin-bottom: 18px; }
  .hero .eyebrow { font-size: 11px; font-weight: 800; letter-spacing: 1.6px; text-transform: uppercase; color: ${COLORS.indigo}; }
  .hero h1 { margin: 8px 0 6px; font-size: 32px; letter-spacing: -0.6px; }
  .hero p { margin: 0; color: ${COLORS.body}; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
  .chip { border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 11px; font-weight: 700; padding: 3px 10px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .kpi { background: #fff; border: 1px solid ${COLORS.line}; border-radius: 12px; padding: 12px 14px; }
  .kpi-label { font-size: 10px; font-weight: 800; letter-spacing: 0.6px; text-transform: uppercase; color: ${COLORS.muted}; }
  .kpi-value { font-size: 22px; font-weight: 800; margin-top: 2px; }
  .kpi-hint { font-size: 11px; color: ${COLORS.muted}; }
  .block { background: #fff; border: 1px solid ${COLORS.line}; border-radius: 14px; padding: 18px 20px; margin-bottom: 14px; }
  .block header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .block h2 { margin: 0; font-size: 15px; }
  .note { margin: 4px 0 10px; color: ${COLORS.muted}; font-size: 12px; }
  .switch { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: ${COLORS.muted}; cursor: pointer; user-select: none; }
  .switch input { accent-color: ${COLORS.indigo}; }
  .block input:checked ~ .body .table { display: none; }
  .block input:not(:checked) ~ .body .chart { display: none; }
  .block input:not(:checked) ~ .body .table { display: block; }
  .block .body > .table { display: none; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: ${COLORS.muted}; background: ${COLORS.slate}; padding: 6px 8px; border-bottom: 1px solid ${COLORS.line}; }
  td { padding: 5px 8px; border-bottom: 1px solid #f1f5f9; color: ${COLORS.body}; vertical-align: top; }
  tr:nth-child(even) td { background: #fcfdff; }
  .empty { color: ${COLORS.muted}; font-size: 12px; }
  .foot { text-align: center; color: ${COLORS.muted}; font-size: 11px; margin-top: 18px; }
  @media print {
    body { background: #fff; }
    .page { margin: 0; max-width: none; }
    .block, .hero, .kpi { break-inside: avoid; }
    .switch { display: none; }
    .block .body .table { display: block !important; }
    .block .body .chart { display: block !important; }
  }
</style>
</head>
<body>
<div class="page">
  <div class="hero">
    <div class="eyebrow">GNET SMS · Academic · Grade Review</div>
    <h1>Grade Review Report</h1>
    <p>${escapeHtml(scope?.schoolName || "School")} · ${escapeHtml(scope?.schoolYearLabel || scope?.schoolYearKey || "Active year")} · ${escapeHtml(scope?.componentLabel || scope?.periodLabel || "Term")} · Pass mark ${fmt(scope?.threshold, "%")} · ${escapeHtml(scope?.statusMode || "OFFICIAL")}</p>
    <div class="chips">
      ${filterChips.map((chip) => `<span class="chip">${escapeHtml(chip)}</span>`).join("")}
      <span class="chip">Generated ${escapeHtml(new Date(generatedAt).toLocaleString())}</span>
    </div>
  </div>
  <div class="kpis">
    ${kpi("Submitted", fmt(submission?.submittedPct, "%"), `${fmt(submission?.submittedCells)} / ${fmt(submission?.expectedCells)} cells`)}
    ${kpi("Pass rate", fmt(passFail?.passPctOfGraded, "%"), `${fmt(passFail?.passed)} of ${fmt(passFail?.graded)} graded`)}
    ${kpi("Ungraded", fmt(passFail?.ungraded), "Never counted as failures")}
    ${kpi("Honor roll", honorRoll.length, "Banded learners")}
    ${kpi("Recommendations", recommendations.length, "For school review")}
  </div>
  ${blocks.join("\n")}
  <p class="foot">Staff confidential · Contains student-level records · Generated by GNET SMS</p>
</div>
</body>
</html>`;
}
