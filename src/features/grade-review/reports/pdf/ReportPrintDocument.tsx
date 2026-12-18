import React from "react";
import type {
  GradeReviewReportSections,
  ResolvedReportScope,
  SchoolRecommendation,
} from "../reportTypes";
import {
  AuditCompositionChart,
  BreakdownBars,
  PassFailDonut,
  PeriodTrendChart,
  SubmissionCompositionChart,
  TeacherScatter,
  TeacherStatusBars,
} from "../components/ReportCharts";

const PAGE_WIDTH = 794; // A4 at 96 dpi
const PAGE_HEIGHT = 1123;

const palette = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  faint: "#94a3b8",
  line: "#e2e8f0",
  hairline: "#f1f5f9",
  indigo: "#4f46e5",
  indigoSoft: "#eef2ff",
  indigoInk: "#3730a3",
  yellow: "#facc15",
  emerald: "#059669",
  emeraldSoft: "#ecfdf5",
  amber: "#b45309",
  amberSoft: "#fffbeb",
  rose: "#e11d48",
  roseSoft: "#fff1f2",
  slate: "#f8fafc",
  white: "#ffffff",
};

const font = "'Inter', 'Segoe UI', Arial, sans-serif";

type Warning = { code: string; message: string; count?: number };
type FilterLabels = Partial<
  Record<"classId" | "divisionId" | "stream" | "gender" | "gradeLevelId", string>
>;
type ReportPage = { title: string; subtitle?: string; content: React.ReactNode };

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

function formatNumber(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString() : "—";
}

function formatPct(value: unknown): string {
  if (value === null || value === undefined) return "—";
  const number = Number(value);
  return Number.isFinite(number) ? `${number}%` : "—";
}

function isNumericCell(value: React.ReactNode): boolean {
  if (typeof value === "number") return true;
  return typeof value === "string" && /^-?[\d,]+(\.\d+)?%?$/.test(value.trim());
}

function scopeLabel(scope?: ResolvedReportScope): string {
  if (!scope) return "Report";
  if (scope.scopeType === "YEAR") return "Full year";
  return scope.componentLabel || scope.periodLabel || scope.periodKindLabel || "Term";
}

function chunkRows<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

/* ------------------------------------------------------------------ */
/* Design primitives                                                   */
/* ------------------------------------------------------------------ */

function ModeBadge({ mode }: { mode: string }) {
  const official = mode !== "PROVISIONAL";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 8,
        fontWeight: 800,
        letterSpacing: 0.7,
        textTransform: "uppercase",
        background: official ? palette.emeraldSoft : palette.amberSoft,
        color: official ? "#047857" : palette.amber,
        border: `1px solid ${official ? "#a7f3d0" : "#fde68a"}`,
      }}
    >
      {official ? "Official" : "Provisional"}
    </span>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "3px 9px",
        borderRadius: 999,
        background: palette.indigoSoft,
        color: palette.indigoInk,
        fontSize: 8.5,
        fontWeight: 700,
      }}
    >
      {children}
    </span>
  );
}

function Callout({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        margin: "10px 0 14px",
        padding: "10px 12px",
        borderRadius: 10,
        background: palette.indigoSoft,
        color: palette.indigoInk,
        fontSize: 10.5,
        lineHeight: 1.5,
        fontWeight: 600,
      }}
    >
      {children}
    </p>
  );
}

function WarningCallout({ warnings }: { warnings: Warning[] }) {
  if (!warnings.length) return null;
  return (
    <div
      style={{
        margin: "0 0 14px",
        padding: "9px 12px",
        borderRadius: 10,
        background: palette.amberSoft,
        border: "1px solid #fde68a",
        color: "#92400e",
        fontSize: 9,
        lineHeight: 1.5,
      }}
    >
      <div style={{ fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.6, fontSize: 8 }}>
        Data notes
      </div>
      {warnings.map((warning) => (
        <div key={warning.code}>
          {warning.message}
          {warning.count ? ` (${warning.count})` : ""}
        </div>
      ))}
    </div>
  );
}

function SubHeading({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <h3
      style={{
        margin: first ? "0 0 8px" : "18px 0 8px",
        fontSize: 12,
        fontWeight: 800,
        color: palette.ink,
        letterSpacing: -0.1,
      }}
    >
      {children}
    </h3>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone = palette.indigo,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: string;
}) {
  return (
    <div
      style={{
        border: `1px solid ${palette.line}`,
        borderRadius: 12,
        padding: "11px 13px",
        background: palette.white,
      }}
    >
      <div
        style={{
          fontSize: 8.5,
          fontWeight: 800,
          textTransform: "uppercase",
          letterSpacing: 0.7,
          color: palette.muted,
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: 21, fontWeight: 800, marginTop: 3, color: tone, lineHeight: 1.15 }}>
        {value}
      </div>
      {hint ? (
        <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{hint}</div>
      ) : null}
    </div>
  );
}

function PdfTable({
  headers,
  rows,
  note,
  empty = "No records for this scope.",
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  note?: string;
  empty?: string;
}) {
  const numeric = headers.map(
    (_, columnIndex) =>
      rows.length > 0 &&
      rows.every(
        (row) =>
          row[columnIndex] == null ||
          row[columnIndex] === "" ||
          isNumericCell(row[columnIndex])
      )
  );
  return (
    <div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 9.5 }}>
        <thead>
          <tr style={{ background: palette.slate }}>
            {headers.map((header, columnIndex) => (
              <th
                key={`${header}-${columnIndex}`}
                style={{
                  textAlign: numeric[columnIndex] ? "right" : "left",
                  padding: "6px 7px",
                  borderBottom: `1px solid ${palette.line}`,
                  fontSize: 8.5,
                  textTransform: "uppercase",
                  letterSpacing: 0.5,
                  color: palette.muted,
                  whiteSpace: "nowrap",
                }}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={headers.length}
                style={{ padding: 14, textAlign: "center", color: palette.muted }}
              >
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => (
              <tr key={rowIndex} style={{ background: rowIndex % 2 ? palette.slate : palette.white }}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    style={{
                      padding: "5px 7px",
                      borderBottom: `1px solid ${palette.hairline}`,
                      verticalAlign: "top",
                      textAlign: numeric[cellIndex] ? "right" : "left",
                      fontVariantNumeric: numeric[cellIndex] ? "tabular-nums" : undefined,
                      color: palette.body,
                    }}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {note ? (
        <p style={{ margin: "4px 0 0", fontSize: 8.5, color: palette.muted }}>{note}</p>
      ) : null}
    </div>
  );
}

function Figure({
  title,
  height,
  caption,
  children,
}: {
  title?: string;
  height: number;
  caption?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      {title ? (
        <div
          style={{
            fontSize: 8.5,
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: 0.6,
            color: palette.muted,
            marginBottom: 4,
          }}
        >
          {title}
        </div>
      ) : null}
      <div style={{ height }}>{children}</div>
      {caption ? (
        <p style={{ margin: "5px 0 0", fontSize: 8.5, color: palette.muted }}>{caption}</p>
      ) : null}
    </div>
  );
}

/**
 * Append one page per chunk of rows so a long list is fully printed instead
 * of being cut off (or squeezed onto one oversized page and scaled down).
 */
function pushListPages(
  pages: ReportPage[],
  opts: {
    title: string;
    subtitle?: string;
    intro?: React.ReactNode;
    headers: string[];
    rows: Array<Array<React.ReactNode>>;
    perPage: number;
    note?: string;
    empty?: string;
  }
) {
  const { title, subtitle, intro, headers, rows, perPage, note, empty } = opts;
  if (!rows.length) {
    pages.push({
      title,
      subtitle,
      content: (
        <>
          {intro}
          <PdfTable headers={headers} rows={[]} empty={empty} />
        </>
      ),
    });
    return;
  }
  const chunks = chunkRows(rows, perPage);
  chunks.forEach((chunk, index) => {
    const first = index * perPage;
    pages.push({
      title: index === 0 ? title : `${title} (continued)`,
      subtitle: index === 0 ? subtitle : undefined,
      content: (
        <>
          {index === 0 ? intro : null}
          <PdfTable
            headers={headers}
            rows={chunk}
            note={
              chunks.length > 1
                ? `Rows ${first + 1}–${first + chunk.length} of ${rows.length}${
                    note ? ` · ${note}` : ""
                  }`
                : note
            }
          />
        </>
      ),
    });
  });
}

function PdfPage({
  index,
  total,
  title,
  subtitle,
  scope,
  children,
}: {
  index: number;
  total: number;
  title: string;
  subtitle?: string;
  scope: ResolvedReportScope | undefined;
  children: React.ReactNode;
}) {
  return (
    <div
      className="report-print-page"
      style={{
        width: PAGE_WIDTH,
        minHeight: PAGE_HEIGHT,
        background: palette.white,
        color: palette.ink,
        fontFamily: font,
        display: "flex",
        flexDirection: "column",
        padding: "38px 44px 26px",
        boxSizing: "border-box",
      }}
    >
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          borderBottom: `1px solid ${palette.line}`,
          paddingBottom: 8,
          fontSize: 9,
          fontWeight: 700,
          color: palette.muted,
          textTransform: "uppercase",
          letterSpacing: 0.7,
        }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {scope?.schoolName || "School"} · Grade Review Report
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}>
          <span style={{ fontWeight: 600, textTransform: "none", letterSpacing: 0 }}>
            {scopeLabel(scope)}
          </span>
          <ModeBadge mode={scope?.statusMode || "OFFICIAL"} />
        </span>
      </header>

      <div style={{ marginTop: 16 }}>
        <h2
          style={{
            margin: 0,
            fontSize: 20,
            lineHeight: 1.2,
            letterSpacing: -0.4,
            color: palette.ink,
          }}
        >
          {title}
        </h2>
        {subtitle ? (
          <p style={{ margin: "4px 0 0", fontSize: 10, color: palette.muted, lineHeight: 1.5 }}>
            {subtitle}
          </p>
        ) : null}
      </div>

      <div style={{ flex: 1, marginTop: 12 }}>{children}</div>

      <footer
        style={{
          marginTop: 18,
          borderTop: `1px solid ${palette.line}`,
          paddingTop: 7,
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 8.5,
          color: palette.muted,
        }}
      >
        <span>Generated {new Date().toLocaleString()}</span>
        <span>Staff confidential · Contains student-level records</span>
        <span>
          Page {index} / {total}
        </span>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Document                                                            */
/* ------------------------------------------------------------------ */

export function ReportPrintDocument({
  scope,
  sections,
  recommendations,
  filterLabels,
  warnings = [],
  logoUrl,
}: {
  scope: ResolvedReportScope | undefined;
  sections: Partial<GradeReviewReportSections>;
  recommendations: SchoolRecommendation[];
  filterLabels?: FilterLabels;
  warnings?: Warning[];
  /** School logo (data URL or same-origin path). Falls back to a monogram. */
  logoUrl?: string | null;
}) {
  const submission = sections.submission;
  const passFail = sections.passFail;
  const teachers = sections.teachers || [];
  const audit = sections.audit;
  const performers = sections.performers;
  const honorRoll = sections.honorRoll || [];
  const trend = sections.trend || [];
  const demographics = sections.demographics;
  const threshold = passFail?.threshold ?? scope?.threshold ?? 0;

  const filterChips: string[] = [];
  if (scope?.filters?.classId)
    filterChips.push(`Class: ${filterLabels?.classId || "selected"}`);
  if (scope?.filters?.divisionId)
    filterChips.push(`Division: ${filterLabels?.divisionId || "selected"}`);
  if (scope?.filters?.gradeLevelId)
    filterChips.push(`Grade: ${filterLabels?.gradeLevelId || "selected"}`);
  if (scope?.filters?.stream)
    filterChips.push(`Stream: ${filterLabels?.stream || scope.filters.stream}`);
  if (scope?.filters?.gender)
    filterChips.push(`Gender: ${filterLabels?.gender || scope.filters.gender}`);

  // A cross-origin logo could taint the capture canvas and break the whole
  // export; only inline or same-origin images are safe to paint.
  const safeLogo =
    logoUrl && (logoUrl.startsWith("data:") || logoUrl.startsWith("/")) ? logoUrl : null;

  const pages: ReportPage[] = [];

  /* 1 · Executive summary */
  pages.push({
    title: "Executive summary",
    subtitle:
      "The headline numbers for this scope, each with the denominator it was computed from.",
    content: (
      <>
        <Callout>
          {formatPct(submission?.submittedPct)} of expected grade cells were submitted.{" "}
          {formatPct(passFail?.passPctOfGraded)} of graded students passed (pass mark{" "}
          {threshold}%). {audit?.summary?.noGradeStudents ?? 0} students have no grades and{" "}
          {audit?.summary?.zeroOnlyStudents ?? 0} have only zero scores.
        </Callout>
        <WarningCallout warnings={warnings} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
          <Kpi
            label="Submitted cells"
            value={formatPct(submission?.submittedPct)}
            hint={`${formatNumber(submission?.submittedCells)} / ${formatNumber(submission?.expectedCells)} expected`}
          />
          <Kpi
            label="Pass rate"
            value={formatPct(passFail?.passPctOfGraded)}
            hint={`${passFail?.passed ?? 0} of ${passFail?.graded ?? 0} graded`}
            tone={palette.emerald}
          />
          <Kpi
            label="Ungraded"
            value={formatNumber(passFail?.ungraded)}
            hint="Never counted as failures"
            tone={palette.amber}
          />
          <Kpi
            label="Teachers complete"
            value={teachers.filter((row) => row.status === "COMPLETE").length}
            hint={`${teachers.length} with assignments`}
          />
          <Kpi
            label="Audit flags"
            value={
              (audit?.summary?.noGradeStudents ?? 0) + (audit?.summary?.zeroOnlyStudents ?? 0)
            }
            hint="No grades or all-zero"
            tone={palette.rose}
          />
          <Kpi
            label="Action items"
            value={recommendations.length}
            hint="For school review"
            tone={palette.muted}
          />
        </div>
        <SubHeading>What needs attention</SubHeading>
        <div style={{ display: "grid", gap: 8 }}>
          {recommendations.slice(0, 5).map((item) => (
            <div
              key={item.id}
              style={{
                border: `1px solid ${palette.line}`,
                borderLeft: `4px solid ${
                  item.severity === "CRITICAL"
                    ? palette.rose
                    : item.severity === "WARNING"
                      ? palette.amber
                      : palette.indigo
                }`,
                borderRadius: 8,
                padding: "8px 11px",
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 800 }}>{item.title}</div>
              <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{item.detail}</div>
            </div>
          ))}
          {!recommendations.length ? (
            <div style={{ fontSize: 9.5, color: palette.muted }}>
              No action items for this scope.
            </div>
          ) : null}
        </div>
      </>
    ),
  });

  /* 2 · Submission & teacher compliance (charts) */
  pages.push({
    title: "Submission & teacher compliance",
    subtitle: "How much of the expected gradebook was submitted, and by whom.",
    content: (
      <>
        <Callout>
          {submission?.missingCells ?? 0} expected cells are missing.{" "}
          {teachers.filter((row) => row.status === "NOT_SUBMITTED").length} teachers have not
          submitted anything.
        </Callout>
        <Figure
          title="Submission composition"
          height={185}
          caption={`Submitted includes SUBMITTED, ACCEPTED and RELEASED · n = ${submission?.expectedCells ?? 0} expected cells.`}
        >
          <SubmissionCompositionChart data={submission} />
        </Figure>
        <Figure
          title="Teacher status"
          height={185}
          caption="One bar per status. Assistants are listed but never counted as submitters."
        >
          <TeacherStatusBars rows={teachers} />
        </Figure>
        <SubHeading>By assessment component</SubHeading>
        <PdfTable
          headers={["Assessment", "Expected", "Submitted", "%"]}
          rows={(submission?.byComponent || []).map((row) => [
            row.label,
            row.expected,
            row.submitted,
            formatPct(row.pct),
          ])}
        />
      </>
    ),
  });

  /* 2b · Teacher submissions - every teacher, paginated */
  pushListPages(pages, {
    title: "Teacher submissions",
    subtitle: "One row per teacher with an expected subject room.",
    headers: ["Teacher", "Expected", "Submitted", "Complete", "Pending", "Late", "Status"],
    rows: teachers.map((row) => [
      row.teacherName,
      row.expectedAssignments,
      row.submittedAssignments,
      row.completeAssignments,
      row.pendingAssignments,
      row.lateAssignments,
      row.status.replaceAll("_", " "),
    ]),
    perPage: 16,
    empty: "No teacher assignments in this scope.",
  });

  /* 3 · Student outcomes */
  pages.push({
    title: "Student outcomes",
    subtitle:
      "Pass/fail uses each student's overall average against the school pass mark. Ungraded students are not failures.",
    content: (
      <>
        <Callout>
          {passFail?.passed ?? 0} passed, {passFail?.failed ?? 0} failed, and{" "}
          {passFail?.ungraded ?? 0} are ungraded out of a roster of {passFail?.roster ?? 0}.
          Pass mark: {threshold}%. {passFail?.partiallyGraded ?? 0} graded students have under 3
          subjects and are still counted.
        </Callout>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, alignItems: "start" }}>
          <Figure height={200} caption="Share of graded and ungraded students.">
            <PassFailDonut data={passFail} />
          </Figure>
          <PdfTable
            headers={["Outcome", "Students", "% graded", "% roster"]}
            rows={[
              ["Passed", passFail?.passed ?? 0, formatPct(passFail?.passPctOfGraded), formatPct(passFail?.passPctOfRoster)],
              ["Failed", passFail?.failed ?? 0, formatPct(passFail?.failPctOfGraded), formatPct(passFail?.failPctOfRoster)],
              ["Ungraded", passFail?.ungraded ?? 0, "—", formatPct(passFail?.ungradedPctOfRoster)],
              ["Incomplete only", passFail?.incompleteOnly ?? 0, "—", "—"],
            ]}
          />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <SubHeading>Letter distribution</SubHeading>
            <PdfTable
              headers={["Letter", "Students", "%"]}
              rows={(passFail?.letterDistribution || []).map((row) => [
                row.letter,
                row.count,
                formatPct(row.pct),
              ])}
            />
          </div>
          <div>
            <SubHeading>Score spread</SubHeading>
            <PdfTable
              headers={["Measure", "Score"]}
              rows={[
                ["Average", passFail?.averageScore ?? "—"],
                ["Median", passFail?.medianScore ?? "—"],
                ["Highest", passFail?.highestScore ?? "—"],
                ["Lowest", passFail?.lowestScore ?? "—"],
              ]}
            />
          </div>
        </div>
        <SubHeading>Pass rate by division</SubHeading>
        <Figure height={180} caption="Lowest pass rate first. Groups with fewer than 5 graded students are flagged in the table.">
          <BreakdownBars rows={sections.breakdowns?.DIVISION || []} />
        </Figure>
      </>
    ),
  });

  /* 4 · Period trend (only when there is more than one point) */
  if (trend.length > 1) {
    pages.push({
      title: "Period trend",
      subtitle: "Submission and pass rate per academic period across this school year.",
      content: (
        <>
          <Callout>
            Pass rate moves from {trend[0]?.passPct ?? 0}% in {trend[0]?.label} to{" "}
            {trend[trend.length - 1]?.passPct ?? 0}% in {trend[trend.length - 1]?.label}.
          </Callout>
          <Figure height={240} caption="Both series share a 0–100% scale.">
            <PeriodTrendChart rows={trend} />
          </Figure>
          <SubHeading>By period</SubHeading>
          <PdfTable
            headers={["Period", "Roster", "Graded", "Passed", "Ungraded", "Pass %", "Submitted %"]}
            rows={trend.map((row) => [
              row.label,
              row.roster,
              row.graded,
              row.passed,
              row.ungraded,
              formatPct(row.passPct),
              formatPct(row.submittedPct),
            ])}
          />
        </>
      ),
    });
  }

  /* 5 · Demographics */
  pages.push({
    title: "School demographics",
    subtitle: "Active student and staff population for the school profile.",
    content: (
      <>
        <Callout>
          {demographics?.totals?.activeStudents ?? 0} active students across{" "}
          {demographics?.totals?.gradeLevels ?? 0} grade levels and{" "}
          {demographics?.totals?.divisions ?? 0} divisions.
        </Callout>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 16 }}>
          {(
            [
              ["Active students", demographics?.totals?.activeStudents],
              ["Teachers", demographics?.totals?.teachers],
              ["Classes", demographics?.totals?.classes],
              ["Subject rooms", demographics?.totals?.subjectRooms],
              ["Grade levels", demographics?.totals?.gradeLevels],
              ["Divisions", demographics?.totals?.divisions],
            ] as Array<[string, unknown]>
          ).map(([label, value]) => (
            <Kpi key={label} label={label} value={formatNumber(value)} />
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <SubHeading first>Gender</SubHeading>
            <PdfTable
              headers={["Gender", "Students", "%"]}
              rows={(demographics?.studentsByGender || []).map((row: any) => [
                row.label,
                row.count,
                formatPct(row.pct),
              ])}
            />
            <SubHeading>Stream</SubHeading>
            <PdfTable
              headers={["Stream", "Students", "%"]}
              rows={(demographics?.studentsByStream || []).map((row: any) => [
                row.label,
                row.count,
                formatPct(row.pct),
              ])}
            />
          </div>
          <div>
            <SubHeading first>Grade level</SubHeading>
            <PdfTable
              headers={["Grade", "Students", "%"]}
              rows={(demographics?.studentsByGradeLevel || []).map((row: any) => [
                row.label,
                row.count,
                formatPct(row.pct),
              ])}
            />
          </div>
        </div>
      </>
    ),
  });
  pushListPages(pages, {
    title: "Division distribution",
    subtitle: "Active students per academic division.",
    headers: ["Division", "Students", "%"],
    rows: (demographics?.studentsByDivision || []).map((row: any) => [
      row.label,
      row.count,
      formatPct(row.pct),
    ]),
    perPage: 26,
    empty: "No division records.",
  });
  pushListPages(pages, {
    title: "Class distribution",
    subtitle: "Active students per homeroom class.",
    headers: ["Class", "Students", "%"],
    rows: (demographics?.studentsByClass || []).map((row: any) => [
      row.label,
      row.count,
      formatPct(row.pct),
    ]),
    perPage: 24,
    empty: "No class membership records.",
  });

  /* 6 · Top performers */
  pages.push({
    title: "Top performers",
    subtitle:
      "Ranking requires at least three graded subjects. Ties share a rank and are kept at the cutoff.",
    content: (
      <>
        <Callout>
          Minimum {performers?.qualifications?.minSubjects ?? 3} graded subjects. The honor roll
          follows on the next pages; near miss is not an award.
        </Callout>
        <PdfTable
          headers={["Rank", "Student", "Average", "Letter", "Class", "Division"]}
          rows={(performers?.schoolWide || []).map((row) => [
            row.rank,
            row.name,
            Number(row.overallAverage).toFixed(2),
            row.letter || "—",
            row.className,
            row.divisionName,
          ])}
        />
      </>
    ),
  });

  /* 6b · Honor roll - every banded student, paginated */
  const bandCounts = ["PRINCIPALS_LIST", "HONOR_ROLL", "MERIT", "NEAR_MISS"].map(
    (band) => [band, honorRoll.filter((row) => row.band === band).length] as [string, number]
  );
  pushListPages(pages, {
    title: "Honor roll",
    subtitle:
      "Ranked by overall average. Bands use the overall average and the lowest subject; near miss is follow-up only.",
    intro: (
      <>
        <Callout>
          {bandCounts
            .filter(([band]) => band !== "NEAR_MISS")
            .map(([band, count]) => `${count} ${band.replaceAll("_", " ").toLowerCase()}`)
            .join(" · ")}{" "}
          · {bandCounts[3][1]} near miss (not an award).
        </Callout>
        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          {bandCounts.map(([band, count]) => (
            <span
              key={band}
              style={{
                fontSize: 8,
                fontWeight: 700,
                padding: "3px 8px",
                borderRadius: 999,
                background: palette.slate,
                border: `1px solid ${palette.line}`,
                color:
                  band === "PRINCIPALS_LIST"
                    ? palette.amber
                    : band === "HONOR_ROLL"
                      ? palette.indigo
                      : band === "MERIT"
                        ? palette.emerald
                        : palette.muted,
              }}
            >
              {band.replaceAll("_", " ")} · {count}
            </span>
          ))}
        </div>
      </>
    ),
    headers: ["Band", "Student", "Average", "GPA", "Class"],
    rows: honorRoll.map((row) => [
      String(row.band || "").replaceAll("_", " ") || "—",
      row.name,
      Number(row.overallAverage).toFixed(1),
      row.gpa ?? "—",
      row.className,
    ]),
    perPage: 18,
    empty: "No honor candidates in this scope.",
  });

  /* 7 · Double-promotion candidates */
  const promotionRows = sections.doublePromotion || [];
  const recommendedPromotions = promotionRows.filter(
    (row) => row.eligible ?? row.blockers.length === 0
  );
  pages.push({
    title: "Double-promotion recommendations",
    subtitle:
      "Advisory only: a recommended student would skip one grade. Every criterion is shown, the Principal decides, and nothing is written to promotion records.",
    content: (
      <>
        <Callout>
          {recommendedPromotions.length} student(s) meet every default criterion and are
          recommended to skip one grade; the rest are shown with the criteria they miss.
          Suspended students are excluded.
        </Callout>
        <div style={{ display: "grid", gap: 10 }}>
          {promotionRows.slice(0, 6).map((candidate) => (
            <div
              key={candidate.studentId}
              style={{
                border: `1px solid ${palette.line}`,
                borderLeft: `4px solid ${candidate.eligible ? palette.emerald : palette.amber}`,
                borderRadius: 10,
                padding: "10px 12px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 800 }}>
                  {candidate.name}{" "}
                  <span style={{ color: palette.muted, fontWeight: 600 }}>
                    · {candidate.className}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 8.5,
                    fontWeight: 800,
                    color: candidate.eligible ? palette.emerald : palette.amber,
                  }}
                >
                  {candidate.eligible ? "ELIGIBLE" : "BLOCKED"} · {candidate.confidence}
                </div>
              </div>
              <div style={{ fontSize: 9.5, color: palette.muted, marginTop: 2 }}>
                {candidate.currentGradeLevel}
                {candidate.nextGradeLevel && candidate.nextGradeLevel !== "–" ? (
                  <>
                    {" → "}
                    <span style={{ textDecoration: "line-through" }}>
                      {candidate.nextGradeLevel}
                    </span>
                  </>
                ) : null}
                {" → "}
                {candidate.proposedGradeLevel} · {Number(candidate.overallAverage).toFixed(2)}%
                {candidate.letter ? ` · ${candidate.letter}` : ""}
              </div>
              <div
                style={{
                  fontSize: 8.5,
                  color: candidate.blockers.length ? palette.rose : palette.emerald,
                  marginTop: 4,
                }}
              >
                {candidate.blockers.length
                  ? `Blocked by: ${candidate.blockers.join(", ")}`
                  : "All default criteria met"}
              </div>
            </div>
          ))}
          {promotionRows.length === 0 ? (
            <div style={{ fontSize: 10, color: palette.muted }}>No candidates in this scope.</div>
          ) : null}
          {promotionRows.length > 6 ? (
            <div style={{ fontSize: 8.5, color: palette.muted }}>
              Showing 6 of {promotionRows.length} candidates · full list in the CSV export.
            </div>
          ) : null}
        </div>
      </>
    ),
  });

  /* 8 · Teacher performance */
  pages.push({
    title: "Teacher performance",
    subtitle:
      "Support and follow-up, not disciplinary action. Each metric is shown separately and the index is a weighted summary.",
    content: (
      <>
        <Callout>
          Index = completeness 40% · timeliness 25% · acceptance 20% · data quality 15%
          (missing metrics are re-weighted). Bands: STRONG ≥ 85, ON TRACK ≥ 70,
          NEEDS FOLLOW-UP ≥ 50, AT RISK below.
        </Callout>
        <Figure
          height={210}
          title="Completeness vs index"
          caption="X = share of expected assignments fully submitted · Y = performance index · bubble = entries submitted."
        >
          <TeacherScatter rows={sections.teacherPerformance || []} />
        </Figure>
      </>
    ),
  });
  pushListPages(pages, {
    title: "Teacher performance metrics",
    subtitle: "Every metric behind the index, per teacher.",
    headers: ["Teacher", "Expected", "Complete", "Late", "Accept %", "Median review", "Index", "Band"],
    rows: (sections.teacherPerformance || []).map((row) => [
      row.teacherName,
      row.expectedAssignments,
      row.completeAssignments,
      row.lateAssignments,
      row.acceptanceRate ?? "—",
      row.medianReviewHours != null ? `${row.medianReviewHours}h` : "—",
      row.indexScore ?? "—",
      row.indexBand ?? "—",
    ]),
    perPage: 16,
    empty: "No teacher assignments in this scope.",
  });

  /* 9 · Gradebook audit */
  pages.push({
    title: "Gradebook audit",
    subtitle:
      "A zero is a real grade; an empty cell is not. Students can be partial and have a zero at the same time.",
    content: (
      <>
        <Callout>
          {audit?.summary?.noGradeStudents ?? 0} students have no grades and{" "}
          {audit?.summary?.zeroOnlyStudents ?? 0} have only zero scores.{" "}
          {audit?.summary?.invalidScoreEntries ?? 0} records contain invalid scores.
        </Callout>
        <Figure
          height={190}
          caption="Mutually exclusive primary classes. Partial and complete describe the remaining students."
        >
          <AuditCompositionChart data={audit?.summary} />
        </Figure>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <SubHeading>Summary</SubHeading>
            <PdfTable
              headers={["Measure", "Value"]}
              rows={[
                ["Students audited", audit?.summary?.studentsAudited ?? 0],
                ["Expected cells", audit?.summary?.expectedCells ?? 0],
                ["No grades", audit?.summary?.noGradeStudents ?? 0],
                ["All-zero", audit?.summary?.zeroOnlyStudents ?? 0],
                ["Has a zero", audit?.summary?.hasZeroStudents ?? 0],
                ["Partial", audit?.summary?.partialStudents ?? 0],
                ["Complete", audit?.summary?.completeStudents ?? 0],
                ["Invalid scores", audit?.summary?.invalidScoreEntries ?? 0],
                ["Orphan columns", audit?.summary?.orphanColumnEntries ?? 0],
                ["Duplicate slots", audit?.summary?.duplicateSlotEntries ?? 0],
              ]}
            />
          </div>
          <div>
            <SubHeading>How to read the flags</SubHeading>
            <div style={{ fontSize: 9, lineHeight: 1.6, color: palette.body }}>
              <p style={{ margin: "0 0 4px" }}>
                <strong>NO_GRADES:</strong> no numeric score at all.
              </p>
              <p style={{ margin: "0 0 4px" }}>
                <strong>ZERO_ONLY:</strong> at least one score and every score is 0.
              </p>
              <p style={{ margin: "0 0 4px" }}>
                <strong>INVALID:</strong> orphan column, duplicate slot or negative/over-max score.
              </p>
              <p style={{ margin: "0 0 4px" }}>
                <strong>PARTIAL / COMPLETE:</strong> expected cells with vs without a score.
              </p>
              <p style={{ margin: 0 }}>
                <strong>UNATTACHED:</strong> entry without an assessment component.
              </p>
            </div>
          </div>
        </div>
      </>
    ),
  });
  const auditPages =
    Math.max(1, Math.ceil((audit?.total ?? 0) / (audit?.pageSize || 25))) || 1;
  pushListPages(pages, {
    title: "Gradebook audit · students",
    subtitle: `Server page ${audit?.page ?? 1} of ${auditPages} - the full audit is in the CSV export.`,
    headers: ["Student", "Class", "Expected", "Scored", "Zero", "Avg %", "Classification", "Flags"],
    rows: (audit?.rows || []).map((row) => [
      row.name,
      row.className,
      row.expectedCells,
      row.scoredCells,
      row.zeroCells,
      row.numericAverage ?? "—",
      row.classification,
      row.flags.join(", "),
    ]),
    perPage: 16,
    empty: "No audit rows for this scope.",
  });

  /* 10 · Recommendations */
  const recommendationChunks = chunkRows(recommendations, 6);
  if (!recommendationChunks.length) recommendationChunks.push([]);
  recommendationChunks.forEach((chunk, index) => {
    pages.push({
      title:
        index === 0
          ? "Recommendations for school review"
          : "Recommendations for school review (continued)",
      subtitle:
        index === 0
          ? "Ordered by severity. Each item links back into the report or the module it came from."
          : undefined,
      content: (
        <>
          {index === 0 ? (
            <Callout>
              {recommendations.length
                ? `${recommendations.length} item(s) need a decision or follow-up. Start with the critical ones.`
                : "No action items for this scope."}
            </Callout>
          ) : null}
          <div style={{ display: "grid", gap: 8 }}>
            {chunk.map((item) => (
              <div
                key={item.id}
                style={{
                  border: `1px solid ${palette.line}`,
                  borderLeft: `4px solid ${
                    item.severity === "CRITICAL"
                      ? palette.rose
                      : item.severity === "WARNING"
                        ? palette.amber
                        : palette.indigo
                  }`,
                  borderRadius: 8,
                  padding: "9px 12px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ fontSize: 10.5, fontWeight: 800 }}>{item.title}</div>
                  <div
                    style={{
                      fontSize: 8,
                      fontWeight: 800,
                      textTransform: "uppercase",
                      color:
                        item.severity === "CRITICAL"
                          ? palette.rose
                          : item.severity === "WARNING"
                            ? palette.amber
                            : palette.indigo,
                    }}
                  >
                    {item.severity}
                  </div>
                </div>
                <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{item.detail}</div>
                {Object.keys(item.evidence || {}).length ? (
                  <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {Object.entries(item.evidence).map(([key, value]) => (
                      <span
                        key={key}
                        style={{
                          fontSize: 8,
                          padding: "1px 6px",
                          borderRadius: 999,
                          background: palette.slate,
                          border: `1px solid ${palette.line}`,
                          color: palette.muted,
                        }}
                      >
                        {key}: {String(value)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ),
    });
  });

  /* 11 · Definitions & methodology */
  pages.push({
    title: "Methodology & Definitions",
    subtitle: "How every number in this report was produced, and what it does not cover.",
    content: (
      <>
        <SubHeading first>Scope</SubHeading>
        <PdfTable
          headers={["Field", "Value"]}
          rows={[
            ["School", scope?.schoolName || "School"],
            ["Academic year", scope?.schoolYearLabel || scope?.schoolYearKey || "Active year"],
            ["Report type", scope?.scopeType || "PERIOD"],
            ["Period / assessment", scopeLabel(scope)],
            [
              "Date range",
              `${scope?.dateFrom ? new Date(scope.dateFrom).toLocaleDateString() : "—"} → ${scope?.dateTo ? new Date(scope.dateTo).toLocaleDateString() : "—"}`,
            ],
            ["Grade mode", scope?.statusMode || "OFFICIAL"],
            ["Pass mark", `${threshold}%`],
            ...filterChips.map((chip) => ["Filter", chip] as [string, string]),
          ]}
        />

        <SubHeading>Terms</SubHeading>
        <div style={{ fontSize: 9.3, lineHeight: 1.55, color: palette.body }}>
          {(
            [
              ["Submitted", "SUBMITTED, ACCEPTED or RELEASED."],
              ["Official", "ACCEPTED or RELEASED grades only."],
              ["Provisional", "Also includes SUBMITTED grades that are not reviewed yet."],
              ["Graded student", "At least one subject with a numeric score."],
              ["Pass", `Overall average at or above the pass mark (${threshold}%).`],
              ["Ungraded", "No gradable score. Never counted as a failure."],
              ["All-zero", "At least one numeric score and every numeric score is 0."],
              ["Expected cell", "One student × subject room × active structure column × graded component."],
              ["Teacher complete", "Every expected cell for that room/component has a submitted status."],
              ["Small group", "Fewer than 5 graded students; pass-rate cells are flagged."],
              ["Honor band", "Overall average and lowest subject: Principal's List ≥ 90/80, Honor ≥ 85/75, Merit ≥ 80/70."],
            ] as Array<[string, string]>
          ).map(([term, definition]) => (
            <p key={term} style={{ margin: "0 0 5px" }}>
              <strong>{term}:</strong> {definition}
            </p>
          ))}
        </div>

        <SubHeading>Formulas & conventions</SubHeading>
        <div style={{ fontSize: 9.3, lineHeight: 1.55, color: palette.body }}>
          <p style={{ margin: "0 0 5px" }}>
            <strong>Subject average:</strong> each assessment's Gradebook total (weighted
            structure columns), averaged equally - every assessment counts as one full mark,
            e.g. (88 + 90) / 2 = 89.
          </p>
          <p style={{ margin: "0 0 5px" }}>
            <strong>Overall average:</strong> mean of the student's subject averages (each subject counts once).
          </p>
          <p style={{ margin: "0 0 5px" }}>
            <strong>Percentages:</strong> one decimal, rounded half-up. Counts are exact; percentages may not
            sum to 100 because of rounding.
          </p>
          <p style={{ margin: "0 0 5px" }}>
            <strong>Letter grades:</strong> from the school's grade legend; when bands overlap, the highest
            matching band wins.
          </p>
          <p style={{ margin: 0 }}>
            <strong>Invalid scores:</strong> negative or above the column maximum are flagged in the audit and
            excluded from averages.
          </p>
        </div>

        <SubHeading>Limitations</SubHeading>
        <div style={{ fontSize: 9.3, lineHeight: 1.55, color: palette.body }}>
          <p style={{ margin: "0 0 5px" }}>
            Rosters and expected cells are a snapshot of current membership and active structures; students
            who joined mid-year are still counted for earlier assessments.
          </p>
          <p style={{ margin: 0 }}>
            Provisional mode includes unreviewed marks and may change until leadership approves them.
          </p>
        </div>
      </>
    ),
  });

  const total = pages.length + 1;
  const tocEntries = pages
    .map((page, index) => ({ page, number: index + 2 }))
    .filter(({ page }) => !page.title.includes("(continued)"));

  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed",
        left: -10000,
        top: 0,
        width: PAGE_WIDTH,
        pointerEvents: "none",
        zIndex: -1,
      }}
    >
      {/* Cover */}
      <div
        className="report-print-page"
        style={{
          width: PAGE_WIDTH,
          minHeight: PAGE_HEIGHT,
          boxSizing: "border-box",
          padding: "54px 50px 40px",
          // White cover: the document is printed on white paper, so the
          // first page must not paint a dark background over it.
          background: palette.white,
          color: palette.ink,
          fontFamily: font,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          borderTop: `6px solid ${palette.indigo}`,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              style={{
                position: "relative",
                width: 52,
                height: 52,
                borderRadius: 14,
                background: palette.white,
                border: `1px solid ${palette.line}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
                boxShadow: "0 1px 2px rgba(15,23,42,0.06)",
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 22, fontWeight: 800, color: palette.indigoInk }}>
                {safeLogo ? "" : (scope?.schoolName || "S").trim().charAt(0).toUpperCase()}
              </span>
              {safeLogo ? (
                <div
                  style={{
                    position: "absolute",
                    inset: 6,
                    backgroundImage: `url(${JSON.stringify(safeLogo)})`,
                    backgroundSize: "contain",
                    backgroundPosition: "center",
                    backgroundRepeat: "no-repeat",
                  }}
                />
              ) : null}
            </div>
            <div>
              <div
                style={{
                  fontSize: 11,
                  letterSpacing: 2,
                  textTransform: "uppercase",
                  color: palette.indigo,
                  fontWeight: 800,
                }}
              >
                GNET SMS · Academic
              </div>
              <div style={{ fontSize: 12, color: palette.body, fontWeight: 700, marginTop: 2 }}>
                {scope?.schoolName || "School"}
              </div>
            </div>
          </div>
          <h1 style={{ fontSize: 40, lineHeight: 1.1, margin: "26px 0 10px", letterSpacing: -1, color: palette.ink }}>
            Grade Review Report
          </h1>
          <p style={{ fontSize: 15, color: palette.body, margin: 0 }}>
            <span style={{ color: palette.indigoInk, fontWeight: 700 }}>{scope?.schoolName || "School"}</span> ·{" "}
            {scope?.schoolYearLabel || scope?.schoolYearKey || "Active year"}
          </p>
          <p style={{ fontSize: 12, color: palette.muted, margin: "6px 0 0" }}>
            {scopeLabel(scope)} · Pass mark {threshold}% ·{" "}
            {scope?.statusMode === "PROVISIONAL" ? "Provisional" : "Official"} grades
          </p>
        </div>

        <div
          style={{
            background: palette.slate,
            border: `1px solid ${palette.line}`,
            borderRadius: 16,
            padding: "18px 20px",
            margin: "26px 0",
          }}
        >
          <div
            style={{
              fontSize: 9,
              letterSpacing: 1.4,
              textTransform: "uppercase",
              color: palette.muted,
              fontWeight: 800,
              marginBottom: 8,
            }}
          >
            Contents
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 24, rowGap: 4 }}>
            {tocEntries.map(({ page, number }) => (
              <div
                key={`${page.title}-${number}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 9.5,
                  color: palette.body,
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {page.title}
                </span>
                <span style={{ color: palette.indigoInk, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  {number}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 18 }}>
            {[
              `Pass mark ${threshold}%`,
              scope?.statusMode || "OFFICIAL",
              ...filterChips,
            ].map((chip) => (
              <span
                key={chip}
                style={{
                  fontSize: 8.5,
                  fontWeight: 700,
                  padding: "3px 9px",
                  borderRadius: 999,
                  background: palette.indigoSoft,
                  border: "1px solid #e0e7ff",
                  color: palette.indigoInk,
                }}
              >
                {chip}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 10, lineHeight: 1.8, color: palette.body }}>
            <div>Generated: {new Date().toLocaleString()}</div>
            <div>Prepared for: School Leadership</div>
            <div style={{ marginTop: 12, color: palette.rose, fontWeight: 700 }}>
              Staff confidential · Contains student-level records
            </div>
          </div>
        </div>

        <div style={{ fontSize: 10, color: "#94a3b8" }}>Page 1 / {total}</div>
      </div>

      {pages.map((page, index) => (
        <PdfPage
          key={`${page.title}-${index}`}
          index={index + 2}
          total={total}
          title={page.title}
          subtitle={page.subtitle}
          scope={scope}
        >
          {page.content}
        </PdfPage>
      ))}
    </div>
  );
}
