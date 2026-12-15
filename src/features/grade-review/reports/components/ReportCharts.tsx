import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import type {
  BreakdownRow,
  GradebookAuditSummary,
  PassFailOverview,
  SubmissionCompliance,
  TeacherPerformanceRow,
} from "../reportTypes";

export const REPORT_COLORS = {
  submitted: "#4f46e5",
  accepted: "#059669",
  pending: "#f59e0b",
  returned: "#e11d48",
  missing: "#cbd5e1",
  passed: "#059669",
  failed: "#e11d48",
  ungraded: "#94a3b8",
  arts: "#7c3aed",
  science: "#0d9488",
};

const TOOLTIP_STYLE = {
  backgroundColor: "#0f172a",
  borderRadius: "12px",
  border: "none",
  color: "#f8fafc",
  fontSize: 12,
} as const;

const AXIS = { fill: "#64748b", fontSize: 11, fontWeight: 600 } as const;

function ChartHeight({ children }: { children: React.ReactElement }) {
  // Fill the caller's height: the web tab gives the frame a fixed height and
  // the PDF gives each figure an exact A4-safe height. The minimum keeps a
  // chart visible if a future caller forgets to size its container.
  return (
    <div className="h-full min-h-40 w-full">
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export function SubmissionCompositionChart({ data }: { data?: SubmissionCompliance }) {
  const row = [
    {
      name: "Submitted",
      submitted: data?.submittedCells ?? 0,
      draft: data?.draftCells ?? 0,
      returned: data?.returnedCells ?? 0,
      other: data?.otherCells ?? 0,
      missing: data?.missingCells ?? 0,
    },
  ];
  return (
    <ChartHeight>
      <BarChart data={row} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
        <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis type="category" dataKey="name" hide />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
        <Bar dataKey="submitted" name="Submitted" stackId="a" fill={REPORT_COLORS.submitted} isAnimationActive={false} />
        <Bar dataKey="draft" name="Draft" stackId="a" fill={REPORT_COLORS.pending} isAnimationActive={false} />
        <Bar dataKey="returned" name="Returned" stackId="a" fill={REPORT_COLORS.returned} isAnimationActive={false} />
        <Bar dataKey="other" name="Other" stackId="a" fill="#94a3b8" isAnimationActive={false} />
        <Bar dataKey="missing" name="Missing" stackId="a" fill={REPORT_COLORS.missing} radius={[0, 6, 6, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartHeight>
  );
}

export function PassFailDonut({ data }: { data?: PassFailOverview }) {
  const rows = [
    { name: "Passed", value: data?.passed ?? 0, color: REPORT_COLORS.passed },
    { name: "Failed", value: data?.failed ?? 0, color: REPORT_COLORS.failed },
    { name: "Ungraded", value: data?.ungraded ?? 0, color: REPORT_COLORS.ungraded },
  ].filter((row) => row.value > 0);
  return (
    <ChartHeight>
      <PieChart>
        <Pie
          data={rows}
          dataKey="value"
          nameKey="name"
          innerRadius="55%"
          outerRadius="82%"
          paddingAngle={2}
          isAnimationActive={false}
        >
          {rows.map((row) => (
            <Cell key={row.name} fill={row.color} />
          ))}
        </Pie>
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          formatter={(value: any, name: any) => {
            const total = rows.reduce((sum, row) => sum + row.value, 0);
            const share = total ? Math.round((Number(value) / total) * 1000) / 10 : 0;
            return [`${value} · ${share}%`, name];
          }}
        />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
      </PieChart>
    </ChartHeight>
  );
}

export function TeacherStatusBars({
  rows = [],
}: {
  rows?: Array<{ status: string }>;
}) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.status, (counts.get(row.status) || 0) + 1);
  const data = [...counts.entries()].map(([status, count]) => ({
    status: status.replaceAll("_", " "),
    count,
  }));
  return (
    <ChartHeight>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 20, left: 4, bottom: 8 }}>
        <CartesianGrid horizontal={false} stroke="#f1f5f9" />
        <XAxis type="number" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis type="category" dataKey="status" width={118} tick={AXIS} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Bar dataKey="count" name="Teachers" fill={REPORT_COLORS.submitted} radius={[0, 6, 6, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartHeight>
  );
}

export function BreakdownBars({
  rows,
  limit = 8,
}: {
  rows: BreakdownRow[];
  limit?: number;
}) {
  const data = [...rows]
    .sort((a, b) => a.passPctOfGraded - b.passPctOfGraded)
    .slice(0, limit)
    .map((row) => ({ label: row.label, pass: row.passPctOfGraded, n: row.graded }));
  return (
    <ChartHeight>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 24, left: 4, bottom: 8 }}>
        <CartesianGrid horizontal={false} stroke="#f1f5f9" />
        <XAxis type="number" domain={[0, 100]} tick={AXIS} axisLine={false} tickLine={false} unit="%" />
        <YAxis type="category" dataKey="label" width={110} tick={AXIS} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value: any) => [`${value}%`, "Pass rate"]} />
        <Bar dataKey="pass" name="Pass rate" fill={REPORT_COLORS.accepted} radius={[0, 6, 6, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartHeight>
  );
}

export function AuditCompositionChart({ data }: { data?: GradebookAuditSummary }) {
  const row = [
    {
      name: "Audit",
      noGrades: data?.composition?.noGrades ?? data?.noGradeStudents ?? 0,
      zeroOnly: data?.composition?.zeroOnly ?? data?.zeroOnlyStudents ?? 0,
      invalid: data?.composition?.invalid ?? 0,
      partial: data?.composition?.partial ?? 0,
      complete: data?.composition?.complete ?? data?.completeStudents ?? 0,
    },
  ];
  return (
    <ChartHeight>
      <BarChart data={row} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
        <XAxis type="number" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis type="category" dataKey="name" hide />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
        <Bar dataKey="noGrades" name="No grades" stackId="a" fill={REPORT_COLORS.missing} isAnimationActive={false} />
        <Bar dataKey="zeroOnly" name="All-zero" stackId="a" fill={REPORT_COLORS.returned} isAnimationActive={false} />
        <Bar dataKey="invalid" name="Invalid" stackId="a" fill="#9f1239" isAnimationActive={false} />
        <Bar dataKey="partial" name="Partial" stackId="a" fill={REPORT_COLORS.pending} isAnimationActive={false} />
        <Bar dataKey="complete" name="Complete" stackId="a" fill={REPORT_COLORS.accepted} radius={[0, 6, 6, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartHeight>
  );
}

export function TeacherScatter({ rows }: { rows: TeacherPerformanceRow[] }) {
  const data = rows
    .filter((row) => row.expectedAssignments > 0 && row.indexScore != null)
    .map((row) => ({
      name: row.teacherName,
      completeness: Math.round((row.completeAssignments / row.expectedAssignments) * 100),
      index: row.indexScore,
      entries: Math.max(1, row.entriesSubmitted),
    }));
  return (
    <ChartHeight>
      <ScatterChart margin={{ top: 12, right: 20, left: 0, bottom: 8 }}>
        <CartesianGrid stroke="#f1f5f9" />
        <XAxis type="number" dataKey="completeness" name="Complete %" unit="%" domain={[0, 100]} tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis type="number" dataKey="index" name="Index" domain={[0, 100]} tick={AXIS} axisLine={false} tickLine={false} />
        <ZAxis type="number" dataKey="entries" range={[60, 260]} />
        <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ strokeDasharray: "3 3" }} />
        <Scatter data={data} fill={REPORT_COLORS.submitted} isAnimationActive={false} />
      </ScatterChart>
    </ChartHeight>
  );
}

export function LetterBars({
  rows,
}: {
  rows: Array<{ letter: string; count: number; pct: number }>;
}) {
  return (
    <ChartHeight>
      <BarChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
        <CartesianGrid vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="letter" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Bar dataKey="count" name="Students" fill={REPORT_COLORS.submitted} radius={[6, 6, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartHeight>
  );
}

export function PeriodTrendChart({
  rows = [],
}: {
  rows?: Array<{ label: string; passPct: number; submittedPct: number; averageScore: number | null }>;
}) {
  return (
    <ChartHeight>
      <LineChart data={rows} margin={{ top: 10, right: 18, left: 0, bottom: 8 }}>
        <CartesianGrid vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={16} />
        <YAxis domain={[0, 100]} tick={AXIS} axisLine={false} tickLine={false} unit="%" />
        <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value: any) => [`${value}%`]} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
        <Line type="monotone" dataKey="submittedPct" name="Submitted" stroke={REPORT_COLORS.submitted} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
        <Line type="monotone" dataKey="passPct" name="Pass rate" stroke={REPORT_COLORS.accepted} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
      </LineChart>
    </ChartHeight>
  );
}
