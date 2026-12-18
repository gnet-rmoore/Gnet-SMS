import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  GraduationCap,
  ListChecks,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { useAuthStore } from "../../../store/authStore";
import { useAcademicCalendarQuery } from "../../academics-shared/calendar/useAcademicCalendar";
import { curriculumApi } from "../../curriculum/api";
import { unwrapItems } from "../../../lib/apiEnvelope";
import { gradeReviewApi } from "../api";
import {
  activeReportFilterChips,
  clearReportFilter,
  parseReportFilters,
  resetReportFilters,
  writeReportFilters,
} from "./lib/reportFiltersUrl";
import { buildHtmlReport } from "./lib/htmlReport";
import {
  loadSavedViews,
  removeSavedView,
  savedViewsStorageKey,
  storeSavedViews,
  upsertSavedView,
  type SavedReportView,
} from "./lib/savedReportViews";
import { useGradeReviewReportsQuery, type ReportSectionId } from "./useGradeReviewReportsQuery";
import type {
  BreakdownRow,
  DoublePromotionCandidate,
  GradeReviewReportSections,
  HonorRollStudent,
  PerformerRow,
  ReportFilters,
  SchoolRecommendation,
  TeacherPerformanceRow,
  TeacherSubmissionRow,
} from "./reportTypes";
import { ReportChartFrame, ReportMiniTable } from "./components/ReportChartFrame";
import {
  AuditCompositionChart,
  BreakdownBars,
  LetterBars,
  PassFailDonut,
  PeriodTrendChart,
  SubmissionCompositionChart,
  TeacherScatter,
  TeacherStatusBars,
} from "./components/ReportCharts";
import { ReportPrintDocument } from "./pdf/ReportPrintDocument";

function StatTile({
  icon,
  label,
  value,
  hint,
  tone = "indigo",
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  hint?: string;
  tone?: "indigo" | "emerald" | "amber" | "rose" | "slate";
}) {
  const tones: Record<string, string> = {
    indigo: "bg-indigo-50 text-indigo-600",
    emerald: "bg-emerald-50 text-emerald-600",
    amber: "bg-amber-50 text-amber-700",
    rose: "bg-rose-50 text-rose-600",
    slate: "bg-slate-100 text-slate-600",
  };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${tones[tone]}`}>
        {icon}
      </div>
      <p className="mt-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 font-mono text-2xl font-extrabold tracking-tight text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs font-medium text-slate-500">{hint}</p> : null}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      {children}
    </label>
  );
}

function LazyDetails({
  summary,
  children,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <details
      className="rounded-xl border border-slate-200 p-3"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-xs font-extrabold uppercase tracking-wide text-slate-600">
        {summary}
      </summary>
      {open ? <div className="mt-2">{children}</div> : null}
    </details>
  );
}

function SectionLoading({ title }: { title: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading {title}…
      </div>
      <div className="mt-4 h-40 animate-pulse rounded-xl bg-slate-100" />
    </div>
  );
}

function SectionGate({
  loaded,
  title,
  error,
  onRetry,
  children,
}: {
  loaded: boolean;
  title: string;
  error?: Error;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:p-5">
        <p className="text-sm font-extrabold text-rose-800">Could not load {title}</p>
        <p className="mt-1 text-xs font-medium text-rose-700">{error.message}</p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
          >
            Retry
          </button>
        ) : null}
      </div>
    );
  }
  if (!loaded) return <SectionLoading title={title} />;
  return <>{children}</>;
}

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500";

function teacherStatusTone(status: string): string {
  if (status === "COMPLETE") return "bg-emerald-50 text-emerald-700";
  if (status === "LATE") return "bg-amber-50 text-amber-800";
  if (status === "PARTIAL") return "bg-indigo-50 text-indigo-700";
  if (status === "NOT_SUBMITTED") return "bg-rose-50 text-rose-700";
  return "bg-slate-100 text-slate-600";
}

function TeacherTable({ rows }: { rows: TeacherSubmissionRow[] }) {
  return (
    <ReportMiniTable
      headers={["Teacher", "Subjects", "Expected", "Submitted", "Complete", "Pending", "Late", "Status"]}
      rows={rows.map((row) => [
        row.teacherName,
        row.subjects.join(", ") || "—",
        row.expectedAssignments,
        row.submittedAssignments,
        row.completeAssignments,
        row.pendingAssignments,
        row.lateAssignments,
        <span key={row.teacherId} className={`rounded-lg px-2 py-0.5 text-[11px] font-bold uppercase ${teacherStatusTone(row.status)}`}>
          {row.status.replaceAll("_", " ")}
        </span>,
      ])}
    />
  );
}

function BreakdownTables({ rows }: { rows: Record<string, BreakdownRow[]> }) {
  return (
    <div className="space-y-3">
      {Object.entries(rows).map(([dimension, list]) => (
        <ReportChartFrame
          key={dimension}
          title={dimension.replaceAll("_", " ").toLowerCase()}
          takeaway={
            list.length
              ? `${list[0].label}: ${list[0].passPctOfGraded}% pass (n=${list[0].graded}) is the lowest group.`
              : "No groups in this scope."
          }
          caption="Pass rate is among graded students in that group; small groups are flagged."
          state={list.length ? "ready" : "empty"}
          chart={<BreakdownBars rows={list} />}
          table={
            <ReportMiniTable
              headers={["Group", "Roster", "Graded", "Passed", "Failed", "Ungraded", "Pass %"]}
              rows={list.map((row) => [
                row.label,
                row.roster,
                row.graded,
                row.passed,
                row.failed,
                row.ungraded,
                `${row.passPctOfGraded}%${row.smallGroup ? " *" : ""}`,
              ])}
            />
          }
          csvRows={list as unknown as Array<Record<string, unknown>>}
          csvName={`grade-review-${dimension.toLowerCase()}`}
        />
      ))}
    </div>
  );
}

function PerformerTable({ rows, title }: { rows: PerformerRow[]; title: string }) {
  return (
    <ReportMiniTable
      headers={[title, "Avg", "Letter", "Subjects", "Class", "Division"]}
      rows={rows.map((row) => [
        `${row.rank}. ${row.name}`,
        row.overallAverage.toFixed(2),
        row.letter || "—",
        row.subjectsGraded,
        row.className,
        row.divisionName,
      ])}
      empty="No qualified students yet (minimum 3 graded subjects)."
    />
  );
}

function HonorRollBlock({ rows }: { rows: HonorRollStudent[] }) {
  const bands: Array<[string, HonorRollStudent["band"], string]> = [
    ["Principal's List", "PRINCIPALS_LIST", "bg-amber-50 text-amber-800"],
    ["Honor Roll", "HONOR_ROLL", "bg-indigo-50 text-indigo-700"],
    ["Merit", "MERIT", "bg-emerald-50 text-emerald-700"],
    ["Near miss", "NEAR_MISS", "bg-slate-100 text-slate-600"],
  ];
  /** Show the top of each band only - the full list is in the PDF/CSV. */
  const visible = 10;
  return (
    <div className="space-y-4">
      {bands.map(([label, band, tone]) => {
        const list = rows.filter((row) => row.band === band);
        return (
          <div key={String(band)}>
            <p className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide ${tone}`}>
              {label} · {list.length}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {list.length === 0 ? (
                <span className="text-xs text-slate-500">No students.</span>
              ) : (
                <>
                  {list.slice(0, visible).map((row) => (
                    <span key={row.studentId} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700">
                      {row.name} · {row.overallAverage.toFixed(1)}% · {row.className}
                    </span>
                  ))}
                  {list.length > visible ? (
                    <span className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-500">
                      +{list.length - visible} more
                    </span>
                  ) : null}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CriteriaCard({ candidate }: { candidate: DoublePromotionCandidate }) {
  const eligible = candidate.eligible ?? candidate.blockers.length === 0;
  const met = candidate.criteria.filter((item) => item.met).length;
  const total = candidate.criteria.length;
  const nextGrade =
    candidate.nextGradeLevel && candidate.nextGradeLevel !== "–"
      ? candidate.nextGradeLevel
      : null;
  const confidenceTone =
    candidate.confidence === "HIGH"
      ? "bg-emerald-50 text-emerald-700"
      : candidate.confidence === "MEDIUM"
        ? "bg-amber-50 text-amber-800"
        : "bg-slate-100 text-slate-600";
  return (
    <div
      className={`rounded-2xl border p-4 ${
        eligible ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-extrabold text-slate-900">{candidate.name}</p>
          <p className="text-xs font-medium text-slate-500">
            {candidate.className} · {candidate.divisionName} · {candidate.overallAverage.toFixed(2)}%
          </p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500">
            {candidate.letter ? <span>Overall grade {candidate.letter}</span> : null}
            {candidate.rankInClass != null ? <span>Class rank #{candidate.rankInClass}</span> : null}
            {candidate.rankInDivision != null ? (
              <span>Division rank #{candidate.rankInDivision}</span>
            ) : null}
            {candidate.attendanceRate != null ? (
              <span>Attendance {candidate.attendanceRate}%</span>
            ) : null}
            <span>
              {met}/{total} checks met
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${
              eligible ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600"
            }`}
          >
            {eligible ? "Recommended" : "Near miss"}
          </span>
          <span className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold uppercase ${confidenceTone}`}>
            {candidate.confidence}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-white/80 px-3 py-2 text-sm font-bold text-indigo-700 ring-1 ring-indigo-100">
        <span>{candidate.currentGradeLevel}</span>
        {nextGrade ? (
          <>
            <ArrowRight className="h-3.5 w-3.5" />
            <span className="text-slate-400 line-through" title="Normal promotion (skipped)">
              {nextGrade}
            </span>
          </>
        ) : null}
        <ArrowRight className="h-3.5 w-3.5" />
        <span>{candidate.proposedGradeLevel}</span>
        {eligible ? (
          <span className="ms-auto rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-indigo-600">
            Skips one grade
          </span>
        ) : null}
      </div>

      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {candidate.criteria.map((item) => (
          <li key={item.key} className="flex items-start gap-1.5 text-xs">
            {item.met ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
            )}
            <span className={item.met ? "text-slate-600" : "font-bold text-rose-700"}>
              {item.label}: {item.value} <span className="text-slate-400">({item.required})</span>
            </span>
          </li>
        ))}
      </ul>
      <p
        className={`mt-3 text-[11px] font-bold uppercase tracking-wide ${
          eligible ? "text-emerald-700" : "text-amber-700"
        }`}
      >
        {eligible
          ? "Recommendation only · Principal approval required"
          : "Not recommended yet · see the checks above"}
      </p>
    </div>
  );
}

function RecommendationCard({ item }: { item: SchoolRecommendation }) {
  const tone =
    item.severity === "CRITICAL"
      ? "border-rose-200 bg-rose-50"
      : item.severity === "WARNING"
        ? "border-amber-200 bg-amber-50"
        : "border-indigo-200 bg-indigo-50";
  const icon =
    item.severity === "CRITICAL" ? (
      <ShieldAlert className="h-4 w-4 text-rose-600" />
    ) : item.severity === "WARNING" ? (
      <AlertTriangle className="h-4 w-4 text-amber-600" />
    ) : (
      <Sparkles className="h-4 w-4 text-indigo-600" />
    );
  return (
    <div className={`rounded-2xl border p-4 ${tone}`}>
      <div className="flex items-start gap-2">
        {icon}
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-slate-900">{item.title}</p>
          <p className="mt-1 text-xs font-medium leading-relaxed text-slate-700">{item.detail}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {Object.entries(item.evidence).map(([key, value]) => (
              <span key={key} className="rounded-lg bg-white/70 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                {key}: {String(value)}
              </span>
            ))}
          </div>
          <Link to={item.action.href} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-indigo-700 hover:underline">
            {item.action.label} <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}

export function ReportsTab() {
  const { t } = useTranslation("pages");
  const r = (key: string, fallback: string) =>
    t(`gradeReview.reports.${key}`, { defaultValue: fallback });
  const { school, user } = useAuthStore();
  const { periods, activePeriod, loading: calendarLoading } = useAcademicCalendarQuery();
  // Every filter lives in the URL: reports are shareable, bookmarkable and
  // survive reload/Back exactly as shown.
  const [params, setParams] = useSearchParams();
  const filters = React.useMemo(() => parseReportFilters(params), [params]);
  const [classrooms, setClassrooms] = React.useState<Array<{ id: string; name: string; subjectId?: string | null }>>([]);
  const [divisions, setDivisions] = React.useState<Array<{ id: string; name: string }>>([]);
  const [subjects, setSubjects] = React.useState<Array<{ id: string; name: string; code?: string | null }>>([]);
  const [gradeLevels, setGradeLevels] = React.useState<Array<{ id: string; name: string }>>([]);
  const [teachers, setTeachers] = React.useState<Array<{ id: string; name: string }>>([]);
  const [exportSection, setExportSection] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const storageKey = savedViewsStorageKey(school?.id || "", user?.id || "");
  const [savedViews, setSavedViews] = React.useState<SavedReportView[]>([]);
  const [viewName, setViewName] = React.useState("");
  const [selectedViewId, setSelectedViewId] = React.useState("");

  React.useEffect(() => {
    setSavedViews(loadSavedViews(storageKey));
  }, [storageKey]);

  React.useEffect(() => {
    if (filters.periodId) return;
    const next = String(activePeriod?.id || periods[0]?.id || "");
    if (!next) return;
    setParams(writeReportFilters(params, { ...filters, periodId: next }), {
      replace: true,
    });
  }, [activePeriod?.id, periods, filters, params, setParams]);

  React.useEffect(() => {
    if (!school?.id) return;
    let cancelled = false;
    void gradeReviewApi.fetchReportClassrooms(school.id).then((rows) => {
      if (!cancelled) setClassrooms((Array.isArray(rows) ? rows : []).filter((row) => !row.subjectId));
    }).catch(() => {
      if (!cancelled) setClassrooms([]);
    });
    void gradeReviewApi.fetchReportDivisions(school.id).then((rows) => {
      if (!cancelled) setDivisions(Array.isArray(rows) ? rows : []);
    }).catch(() => {
      if (!cancelled) setDivisions([]);
    });
    void gradeReviewApi.fetchReportGradeLevels(school.id).then((raw: any) => {
      if (cancelled) return;
      const list = Array.isArray(raw) ? raw : unwrapItems<any>(raw);
      setGradeLevels(
        (Array.isArray(list) ? list : [])
          .filter((level: any) => level?.id)
          .map((level: any) => ({ id: String(level.id), name: String(level.name || level.id) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    }).catch(() => {
      if (!cancelled) setGradeLevels([]);
    });
    void gradeReviewApi.fetchReportTeachers(school.id).then((rows) => {
      if (cancelled) return;
      setTeachers(
        (Array.isArray(rows) ? rows : [])
          .filter((row) => String(row.role || "").toUpperCase() === "TEACHER")
          .map((row) => ({ id: String(row.id), name: String(row.name || row.id) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    }).catch(() => {
      if (!cancelled) setTeachers([]);
    });
    void curriculumApi.fetchSubjects(school.id, 1, 200).then((raw: any) => {
      if (cancelled) return;
      const list = Array.isArray(raw) ? raw : unwrapItems<any>(raw);
      setSubjects(
        (Array.isArray(list) ? list : [])
          .filter((subject: any) => subject?.id)
          .map((subject: any) => ({
            id: String(subject.id),
            name: String(subject.name || subject.code || subject.id),
            code: subject.code ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    }).catch(() => {
      if (!cancelled) setSubjects([]);
    });
    return () => {
      cancelled = true;
    };
  }, [school?.id]);

  const progressive = useGradeReviewReportsQuery(filters);
  const { sections, scope, loadedSections, firstQuery } = progressive;
  const promotionRows = sections.doublePromotion || [];
  const isRecommendedPromotion = (candidate: DoublePromotionCandidate) =>
    candidate.eligible ?? candidate.blockers.length === 0;
  const recommendedPromotions = promotionRows.filter(isRecommendedPromotion);
  const nearMissPromotions = promotionRows.filter(
    (candidate) => !isRecommendedPromotion(candidate)
  );
  const hasSection = (section: ReportSectionId) => loadedSections.has(section);
  const errorFor = (section: ReportSectionId) =>
    progressive.errors.find((item) => item.section === section)?.error;

  const selectedPeriod = periods.find((period: any) => String(period.id) === String(filters.periodId));
  const components: any[] = selectedPeriod?.examComponents || [];

  const update = React.useCallback(
    (patch: Partial<ReportFilters>) => {
      setParams(
        writeReportFilters(params, { ...filters, ...patch, page: patch.page ?? 1 }),
        { replace: true }
      );
    },
    [params, filters, setParams]
  );

  const chips = activeReportFilterChips(filters);
  const chipLabel = (key: keyof ReportFilters, value: string): string => {
    switch (key) {
      case "periodId":
        return periods.find((p: any) => String(p.id) === value)?.label || "Period";
      case "examComponentId":
        return (
          periods
            .flatMap((p: any) => p.examComponents || [])
            .find((c: any) => String(c.id) === value)?.label || "Assessment"
        );
      case "classId":
        return classrooms.find((room) => room.id === value)?.name || "Class";
      case "divisionId":
        return divisions.find((division) => division.id === value)?.name || "Division";
      case "gradeLevelId":
        return gradeLevels.find((level) => level.id === value)?.name || "Grade level";
      case "subjectId":
        return subjects.find((subject) => subject.id === value)?.name || "Subject";
      case "teacherId":
        return teachers.find((teacher) => teacher.id === value)?.name || "Teacher";
      case "stream":
        return value === "ARTS" ? "Arts" : "Science";
      case "gender":
        return value === "MALE" ? "Male" : "Female";
      case "statusMode":
        return "Official marks only";
      case "auditFilter":
        return `Audit: ${value}`;
      case "includeInactive":
        return "Includes inactive learners";
      default:
        return value;
    }
  };
  const clearChip = (key: keyof ReportFilters) => {
    setParams(writeReportFilters(params, clearReportFilter(filters, key)), {
      replace: true,
    });
  };
  const resetAllFilters = () => {
    setParams(writeReportFilters(params, resetReportFilters()), { replace: true });
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard may be unavailable */
    }
  };
  const applySavedView = (id: string) => {
    const view = savedViews.find((item) => item.id === id);
    if (view) setParams(writeReportFilters(params, view.filters), { replace: true });
  };
  const saveCurrentView = () => {
    const name = viewName.trim();
    if (!name) return;
    const next = upsertSavedView(savedViews, {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      filters,
    });
    setSavedViews(next);
    storeSavedViews(storageKey, next);
    setViewName("");
  };
  const deleteSavedView = (id: string) => {
    const next = removeSavedView(savedViews, id);
    setSavedViews(next);
    storeSavedViews(storageKey, next);
  };

  const downloadHtml = () => {
    const html = buildHtmlReport({
      scope: scope || undefined,
      sections,
      recommendations: sections.recommendations || [],
    });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `GNET_GradeReview_${scope?.schoolYearKey || "report"}.html`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const downloadExcel = async () => {
    try {
      // Excel support is loaded on demand: it is a large library and only
      // used when someone actually downloads a workbook.
      const { excelReportBytes } = await import("./lib/excelReport");
      const bytes = excelReportBytes({
        scope: scope || undefined,
        sections,
        recommendations: sections.recommendations || [],
      });
      const blob = new Blob([bytes as unknown as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `GNET_GradeReview_${scope?.schoolYearKey || "report"}.xlsx`;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      console.error("Excel export failed", err);
    }
  };

  const downloadCsv = async (section?: string) => {
    if (!school?.id) return;
    try {
      const text = await gradeReviewApi.exportReportsCsv(
        school.id,
        section ? { ...filters, section } : filters
      );
      const blob = new Blob([String(text || "")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `GNET_GradeReview${section ? `_${section}` : ""}_${
        scope?.schoolYearKey || "report"
      }.csv`;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      console.error("CSV export failed", err);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600">
              {r("eyebrow", "Reports")}
            </p>
            <h2 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900">
              {r("title", "Grade analytics & school review")}
            </h2>
            <p className="mt-1 text-sm font-medium text-slate-500">
              {r(
                "subtitle",
                "Official reviewed grades by default. Every percentage names its denominator."
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => progressive.refresh()}
              disabled={progressive.isFetching || progressive.preparingPdf}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${progressive.isFetching ? "animate-spin" : ""}`} />
              {r("refresh", "Refresh")}
            </button>
            <select
              className="min-h-10 rounded-xl border border-slate-200 bg-white px-2 text-sm font-bold text-slate-600"
              value={exportSection}
              onChange={(event) => setExportSection(event.target.value)}
              aria-label={r("exportSection", "Section to export")}
            >
              <option value="">{r("wholeReport", "Whole report")}</option>
              <option value="submission">Submission</option>
              <option value="teachers">Teachers</option>
              <option value="passFail">Pass / fail</option>
              <option value="breakdowns">Breakdowns</option>
              <option value="performers">Top performers</option>
              <option value="honorroll">Honor roll</option>
              <option value="promotion">Promotion</option>
              <option value="teacherperformance">Teacher performance</option>
              <option value="audit">Audit</option>
            </select>
            <button
              type="button"
              onClick={() => void downloadCsv(exportSection || undefined)}
              disabled={progressive.preparingPdf}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              {r("csv", "CSV")}
            </button>
            <button
              type="button"
              onClick={downloadHtml}
              disabled={progressive.preparingPdf || !scope}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              title={r(
                "htmlHint",
                "Styled report with charts and a chart/table toggle (opens in any browser, printable)"
              )}
            >
              <Download className="h-4 w-4" />
              {r("html", "HTML report")}
            </button>
            <button
              type="button"
              onClick={() => void downloadExcel()}
              disabled={progressive.preparingPdf || !scope}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              title={r(
                "excelHint",
                "Every section as a formatted Excel sheet (titles, filters, column widths)"
              )}
            >
              <Download className="h-4 w-4" />
              {r("excel", "Excel")}
            </button>
            <button
              type="button"
              onClick={() => progressive.requestPdf()}
              disabled={progressive.preparingPdf || !scope}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {progressive.preparingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {progressive.preparingPdf ? r("preparingPdf", "Preparing PDF…") : r("pdf", "Download PDF")}
            </button>
          </div>
        </div>

        <fieldset
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6"
          disabled={progressive.preparingPdf}
        >
          <Field label={r("reportType", "Report type")}>
            <select
              className={inputClass}
              value={filters.scopeType}
              onChange={(event) =>
                update({
                  scopeType: event.target.value as ReportFilters["scopeType"],
                  examComponentId: null,
                })
              }
            >
              <option value="PERIOD">{r("termSemester", "Term / Semester")}</option>
              <option value="COMPONENT">{r("assessmentPeriod", "Assessment period")}</option>
              <option value="YEAR">{r("fullYear", "Full year")}</option>
            </select>
          </Field>
          {filters.scopeType !== "YEAR" ? (
            <Field label={r("period", "Period")}>
              <select
                className={inputClass}
                value={filters.periodId || ""}
                disabled={calendarLoading}
                onChange={(event) => update({ periodId: event.target.value, examComponentId: null })}
              >
                <option value="">{r("selectPeriod", "Select period…")}</option>
                {periods.map((period: any) => (
                  <option key={String(period.id)} value={String(period.id)}>
                    {period.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {filters.scopeType === "COMPONENT" ? (
            <Field label={r("assessment", "Assessment")}>
              <select
                className={inputClass}
                value={filters.examComponentId || ""}
                onChange={(event) => update({ examComponentId: event.target.value })}
              >
                <option value="">{r("selectAssessment", "Select assessment…")}</option>
                {components.map((component: any) => (
                  <option key={String(component.id)} value={String(component.id)}>
                    {component.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label={r("class", "Class")}>
            <select className={inputClass} value={filters.classId || ""} onChange={(event) => update({ classId: event.target.value || null })}>
              <option value="">{r("allClasses", "All classes")}</option>
              {classrooms.map((room) => (
                <option key={room.id} value={room.id}>{room.name}</option>
              ))}
            </select>
          </Field>
          <Field label={r("division", "Division")}>
            <select className={inputClass} value={filters.divisionId || ""} onChange={(event) => update({ divisionId: event.target.value || null })}>
              <option value="">{r("allDivisions", "All divisions")}</option>
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>{division.name}</option>
              ))}
            </select>
          </Field>
          <Field label={r("gradeLevel", "Grade level")}>
            <select className={inputClass} value={filters.gradeLevelId || ""} onChange={(event) => update({ gradeLevelId: event.target.value || null })}>
              <option value="">{r("allGradeLevels", "All grade levels")}</option>
              {gradeLevels.map((level) => (
                <option key={level.id} value={level.id}>{level.name}</option>
              ))}
            </select>
          </Field>
          <Field label={r("subject", "Subject")}>
            <select className={inputClass} value={filters.subjectId || ""} onChange={(event) => update({ subjectId: event.target.value || null })}>
              <option value="">{r("allSubjects", "All subjects")}</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>{subject.name}</option>
              ))}
            </select>
          </Field>
          <Field label={r("teacher", "Teacher")}>
            <select className={inputClass} value={filters.teacherId || ""} onChange={(event) => update({ teacherId: event.target.value || null })}>
              <option value="">{r("allTeachers", "All teachers")}</option>
              {teachers.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>{teacher.name}</option>
              ))}
            </select>
          </Field>
          <Field label={r("minSubjects", "Min. subjects (honors)")}>
            <input
              type="number"
              min={1}
              max={10}
              inputMode="numeric"
              className={inputClass}
              value={filters.minSubjects ?? ""}
              placeholder={filters.subjectId ? "1" : "3"}
              onChange={(event) =>
                update({
                  minSubjects: event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </Field>
          <Field label={r("attendanceMin", "Attendance min (%)")}>
            <input
              type="number"
              min={0}
              max={100}
              inputMode="numeric"
              className={inputClass}
              value={filters.attendanceMin ?? ""}
              placeholder="95"
              onChange={(event) =>
                update({
                  attendanceMin: event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </Field>
          {school?.streamEnforcement ? (
            <Field label={r("stream", "Stream")}>
              <select className={inputClass} value={filters.stream || ""} onChange={(event) => update({ stream: (event.target.value || null) as ReportFilters["stream"] })}>
                <option value="">{r("allStreams", "All streams")}</option>
                <option value="ARTS">Arts</option>
                <option value="SCIENCE">Science</option>
              </select>
            </Field>
          ) : null}
          <Field label={r("gender", "Gender")}>
            <select className={inputClass} value={filters.gender || ""} onChange={(event) => update({ gender: (event.target.value || null) as ReportFilters["gender"] })}>
              <option value="">{r("allGenders", "All genders")}</option>
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
            </select>
          </Field>
          <Field label={r("gradeMode", "Grade mode")}>
            <select className={inputClass} value={filters.statusMode} onChange={(event) => update({ statusMode: event.target.value as ReportFilters["statusMode"] })}>
              <option value="OFFICIAL">{r("official", "Official (approved only)")}</option>
              <option value="PROVISIONAL">
                {r("provisional", "Provisional (includes submitted for review)")}
              </option>
            </select>
          </Field>
        </fieldset>

        {/* Active filters: one removable chip each, plus reset and share. */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <button
              key={`${chip.key}:${chip.value}`}
              type="button"
              onClick={() => clearChip(chip.key)}
              className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-100 hover:bg-indigo-100"
            >
              {chipLabel(chip.key, chip.value)}
              <X className="h-3 w-3" />
            </button>
          ))}
          {chips.length ? (
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[11px] font-bold text-slate-500 underline-offset-2 hover:underline"
            >
              {r("resetFilters", "Reset all")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void copyLink()}
            className="ms-auto inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
          >
            <Copy className="h-3 w-3" />
            {copied ? r("linkCopied", "Link copied") : r("copyLink", "Copy link")}
          </button>
        </div>

        {/* Saved views: named filter sets on this device. */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Bookmark className="h-4 w-4 text-slate-400" />
          <select
            className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-sm font-bold text-slate-700"
            value={selectedViewId}
            onChange={(event) => {
              setSelectedViewId(event.target.value);
              applySavedView(event.target.value);
            }}
          >
            <option value="">{r("savedViews", "Saved views")}</option>
            {savedViews.map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </select>
          <input
            value={viewName}
            onChange={(event) => setViewName(event.target.value)}
            placeholder={r("viewName", "Name this view…")}
            className="h-9 w-44 rounded-xl border border-slate-200 px-2 text-sm text-slate-700"
          />
          <button
            type="button"
            onClick={saveCurrentView}
            disabled={!viewName.trim()}
            className="h-9 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-40"
          >
            {r("saveView", "Save view")}
          </button>
          {selectedViewId ? (
            <button
              type="button"
              onClick={() => {
                deleteSavedView(selectedViewId);
                setSelectedViewId("");
              }}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 px-2 text-xs font-bold text-slate-500 hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        {scope ? (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
            <CalendarDays className="h-3.5 w-3.5 text-indigo-500" />
            {scope.schoolYearLabel || scope.schoolYearKey} · {scope.scopeType === "YEAR" ? "Full year" : scope.componentLabel || scope.periodLabel}
            {scope.filters?.subjectId
              ? ` · ${subjects.find((subject) => subject.id === scope.filters.subjectId)?.name || "Subject"}`
              : ""}{" "}
            · Pass mark {scope.threshold}% ·{" "}
            <span className={scope.statusMode === "OFFICIAL" ? "text-emerald-700" : "text-amber-700"}>
              {scope.statusMode === "OFFICIAL" ? "Official" : "Provisional"}
            </span>
            {scope.statusMode === "PROVISIONAL" ? (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-100">
                Includes submitted marks (may change until approved)
              </span>
            ) : null}
          </p>
        ) : null}
        {!progressive.allSectionsLoaded ? (
          <p className="mt-2 flex items-center gap-2 text-xs font-bold text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {r("loadingSections", "Loading report sections top to bottom")} · {loadedSections.size}/{progressive.totalSections}
          </p>
        ) : null}
        {progressive.pdfError ? (
          <p className="mt-2 text-xs font-bold text-rose-600">{progressive.pdfError}</p>
        ) : null}
      </div>

      {firstQuery?.isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((index) => (
            <div key={index} className="h-40 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : firstQuery?.isError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-rose-500" />
          <p className="mt-2 font-extrabold text-rose-800">{r("couldNotBuild", "Could not build the report")}</p>
          <p className="mt-1 text-sm text-rose-700">{(firstQuery.error as Error)?.message}</p>
          <button type="button" onClick={() => void firstQuery.refetch()} className="mt-3 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white">
            {r("retry", "Retry")}
          </button>
        </div>
      ) : (
        <>
          {firstQuery.data?.warnings?.length ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">
              {firstQuery.data.warnings.map((warning) => (
                <p key={warning.code}>{warning.message}</p>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
            <StatTile icon={<BarChart3 className="h-4 w-4" />} label="Submitted cells" value={`${sections.submission?.submittedPct ?? 0}%`} hint={`${sections.submission?.submittedCells ?? 0}/${sections.submission?.expectedCells ?? 0}`} />
            <StatTile icon={<GraduationCap className="h-4 w-4" />} label="Pass rate" value={`${sections.passFail?.passPctOfGraded ?? 0}%`} hint={`${sections.passFail?.passed ?? 0} of ${sections.passFail?.graded ?? 0} graded`} tone="emerald" />
            <StatTile icon={<Users className="h-4 w-4" />} label="Teachers complete" value={hasSection("teachers") ? (sections.teachers || []).filter((row: TeacherSubmissionRow) => row.status === "COMPLETE").length : "…"} hint={hasSection("teachers") ? `${(sections.teachers || []).length} with assignments` : "Loading…"} tone="indigo" />
            <StatTile icon={<AlertTriangle className="h-4 w-4" />} label="Audit flags" value={hasSection("audit") ? (sections.audit?.summary?.noGradeStudents ?? 0) + (sections.audit?.summary?.zeroOnlyStudents ?? 0) : "…"} hint={hasSection("audit") ? "No grades or all-zero" : "Loading…"} tone="amber" />
            <StatTile icon={<ListChecks className="h-4 w-4" />} label="Recommendations" value={hasSection("recommendations") ? (sections.recommendations || []).length : "…"} hint={hasSection("recommendations") ? "For school review" : "Loading…"} tone="slate" />
            <StatTile icon={<Award className="h-4 w-4" />} label="Honor candidates" value={hasSection("honorroll") ? (sections.honorRoll || []).filter((row: HonorRollStudent) => row.band !== "NEAR_MISS").length : "…"} hint={hasSection("honorroll") ? "Principal's List · Honor · Merit" : "Loading…"} tone="emerald" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ReportChartFrame
              title="Submission composition"
              takeaway={`${sections.submission?.submittedPct ?? 0}% of expected grade cells were submitted; ${sections.submission?.missingCells ?? 0} cells are still missing.`}
              caption={`Submitted includes SUBMITTED, ACCEPTED and RELEASED. n = ${sections.submission?.expectedCells ?? 0} expected cells.`}
              state={sections.submission?.expectedCells ? "ready" : "empty"}
              chart={<SubmissionCompositionChart data={sections.submission} />}
              table={
                <ReportMiniTable
                  headers={["Measure", "Count", "Percent"]}
                  rows={[
                    ["Submitted", sections.submission?.submittedCells ?? 0, `${sections.submission?.submittedPct ?? 0}%`],
                    ["Draft", sections.submission?.draftCells ?? 0, "—"],
                    ["Returned", sections.submission?.returnedCells ?? 0, "—"],
                    ["Missing", sections.submission?.missingCells ?? 0, "—"],
                    ...((sections.submission?.otherCells ?? 0) > 0
                      ? [["Other status", sections.submission?.otherCells ?? 0, "—"]]
                      : []),
                  ]}
                />
              }
            />
            <ReportChartFrame
              title="Pass / fail / ungraded"
              takeaway={`${sections.passFail?.passPctOfGraded ?? 0}% of graded students passed. ${sections.passFail?.ungraded ?? 0} students are ungraded and are not counted as failures.`}
              caption={`Pass mark ${sections.passFail?.threshold ?? 0}%. Official mode uses accepted grades only. ${sections.passFail?.partiallyGraded ?? 0} graded student(s) have fewer than 3 subjects and are counted above.`}
              chart={<PassFailDonut data={sections.passFail} />}
              table={
                <ReportMiniTable
                  headers={["Outcome", "Students", "% of graded", "% of roster"]}
                  rows={[
                    ["Passed", sections.passFail?.passed ?? 0, `${sections.passFail?.passPctOfGraded ?? 0}%`, `${sections.passFail?.passPctOfRoster ?? 0}%`],
                    ["Failed", sections.passFail?.failed ?? 0, `${sections.passFail?.failPctOfGraded ?? 0}%`, `${sections.passFail?.failPctOfRoster ?? 0}%`],
                    ["Ungraded", sections.passFail?.ungraded ?? 0, "—", `${sections.passFail?.ungradedPctOfRoster ?? 0}%`],
                  ]}
                />
              }
            />
          </div>

          {(sections.trend || []).length > 1 ? (
            <ReportChartFrame
              title="Year trend"
              takeaway={`Pass rate moves from ${sections.trend?.[0]?.passPct ?? 0}% in ${
                sections.trend?.[0]?.label ?? "the first period"
              } to ${sections.trend?.[sections.trend.length - 1]?.passPct ?? 0}% in ${
                sections.trend?.[sections.trend.length - 1]?.label ?? "the last period"
              }.`}
              caption="One point per academic period. Submission and pass rate share a 0–100% scale."
              chart={<PeriodTrendChart rows={sections.trend || []} />}
              table={
                <ReportMiniTable
                  headers={["Period", "Roster", "Graded", "Passed", "Ungraded", "Pass %", "Submitted %"]}
                  rows={(sections.trend || []).map((row) => [
                    row.label,
                    row.roster,
                    row.graded,
                    row.passed,
                    row.ungraded,
                    `${row.passPct}%`,
                    `${row.submittedPct}%`,
                  ])}
                />
              }
            />
          ) : null}

          <SectionGate loaded={hasSection("teachers")} title="teacher submissions" error={errorFor("teachers")} onRetry={() => progressive.retrySection("teachers")}>
            <ReportChartFrame
              title="Teacher submission status"
              takeaway={`${(sections.teachers || []).filter((row: TeacherSubmissionRow) => row.status === "NOT_SUBMITTED").length} teacher(s) have not submitted; ${(sections.teachers || []).filter((row: TeacherSubmissionRow) => row.status === "LATE").length} submitted late.`}
              caption="One row per teacher with an expected subject room. Assistants are listed but never counted as submitters."
              state={(sections.teachers || []).length ? "ready" : "empty"}
              chart={<TeacherStatusBars rows={sections.teachers || []} />}
              table={<TeacherTable rows={sections.teachers || []} />}
              csvRows={sections.teachers as unknown as Array<Record<string, unknown>>}
              csvName="grade-review-teachers"
            />
          </SectionGate>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ReportChartFrame
              title="Letter distribution"
              takeaway={`${sections.passFail?.letterDistribution?.[0]?.letter ?? "—"} is the most common letter grade.`}
              caption="Letters come from the school's CLASS grade legend."
              chart={<LetterBars rows={sections.passFail?.letterDistribution || []} />}
              table={
                <ReportMiniTable
                  headers={["Letter", "Students", "%"]}
                  rows={(sections.passFail?.letterDistribution || []).map((row) => [row.letter, row.count, `${row.pct}%`])}
                />
              }
            />
          </div>

          <SectionGate loaded={hasSection("students")} title="outcome breakdowns" error={errorFor("students")} onRetry={() => progressive.retrySection("students")}>
            <BreakdownTables rows={sections.breakdowns || {}} />
          </SectionGate>

          <SectionGate loaded={hasSection("demographics")} title="school demographics" error={errorFor("demographics")} onRetry={() => progressive.retrySection("demographics")}>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <h3 className="text-sm font-extrabold tracking-tight text-slate-900">School profile & demographics</h3>
              <p className="mt-1 text-xs font-medium text-slate-500">
                School-wide context – it does not follow the class/subject filters.
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {sections.demographics?.totals?.activeStudents ?? 0} active students · {sections.demographics?.totals?.teachers ?? 0} teachers · {sections.demographics?.totals?.classes ?? 0} classes · {sections.demographics?.totals?.subjectRooms ?? 0} subject rooms
              </p>
              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                {([
                  ["Gender", sections.demographics?.studentsByGender],
                  ["Stream", sections.demographics?.studentsByStream],
                  ["Division", sections.demographics?.studentsByDivision],
                  ["Grade level", sections.demographics?.studentsByGradeLevel],
                  ["Class", sections.demographics?.studentsByClass],
                ] as Array<[string, Array<{ label: string; count: number; pct: number }>]>).map(([label, rows]) => (
                  <div key={label}>
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
                    <div className="space-y-1.5">
                      {(rows || []).slice(0, 8).map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-slate-600">{row.label}</span>
                          <span className="font-mono font-bold text-slate-900">{row.count} · {row.pct}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </SectionGate>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <SectionGate loaded={hasSection("performers")} title="top performers" error={errorFor("performers")} onRetry={() => progressive.retrySection("performers")}>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <h3 className="text-sm font-extrabold tracking-tight text-slate-900">Top performers · school-wide</h3>
              <p className="mb-3 mt-1 text-xs text-slate-500">Minimum {sections.performers?.qualifications?.minSubjects ?? 3} graded subjects. Ties share a rank.</p>
              <PerformerTable rows={sections.performers?.schoolWide || []} title="Student" />
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <LazyDetails
                  summary={
                    <>
                      By division · {Object.keys(sections.performers?.byDivision || {}).length}
                    </>
                  }
                >
                  <div className="space-y-3">
                    {Object.entries(sections.performers?.byDivision || {}).map(([key, rows]) => (
                      <div key={key}>
                        <p className="mb-1 text-[11px] font-bold text-indigo-700">{rows[0]?.divisionName || key}</p>
                        <PerformerTable rows={rows} title="Student" />
                      </div>
                    ))}
                  </div>
                </LazyDetails>
                <LazyDetails
                  summary={
                    <>
                      By class · {Object.keys(sections.performers?.byClass || {}).length}
                    </>
                  }
                >
                  <div className="space-y-3">
                    {Object.entries(sections.performers?.byClass || {}).map(([key, rows]) => (
                      <div key={key}>
                        <p className="mb-1 text-[11px] font-bold text-indigo-700">{rows[0]?.className || key}</p>
                        <PerformerTable rows={rows} title="Student" />
                      </div>
                    ))}
                  </div>
                </LazyDetails>
              </div>
            </div>
            </SectionGate>
            <SectionGate loaded={hasSection("honorroll")} title="honor roll" error={errorFor("honorroll")} onRetry={() => progressive.retrySection("honorroll")}>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <h3 className="text-sm font-extrabold tracking-tight text-slate-900">Honor roll</h3>
              <p className="mb-3 mt-1 text-xs text-slate-500">Eligibility uses the school average and lowest subject. Near-miss is not an award.</p>
              <HonorRollBlock rows={sections.honorRoll || []} />
            </div>
            </SectionGate>
          </div>

          <SectionGate loaded={hasSection("promotion")} title="double-promotion candidates" error={errorFor("promotion")} onRetry={() => progressive.retrySection("promotion")}>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-extrabold tracking-tight text-slate-900">Double-promotion recommendations</h3>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-100">
                {recommendedPromotions.length} recommended
              </span>
            </div>
            <p className="mb-3 mt-1 text-xs text-slate-500">
              A recommended student meets every default check and would skip one grade (e.g. Grade 4 → Grade 6 instead of Grade 5). Advisory only: the Principal must approve, and nothing is written to promotion records. Suspended students are excluded.
            </p>
            {recommendedPromotions.length ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {recommendedPromotions.map((candidate) => (
                  <CriteriaCard key={candidate.studentId} candidate={candidate} />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                No student meets every double-promotion check in this scope.
              </p>
            )}
            {nearMissPromotions.length ? (
              <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <summary className="cursor-pointer text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Near miss · not recommended ({nearMissPromotions.length})
                </summary>
                <p className="mt-2 text-xs text-slate-500">
                  Strong students who miss at least one check. Shown for follow-up only.
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {nearMissPromotions.map((candidate) => (
                    <CriteriaCard key={candidate.studentId} candidate={candidate} />
                  ))}
                </div>
              </details>
            ) : null}
          </div>
          </SectionGate>

          <SectionGate loaded={hasSection("teacherperformance")} title="teacher performance" error={errorFor("teacherperformance")} onRetry={() => progressive.retrySection("teacherperformance")}>
          <ReportChartFrame
            title="Teacher performance"
            takeaway="Completeness is the share of expected assignments fully submitted; the index also weighs timeliness, acceptance and data quality."
            caption="For support and follow-up, not disciplinary action. Hover a point for the teacher; the table has every metric."
            state={(sections.teacherPerformance || []).length ? "ready" : "empty"}
            chart={<TeacherScatter rows={sections.teacherPerformance || []} />}
            table={
              <ReportMiniTable
                headers={["Teacher", "Expected", "Complete", "Late", "Accept %", "Index", "Band"]}
                rows={(sections.teacherPerformance || []).map((row: TeacherPerformanceRow) => [
                  row.teacherName,
                  row.expectedAssignments,
                  row.completeAssignments,
                  row.lateAssignments,
                  row.acceptanceRate ?? "—",
                  row.indexScore ?? "—",
                  row.indexBand ?? "—",
                ])}
              />
            }
            csvRows={sections.teacherPerformance as unknown as Array<Record<string, unknown>>}
            csvName="grade-review-teacher-performance"
          />
          </SectionGate>

          <SectionGate loaded={hasSection("audit")} title="gradebook audit" error={errorFor("audit")} onRetry={() => progressive.retrySection("audit")}>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold tracking-tight text-slate-900">Gradebook audit</h3>
                <p className="mt-1 text-xs text-slate-500">
                  No grades, all-zero, has-zero, partial, complete, draft-only, invalid and orphan entries are separate.
                </p>
              </div>
              <select
                className={`${inputClass} w-auto`}
                value={filters.auditFilter || ""}
                onChange={(event) => update({ auditFilter: event.target.value || null })}
              >
                <option value="">{r("allAuditRows", "All audit rows")}</option>
                {["NO_GRADES", "ZERO_ONLY", "HAS_ZERO", "PARTIAL", "COMPLETE", "DRAFT_ONLY", "INVALID", "ORPHAN_COLUMN", "OUT_OF_SCOPE_COLUMN", "UNATTACHED_ENTRY", "INVALID_SCORE", "DUPLICATE_SLOT"].map((filter) => (
                  <option key={filter} value={filter}>{filter.replaceAll("_", " ")}</option>
                ))}
              </select>
            </div>
            <div className="mt-4">
              <ReportChartFrame
                title="Audit composition"
                takeaway={`${sections.audit?.summary?.noGradeStudents ?? 0} student(s) have no grades; ${sections.audit?.summary?.zeroOnlyStudents ?? 0} have only zero scores.`}
                caption="A score of 0 is a real grade. An empty cell is not. Students can be partial and have a zero at the same time."
                chart={<AuditCompositionChart data={sections.audit?.summary} />}
                table={
                  <ReportMiniTable
                    headers={["Class", "Students"]}
                    rows={[
                      ["No grades", sections.audit?.summary?.composition?.noGrades ?? sections.audit?.summary?.noGradeStudents ?? 0],
                      ["All-zero", sections.audit?.summary?.composition?.zeroOnly ?? sections.audit?.summary?.zeroOnlyStudents ?? 0],
                      ["Invalid", sections.audit?.summary?.composition?.invalid ?? 0],
                      ["Partial", sections.audit?.summary?.composition?.partial ?? 0],
                      ["Complete", sections.audit?.summary?.composition?.complete ?? 0],
                    ]}
                  />
                }
              />
            </div>
            <div className="mt-3">
              <ReportMiniTable
                headers={["Student", "Class", "Division", "Expected", "Scored", "Zero", "Avg %", "Classification", "Flags"]}
                rows={(sections.audit?.rows || []).map((row) => [
                  row.name,
                  row.className,
                  row.division,
                  row.expectedCells,
                  row.scoredCells,
                  row.zeroCells,
                  row.numericAverage ?? "—",
                  row.classification,
                  row.flags.join(", "),
                ])}
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                {sections.audit?.total ?? 0} rows · page {sections.audit?.page ?? 1}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={(sections.audit?.page ?? 1) <= 1}
                  onClick={() => update({ page: Math.max(1, (filters.page || 1) - 1) })}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  {r("previous", "Previous")}
                </button>
                <button
                  type="button"
                  disabled={(sections.audit?.page ?? 1) * (filters.pageSize || 25) >= (sections.audit?.total ?? 0)}
                  onClick={() => update({ page: (filters.page || 1) + 1 })}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  {r("next", "Next")}
                </button>
              </div>
            </div>
          </div>
          </SectionGate>

          <SectionGate loaded={hasSection("recommendations")} title="school review recommendations" error={errorFor("recommendations")} onRetry={() => progressive.retrySection("recommendations")}>
          <div className="space-y-3">
            <h3 className="text-sm font-extrabold tracking-tight text-slate-900">Recommendations for school review</h3>
            {(sections.recommendations || []).length ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {(sections.recommendations || []).map((item) => (
                  <RecommendationCard key={item.id} item={item} />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                No action items for this scope.
              </p>
            )}
          </div>
          </SectionGate>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-500">
            <p className="font-bold uppercase tracking-wider text-slate-400">How to read this</p>
            <p className="mt-1">
              “Submitted” means SUBMITTED, ACCEPTED or RELEASED. Official results use ACCEPTED/RELEASED only.
              A student with no grades is UNGRADED, never a failure. A zero score is a real score; an empty cell is not.
              Stream-scoped subjects use the student's Arts/Science structure; a shared All-students subject uses Default.
            </p>
          </div>

          {/* Hidden A4 pages captured by the client-side PDF engine. */}
          {progressive.exporting ? (
            <ReportPrintDocument
              scope={scope}
              sections={sections}
              recommendations={sections.recommendations || []}
              logoUrl={school?.logoUrl}
              filterLabels={{
                classId: classrooms.find((room) => room.id === filters.classId)?.name,
                divisionId: divisions.find((division) => division.id === filters.divisionId)?.name,
                stream:
                  filters.stream === "ARTS"
                    ? "Arts"
                    : filters.stream === "SCIENCE"
                      ? "Science"
                      : undefined,
                gender:
                  filters.gender === "MALE"
                    ? "Male"
                    : filters.gender === "FEMALE"
                      ? "Female"
                      : undefined,
              }}
              warnings={firstQuery.data?.warnings || []}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
