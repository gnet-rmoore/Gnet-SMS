import React from "react";
import type {
  GradeReviewReportSections,
  ResolvedReportScope,
  SchoolRecommendation,
} from "../reportTypes";
import {
  AuditCompositionChart,
  PassFailDonut,
  PeriodTrendChart,
  SubmissionCompositionChart,
  TeacherStatusBars,
  BreakdownBars,
} from "../components/ReportCharts";

const PAGE_WIDTH = 794; // A4 at 96 dpi
const PAGE_HEIGHT = 1123;

const palette = {
  ink: "#0f172a",
  muted: "#64748b",
  line: "#e2e8f0",
  indigo: "#4f46e5",
  emerald: "#059669",
  amber: "#b45309",
  rose: "#e11d48",
  slate: "#f8fafc",
};

function formatNumber(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString() : "—";
}

function PdfPage({
  index,
  total,
  title,
  scope,
  children,
}: {
  index: number;
  total: number;
  title: string;
  scope: ResolvedReportScope | undefined;
  children: React.ReactNode;
}) {
  return (
    <div
      className="report-print-page"
      style={{
        width: PAGE_WIDTH,
        minHeight: PAGE_HEIGHT,
        background: "#ffffff",
        color: palette.ink,
        fontFamily: "'Segoe UI', Arial, sans-serif",
        display: "flex",
        flexDirection: "column",
        padding: "42px 48px 32px",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          borderBottom: `1px solid ${palette.line}`,
          paddingBottom: 10,
          fontSize: 10,
          fontWeight: 700,
          color: palette.muted,
          textTransform: "uppercase",
          letterSpacing: 0.8,
        }}
      >
        <span>{scope?.schoolName || "School"} · Grade Review Report</span>
        <span>
          {scope?.scopeType === "YEAR"
            ? "Full year"
            : scope?.componentLabel || scope?.periodLabel || scope?.periodKindLabel || "Term"}
          {scope?.statusMode ? ` · ${scope.statusMode}` : ""}
        </span>
      </div>

      <h2 style={{ margin: "22px 0 6px", fontSize: 22, lineHeight: 1.2, letterSpacing: -0.4 }}>
        {title}
      </h2>
      <div style={{ flex: 1 }}>{children}</div>

      <div
        style={{
          marginTop: 24,
          borderTop: `1px solid ${palette.line}`,
          paddingTop: 8,
          display: "flex",
          justifyContent: "space-between",
          fontSize: 9,
          color: palette.muted,
        }}
      >
        <span>Generated {new Date().toLocaleString()}</span>
        <span>Staff confidential</span>
        <span>
          Page {index} / {total}
        </span>
      </div>
    </div>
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
        padding: "12px 14px",
        background: "#fff",
      }}
    >
      <div style={{ fontSize: 8, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.8, color: palette.muted }}>
        {label}
      </div>
      <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, color: tone }}>{value}</div>
      {hint ? <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{hint}</div> : null}
    </div>
  );
}

function MiniTable({
  headers,
  rows,
  maxRows = 10,
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  maxRows?: number;
}) {
  const visible = rows.slice(0, maxRows);
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 9.5 }}>
      <thead>
        <tr style={{ background: palette.slate }}>
          {headers.map((header) => (
            <th
              key={header}
              style={{
                textAlign: "left",
                padding: "6px 7px",
                borderBottom: `1px solid ${palette.line}`,
                fontSize: 8,
                textTransform: "uppercase",
                letterSpacing: 0.5,
                color: palette.muted,
              }}
            >
              {header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {visible.length === 0 ? (
          <tr>
            <td colSpan={headers.length} style={{ padding: 14, textAlign: "center", color: palette.muted }}>
              No records for this scope.
            </td>
          </tr>
        ) : (
          visible.map((row, index) => (
            <tr key={index} style={{ background: index % 2 ? palette.slate : "#fff" }}>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  style={{
                    padding: "5px 7px",
                    borderBottom: `1px solid ${palette.line}`,
                    verticalAlign: "top",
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
  );
}

function Takeaway({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        margin: "10px 0 14px",
        padding: "10px 12px",
        borderRadius: 10,
        background: "#eef2ff",
        color: "#3730a3",
        fontSize: 10.5,
        lineHeight: 1.5,
        fontWeight: 600,
      }}
    >
      {children}
    </p>
  );
}

export function ReportPrintDocument({
  scope,
  sections,
  recommendations,
}: {
  filters: unknown;
  scope: ResolvedReportScope | undefined;
  sections: Partial<GradeReviewReportSections>;
  recommendations: SchoolRecommendation[];
}) {
  const submission = sections.submission;
  const passFail = sections.passFail;
  const teachers = sections.teachers || [];
  const audit = sections.audit;
  const pages: Array<{ title: string; content: React.ReactNode }> = [];

  pages.push({
    title: "Executive summary",
    content: (
      <>
        <Takeaway>
          {submission?.submittedPct ?? 0}% of expected grade cells were submitted.{" "}
          {passFail?.passPctOfGraded ?? 0}% of graded students passed.{" "}
          {audit?.summary?.noGradeStudents ?? 0} students have no grades and{" "}
          {audit?.summary?.zeroOnlyStudents ?? 0} have only zero scores.
        </Takeaway>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
          <Kpi label="Submitted cells" value={`${submission?.submittedPct ?? 0}%`} hint={`${submission?.submittedCells ?? 0} / ${submission?.expectedCells ?? 0}`} />
          <Kpi label="Pass rate" value={`${passFail?.passPctOfGraded ?? 0}%`} hint={`${passFail?.passed ?? 0} of ${passFail?.graded ?? 0} graded`} tone={palette.emerald} />
          <Kpi label="Ungraded" value={formatNumber(passFail?.ungraded)} hint="Not counted as failures" tone={palette.amber} />
          <Kpi label="Teachers complete" value={teachers.filter((row) => row.status === "COMPLETE").length} hint={`${teachers.length} with assignments`} />
          <Kpi label="Audit flags" value={(audit?.summary?.noGradeStudents ?? 0) + (audit?.summary?.zeroOnlyStudents ?? 0)} hint="No grades or all-zero" tone={palette.rose} />
          <Kpi label="Action items" value={recommendations.length} hint="Recommendations" />
        </div>
        <h3 style={{ margin: "24px 0 8px", fontSize: 13 }}>What needs attention</h3>
        <div style={{ display: "grid", gap: 8 }}>
          {recommendations.slice(0, 5).map((item) => (
            <div key={item.id} style={{ border: `1px solid ${palette.line}`, borderLeft: `4px solid ${item.severity === "CRITICAL" ? palette.rose : item.severity === "WARNING" ? palette.amber : palette.indigo}`, borderRadius: 8, padding: "9px 12px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 800 }}>{item.title}</div>
              <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{item.detail}</div>
            </div>
          ))}
        </div>
      </>
    ),
  });

  pages.push({
    title: "Submission & teacher compliance",
    content: (
      <>
        <Takeaway>
          {submission?.missingCells ?? 0} expected cells are missing.{" "}
          {teachers.filter((row) => row.status === "NOT_SUBMITTED").length} teachers have not submitted.
        </Takeaway>
        <div style={{ height: 210 }}>
          <SubmissionCompositionChart data={submission} />
        </div>
        <div style={{ height: 210 }}>
          <TeacherStatusBars rows={teachers} />
        </div>
        <MiniTable
          headers={["Teacher", "Expected", "Submitted", "Complete", "Pending", "Late", "Status"]}
          rows={teachers.map((row) => [
            row.teacherName,
            row.expectedAssignments,
            row.submittedAssignments,
            row.completeAssignments,
            row.pendingAssignments,
            row.lateAssignments,
            row.status.replaceAll("_", " "),
          ])}
          maxRows={12}
        />
      </>
    ),
  });

  pages.push({
    title: "Student outcomes",
    content: (
      <>
        <Takeaway>
          {passFail?.passed ?? 0} passed, {passFail?.failed ?? 0} failed, and{" "}
          {passFail?.ungraded ?? 0} are ungraded. The pass mark is {passFail?.threshold ?? 0}%.
        </Takeaway>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div style={{ height: 230 }}>
            <PassFailDonut data={passFail} />
          </div>
          <MiniTable
            headers={["Outcome", "Students", "% graded"]}
            rows={[
              ["Passed", passFail?.passed ?? 0, `${passFail?.passPctOfGraded ?? 0}%`],
              ["Failed", passFail?.failed ?? 0, `${passFail?.failPctOfGraded ?? 0}%`],
              ["Ungraded", passFail?.ungraded ?? 0, "—"],
              ["Incomplete only", passFail?.incompleteOnly ?? 0, "—"],
            ]}
          />
        </div>
        <h3 style={{ margin: "20px 0 8px", fontSize: 12 }}>Pass rate by division</h3>
        <div style={{ height: 210 }}>
          <BreakdownBars rows={sections.breakdowns?.DIVISION || []} limit={8} />
        </div>
        {(sections.trend || []).length > 1 ? (
          <>
            <h3 style={{ margin: "16px 0 8px", fontSize: 12 }}>Period trend</h3>
            <div style={{ height: 190 }}>
              <PeriodTrendChart rows={sections.trend || []} />
            </div>
          </>
        ) : null}
      </>
    ),
  });

  pages.push({
    title: "School demographics",
    content: (
      <>
        <Takeaway>
          {sections.demographics?.totals?.activeStudents ?? 0} active students across{" "}
          {sections.demographics?.totals?.gradeLevels ?? 0} grade levels and{" "}
          {sections.demographics?.totals?.divisions ?? 0} divisions.
        </Takeaway>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 18 }}>
          {[
            ["Active students", sections.demographics?.totals?.activeStudents],
            ["Teachers", sections.demographics?.totals?.teachers],
            ["Classes", sections.demographics?.totals?.classes],
            ["Subject rooms", sections.demographics?.totals?.subjectRooms],
            ["Grade levels", sections.demographics?.totals?.gradeLevels],
            ["Divisions", sections.demographics?.totals?.divisions],
          ].map(([label, value]) => (
            <Kpi key={String(label)} label={String(label)} value={formatNumber(value)} />
          ))}
        </div>
        <MiniTable
          headers={["Gender", "Students", "%"]}
          rows={(sections.demographics?.studentsByGender || []).map((row: any) => [row.label, row.count, `${row.pct}%`])}
        />
        <div style={{ height: 10 }} />
        <MiniTable
          headers={["Division", "Students", "%"]}
          rows={(sections.demographics?.studentsByDivision || []).map((row: any) => [row.label, row.count, `${row.pct}%`])}
        />
      </>
    ),
  });

  pages.push({
    title: "Top performers & honor roll",
    content: (
      <>
        <Takeaway>
          Ranking requires at least {sections.performers?.qualifications?.minSubjects ?? 3} graded subjects.
          Honor bands use the overall average and the lowest subject.
        </Takeaway>
        <h3 style={{ margin: "8px 0", fontSize: 12 }}>School-wide top students</h3>
        <MiniTable
          headers={["Rank", "Student", "Average", "Letter", "Class", "Division"]}
          rows={(sections.performers?.schoolWide || []).map((row) => [
            row.rank,
            row.name,
            row.overallAverage.toFixed(2),
            row.letter || "—",
            row.className,
            row.divisionName,
          ])}
          maxRows={10}
        />
        <h3 style={{ margin: "18px 0 8px", fontSize: 12 }}>Honor roll</h3>
        <MiniTable
          headers={["Band", "Student", "Average", "GPA", "Class"]}
          rows={(sections.honorRoll || [])
            .filter((row) => row.band !== "NEAR_MISS")
            .map((row) => [
              String(row.band || "").replaceAll("_", " "),
              row.name,
              row.overallAverage.toFixed(1),
              row.gpa ?? "—",
              row.className,
            ])}
          maxRows={18}
        />
      </>
    ),
  });

  pages.push({
    title: "Double-promotion candidates",
    content: (
      <>
        <Takeaway>
          These are recommendations only. The Principal must review every criterion;
          no promotion decision has been written.
        </Takeaway>
        <div style={{ display: "grid", gap: 10 }}>
          {(sections.doublePromotion || []).slice(0, 6).map((candidate) => (
            <div key={candidate.studentId} style={{ border: `1px solid ${palette.line}`, borderRadius: 10, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 800 }}>{candidate.name}</div>
                <div style={{ fontSize: 9, fontWeight: 800, color: candidate.confidence === "HIGH" ? palette.emerald : palette.amber }}>
                  {candidate.confidence}
                </div>
              </div>
              <div style={{ fontSize: 9.5, color: palette.muted, marginTop: 2 }}>
                {candidate.currentGradeLevel} → {candidate.proposedGradeLevel} ·{" "}
                {candidate.overallAverage.toFixed(2)}% · {candidate.className}
              </div>
              <div style={{ fontSize: 8.5, color: candidate.blockers.length ? palette.rose : palette.emerald, marginTop: 4 }}>
                {candidate.blockers.length
                  ? `Blocked by: ${candidate.blockers.join(", ")}`
                  : "All default criteria met"}
              </div>
            </div>
          ))}
          {!(sections.doublePromotion || []).length ? (
            <div style={{ fontSize: 10, color: palette.muted }}>No candidates in this scope.</div>
          ) : null}
        </div>
      </>
    ),
  });

  pages.push({
    title: "Teacher performance",
    content: (
      <>
        <Takeaway>
          Completeness, timeliness, acceptance and data quality are shown separately.
          This is for support and follow-up, not disciplinary action.
        </Takeaway>
        <MiniTable
          headers={["Teacher", "Expected", "Complete", "Late", "Accept %", "Index", "Band"]}
          rows={(sections.teacherPerformance || []).map((row) => [
            row.teacherName,
            row.expectedAssignments,
            row.completeAssignments,
            row.lateAssignments,
            row.acceptanceRate ?? "—",
            row.indexScore ?? "—",
            row.indexBand ?? "—",
          ])}
          maxRows={18}
        />
      </>
    ),
  });

  pages.push({
    title: "Gradebook audit",
    content: (
      <>
        <Takeaway>
          {audit?.summary?.noGradeStudents ?? 0} students have no grades and{" "}
          {audit?.summary?.zeroOnlyStudents ?? 0} have only zero scores. A zero is
          a real grade; an empty cell is not.
        </Takeaway>
        <div style={{ height: 220 }}>
          <AuditCompositionChart data={audit?.summary} />
        </div>
        <MiniTable
          headers={["Student", "Class", "Expected", "Scored", "Zero", "Classification", "Flags"]}
          rows={(audit?.rows || []).map((row) => [
            row.name,
            row.className,
            row.expectedCells,
            row.scoredCells,
            row.zeroCells,
            row.classification,
            row.flags.join(", "),
          ])}
          maxRows={14}
        />
      </>
    ),
  });

  pages.push({
    title: "Recommendations for school review",
    content: (
      <>
        <Takeaway>
          {recommendations.length
            ? `${recommendations.length} item(s) need a decision or follow-up. Start with the critical items.`
            : "No action items for this scope."}
        </Takeaway>
        <div style={{ display: "grid", gap: 8 }}>
          {recommendations.map((item) => (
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
                <div style={{ fontSize: 8, fontWeight: 800, textTransform: "uppercase", color: palette.muted }}>
                  {item.severity}
                </div>
              </div>
              <div style={{ fontSize: 9, color: palette.muted, marginTop: 2 }}>{item.detail}</div>
              <div style={{ fontSize: 8, color: palette.indigo, marginTop: 3 }}>
                {item.action.label} → {item.action.href}
              </div>
            </div>
          ))}
        </div>
      </>
    ),
  });

  pages.push({
    title: "Definitions",
    content: (
      <div style={{ fontSize: 10, lineHeight: 1.6 }}>
        {[
          ["Submitted", "SUBMITTED, ACCEPTED or RELEASED."],
          ["Official", "ACCEPTED or RELEASED grades only."],
          ["Provisional", "Includes SUBMITTED but unreviewed grades."],
          ["Pass", "Overall average at or above the school's passing band (default 60)."],
          ["Ungraded", "No gradable score. Never counted as a failure."],
          ["All-zero", "At least one numeric score and every numeric score is 0."],
          ["Expected cell", "One student × subject room × active structure column × graded component."],
          ["Teacher complete", "Every expected cell for that room/component has a submitted status."],
          ["Small group", "Fewer than 5 graded students; the pass-rate cell is flagged."],
        ].map(([term, definition]) => (
          <p key={term} style={{ margin: "0 0 6px" }}>
            <strong>{term}:</strong> {definition}
          </p>
        ))}
      </div>
    ),
  });

  const total = pages.length + 1;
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
      <div
        className="report-print-page"
        style={{
          width: PAGE_WIDTH,
          minHeight: PAGE_HEIGHT,
          boxSizing: "border-box",
          padding: "64px 56px",
          background: "linear-gradient(160deg, #0f172a 0%, #1e1b4b 100%)",
          color: "#fff",
          fontFamily: "'Segoe UI', Arial, sans-serif",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        <div>
          <div style={{ fontSize: 11, letterSpacing: 2, textTransform: "uppercase", color: "#a5b4fc", fontWeight: 800 }}>
            GNET SMS · Academic
          </div>
          <h1 style={{ fontSize: 40, lineHeight: 1.1, margin: "28px 0 12px", letterSpacing: -1 }}>
            Grade Review Report
          </h1>
          <p style={{ fontSize: 16, color: "#c7d2fe", maxWidth: 520 }}>
            {scope?.schoolName || "School"} · {scope?.periodKindLabel || "Term"} ·{" "}
            {scope?.scopeType === "YEAR"
              ? "Full year"
              : scope?.componentLabel || scope?.periodLabel}
          </p>
        </div>
        <div style={{ fontSize: 11, lineHeight: 1.8, color: "#cbd5e1" }}>
          <div>Academic year: {scope?.schoolYearLabel || scope?.schoolYearKey || "Active year"}</div>
          <div>Mode: {scope?.statusMode || "Official"}</div>
          <div>Generated: {new Date().toLocaleString()}</div>
          <div>Prepared for: School Leadership</div>
          <div style={{ marginTop: 18, color: "#fda4af", fontWeight: 700 }}>
            Staff confidential · Contains student-level records
          </div>
        </div>
        <div style={{ fontSize: 10, color: "#94a3b8" }}>
          Page 1 / {total}
        </div>
      </div>

      {pages.map((page, index) => (
        <PdfPage key={page.title} index={index + 2} total={total} title={page.title} scope={scope}>
          {page.content}
        </PdfPage>
      ))}
    </div>
  );
}
