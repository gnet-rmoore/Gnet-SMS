import React from "react";
import { motion } from "motion/react";
import {
  Search,
  Clock,
  CheckCircle2,
  XCircle,
  Send,
  ArrowRight,
  MessageSquare,
  BookOpen,
  FileEdit,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  School,
  User,
} from "lucide-react";
import { format } from "date-fns";
import { Link } from "react-router-dom";
import { UserAvatar } from "../../../components/UserAvatar";
import {
  buildReviewMatrix,
  displayScore,
  filterByStreamTab,
  gradebookHref,
  groupBundlesByAssessment,
  groupIntoBundles,
  groupUntouchedBySubject,
  reviewStreamTabs,
  teacherSubmissionTabOf,
  type AssessmentGroup,
  type ReviewGrade,
  type TeacherSubmissionTab,
  type TeacherViewTab,
  type UntouchedAssessment,
} from "../types";
import { ReviewFilters, type ReviewPeriodRef } from "./ReviewFilters";
import { GradeReviewLoading } from "./GradeReviewLoading";
import { useMarkColors } from "../hooks/useMarkColors";
import { failMarkColor, markPercent } from "../lib/markTone";

type ViewTab = TeacherViewTab;

type Props = {
  slug: string;
  grades: ReviewGrade[];
  untouched: UntouchedAssessment[];
  /** Exact distinct-subject counts per tab from the API (page is capped). */
  statusCounts?: Record<string, number> | null;
  loading: boolean;
  periods: ReviewPeriodRef[];
  /** Active tab is owned by the page so the API can filter by it. */
  tab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
};

const TABS: {
  id: ViewTab;
  label: string;
  hint: string;
}[] = [
  { id: "RETURNED", label: "Returned", hint: "Fix and resubmit" },
  { id: "IN_REVIEW", label: "In review", hint: "Awaiting approval" },
  { id: "UNSUBMITTED", label: "Submitted", hint: "Saved marks not yet sent for review" },
  { id: "UNTOUCHED", label: "Untouched", hint: "Assigned to you with no grades entered yet" },
  { id: "APPROVED", label: "Approved", hint: "Locked marks" },
];

const TAB_TONE: Record<ViewTab, string> = {
  RETURNED: "bg-rose-50 text-rose-700",
  IN_REVIEW: "bg-amber-50 text-amber-700",
  UNSUBMITTED: "bg-slate-100 text-slate-600",
  UNTOUCHED: "bg-indigo-50 text-indigo-700",
  APPROVED: "bg-emerald-50 text-emerald-700",
};

const TAB_ICON: Record<ViewTab, React.ReactNode> = {
  RETURNED: <XCircle className="w-3.5 h-3.5" />,
  IN_REVIEW: <Clock className="w-3.5 h-3.5" />,
  UNSUBMITTED: <FileEdit className="w-3.5 h-3.5" />,
  UNTOUCHED: <BookOpen className="w-3.5 h-3.5" />,
  APPROVED: <CheckCircle2 className="w-3.5 h-3.5" />,
};

function Meta({
  icon: Icon,
  label,
  value,
  muted,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
        {label}
      </span>
      <span
        title={value}
        className={`truncate ${
          muted ? "text-xs font-semibold text-slate-400" : "text-sm font-extrabold text-slate-900"
        }`}
      >
        {value}
      </span>
    </span>
  );
}

const scoreTone = (tab: TeacherSubmissionTab) =>
  tab === "RETURNED"
    ? "bg-rose-50 text-rose-700"
    : tab === "IN_REVIEW"
      ? "bg-amber-50 text-amber-700"
      : tab === "APPROVED"
        ? "bg-emerald-50 text-emerald-700"
        : "bg-slate-100 text-slate-600";

export function TeacherSubmissions({
  slug,
  grades,
  untouched,
  statusCounts,
  loading,
  periods,
  tab,
  onTabChange,
}: Props) {
  const markColors = useMarkColors();
  const failColor = (percent: number | null | undefined) =>
    failMarkColor(percent, markColors.colors, markColors.threshold);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [term, setTerm] = React.useState("ALL");
  const [assessment, setAssessment] = React.useState("ALL");
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [streamTab, setStreamTab] = React.useState<Record<string, string>>({});

  const toggleExpand = (key: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const avgOf = (list: ReviewGrade[]) => {
    const scores = list
      .map((grade) => markPercent(grade))
      .filter((value): value is number => value != null);
    if (!scores.length) return null;
    return scores.reduce((a, b) => a + b, 0) / scores.length;
  };

  const counts = React.useMemo(() => {
    const c: Record<TeacherSubmissionTab, number> = {
      UNSUBMITTED: 0,
      IN_REVIEW: 0,
      RETURNED: 0,
      APPROVED: 0,
    };
    if (statusCounts) {
      // Exact totals from the API: count distinct subjects, not page rows.
      for (const key of Object.keys(c) as TeacherSubmissionTab[]) {
        c[key] = Number(statusCounts[key]) || 0;
      }
      return c;
    }
    // Fallback: distinct subjects in the loaded list.
    const subjects: Record<TeacherSubmissionTab, Set<string>> = {
      UNSUBMITTED: new Set(),
      IN_REVIEW: new Set(),
      RETURNED: new Set(),
      APPROVED: new Set(),
    };
    for (const g of grades) {
      subjects[teacherSubmissionTabOf(g)].add(g.subjectId || g.subject?.id || g.id);
    }
    for (const key of Object.keys(c) as TeacherSubmissionTab[]) {
      c[key] = subjects[key].size;
    }
    return c;
  }, [grades, statusCounts]);

  const matchesSearch = React.useCallback(
    (g: ReviewGrade) => {
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        (g.student?.name || "").toLowerCase().includes(q) ||
        (g.assessmentTitle || "").toLowerCase().includes(q) ||
        (g.classroom?.name || "").toLowerCase().includes(q) ||
        (g.subject?.name || "").toLowerCase().includes(q)
      );
    },
    [searchQuery]
  );

  const tabGrades = React.useMemo(
    () =>
      tab === "UNTOUCHED"
        ? []
        : grades.filter((g) => teacherSubmissionTabOf(g) === tab && matchesSearch(g)),
    [grades, tab, matchesSearch]
  );

  const assessmentGroups = React.useMemo(
    () => groupBundlesByAssessment(groupIntoBundles(tabGrades)),
    [tabGrades]
  );

  const visibleGroups = React.useMemo(
    () =>
      assessmentGroups.filter(
        (group) =>
          (term === "ALL" || (group.periodId || "") === term) &&
          (assessment === "ALL" || group.key === assessment)
      ),
    [assessmentGroups, term, assessment]
  );

  const visibleUntouched = React.useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return untouched.filter((item) => {
      if (!(term === "ALL" || (item.periodId || "") === term)) return false;
      if (!(assessment === "ALL" || item.examComponentId === assessment)) return false;
      if (!q) return true;
      return (
        item.subjectName.toLowerCase().includes(q) ||
        item.assessmentTitle.toLowerCase().includes(q) ||
        item.className.toLowerCase().includes(q) ||
        (item.periodLabel || "").toLowerCase().includes(q)
      );
    });
  }, [untouched, term, assessment, searchQuery]);

  const untouchedSubjectGroups = React.useMemo(
    () => groupUntouchedBySubject(visibleUntouched),
    [visibleUntouched]
  );

  /** Assessment filter options while the Untouched tab is active. */
  const untouchedAssessmentGroups = React.useMemo<AssessmentGroup[]>(() => {
    const map = new Map<string, AssessmentGroup>();
    for (const item of untouched) {
      if (map.has(item.examComponentId)) continue;
      map.set(item.examComponentId, {
        key: item.examComponentId,
        title: item.assessmentTitle,
        periodId: item.periodId || null,
        subjectName: "",
        bundles: [],
        grades: [],
        teacherNames: [],
        classroomNames: [],
        updatedAt: new Date(0).toISOString(),
      });
    }
    return [...map.values()];
  }, [untouched]);

  const untouchedTotals = React.useMemo(() => {
    const totals: Record<string, number> = {};
    for (const item of untouched) {
      totals[item.examComponentId] = (totals[item.examComponentId] || 0) + 1;
    }
    return totals;
  }, [untouched]);

  const untouchedSubjectCount = React.useMemo(
    () => new Set(untouched.map((item) => item.subjectId)).size,
    [untouched]
  );

  const tabCount = (id: ViewTab) =>
    id === "UNTOUCHED" ? untouchedSubjectCount : counts[id];

  const activeTab = TABS.find((item) => item.id === tab);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-gradient-to-br from-slate-950 to-slate-900 p-5 sm:p-6 rounded-[32px] text-white">
          <p className="text-xs font-bold uppercase tracking-wider text-rose-300">
            Needs action
          </p>
          <p className="text-3xl font-extrabold tracking-tight font-mono mt-2">
            {counts.RETURNED}
          </p>
          <p className="text-xs text-slate-500 mt-1">Returned for correction</p>
        </div>
        <div className="bg-white p-5 sm:p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center mb-3">
            <Clock className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">In review</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {counts.IN_REVIEW}
          </p>
        </div>
        <div className="bg-white p-5 sm:p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-slate-100 text-slate-600 rounded-xl flex items-center justify-center mb-3">
            <FileEdit className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Submitted</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {counts.UNSUBMITTED}
          </p>
        </div>
        <div className="bg-white p-5 sm:p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mb-3">
            <BookOpen className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Untouched</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {untouchedSubjectCount}
          </p>
        </div>
        <div className="bg-white p-5 sm:p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center mb-3">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Approved</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {counts.APPROVED}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Submission status"
          className="flex gap-1 overflow-x-auto rounded-2xl bg-slate-100 p-1"
        >
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                onTabChange(item.id);
                setAssessment("ALL");
              }}
              className={`shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                tab === item.id
                  ? "bg-white text-slate-900 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {item.label}
              <span
                className={`ml-1.5 rounded-md px-1 py-0.5 font-mono text-[10px] ${
                  tab === item.id ? "bg-indigo-50 text-indigo-700" : "bg-slate-200/70 text-slate-500"
                }`}
              >
                {tabCount(item.id)}
              </span>
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Filter students or assessments…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
          />
        </div>
      </div>

      <p className="text-xs text-slate-500 font-medium px-1">{activeTab?.hint}</p>

      {!loading ? (
        <ReviewFilters
          groups={tab === "UNTOUCHED" ? untouchedAssessmentGroups : assessmentGroups}
          periods={periods}
          assessmentTotals={tab === "UNTOUCHED" ? untouchedTotals : undefined}
          term={term}
          assessment={assessment}
          onTermChange={setTerm}
          onAssessmentChange={setAssessment}
        />
      ) : null}

      {loading ? (
        <GradeReviewLoading variant="submissions" />
      ) : tab === "UNTOUCHED" ? (
        untouchedSubjectGroups.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-[32px] border border-dashed border-slate-200">
            <div className="w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4 text-slate-300">
              {TAB_ICON.UNTOUCHED}
            </div>
            <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
              Nothing untouched
            </h3>
            <p className="text-slate-500 max-w-sm mx-auto mt-2 text-sm">
              Every assessment assigned to you has at least one grade entered.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {untouchedSubjectGroups.map((group, index) => (
              <motion.section
                key={group.key}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.15) }}
                className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden"
              >
                <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-50">
                  <div className="min-w-0">
                    <h3 className="text-lg font-extrabold tracking-tight text-slate-900 truncate">
                      {group.subjectName}
                    </h3>
                    <p className="text-xs text-slate-500 font-medium mt-1">
                      {group.items.length} assessment{group.items.length === 1 ? "" : "s"} with no grades
                      entered
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700">
                    {TAB_ICON.UNTOUCHED}
                    Not started
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        <th className="px-5 py-3">Assessment</th>
                        <th className="px-4 py-3">Term</th>
                        <th className="px-4 py-3">Class</th>
                        <th className="px-4 py-3 text-right">Students</th>
                        <th className="px-5 py-3 text-right">Gradebook</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {group.items.map((item) => {
                        const params = new URLSearchParams({
                          mode: "assessment",
                          classId: item.classId,
                          assessmentId: item.examComponentId,
                        });
                        if (item.periodId) params.set("periodId", item.periodId);
                        if (item.subjectId) params.set("subjectId", item.subjectId);
                        return (
                          <tr key={item.key} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 text-sm font-extrabold tracking-tight text-slate-900">
                              {item.assessmentTitle}
                            </td>
                            <td className="px-4 py-3 text-xs font-medium text-slate-500">
                              {item.periodLabel || "—"}
                            </td>
                            <td className="px-4 py-3 text-xs font-medium text-slate-500">
                              {item.className}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs font-bold text-slate-500">
                              {item.studentCount ?? "—"}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <Link
                                to={`/${slug}/gradebook?${params.toString()}`}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100"
                              >
                                Enter grades
                                <ArrowRight className="w-3.5 h-3.5" />
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </motion.section>
            ))}
          </div>
        )
      ) : visibleGroups.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-[32px] border border-dashed border-slate-200">
          <div className="w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4 text-slate-300">
            {TAB_ICON[tab]}
          </div>
          <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
            {tab === "RETURNED"
              ? "Nothing to fix"
              : tab === "IN_REVIEW"
                ? "Nothing in review"
                : tab === "UNSUBMITTED"
                  ? "Nothing submitted"
                  : "No approved marks yet"}
          </h3>
          <p className="text-slate-500 max-w-sm mx-auto mt-2 text-sm">
            {tab === "RETURNED"
              ? "When a reviewer returns a submission, it will show here with feedback."
              : tab === "IN_REVIEW"
                ? "Submit marks from Gradebook to send them for review."
                : tab === "UNSUBMITTED"
                  ? "Marks you saved but have not sent for review appear here."
                  : "Approved grades appear here after leadership signs off."}
          </p>
          {tab !== "APPROVED" && (
            <Link
              to={`/${slug}/gradebook`}
              className="mt-6 inline-flex items-center gap-1.5 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm"
            >
              Open Gradebook
              <ArrowRight className="w-4 h-4" />
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {visibleGroups.map((group) => {
            const groupAvg = avgOf(group.grades);
            return (
              <section key={group.key} className="space-y-3">
                <div className="flex flex-col gap-2 rounded-[24px] border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-indigo-600">
                      <ClipboardList className="h-3.5 w-3.5" />
                      Assessment
                    </div>
                    <h2 className="mt-1 truncate text-lg font-extrabold tracking-tight text-slate-900">
                      {group.title}
                    </h2>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-slate-500">
                      {group.subjectName ? <span>{group.subjectName}</span> : null}
                      <span>
                        {group.bundles.length} subject submission
                        {group.bundles.length === 1 ? "" : "s"}
                      </span>
                      <span>{group.grades.length} marks</span>
                      {groupAvg != null ? (
                        <span style={{ color: failColor(groupAvg) }}>
                          avg {groupAvg.toFixed(0)}%
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <span className="w-fit rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">
                    {format(new Date(group.updatedAt), "MMM d, h:mm a")}
                  </span>
                </div>

                <div className="space-y-4">
                  {group.bundles.map((bundle) => {
                    const open = expanded.has(bundle.key);
                    const streamScoped = bundle.grades.some((g) => g.subjectStreamScoped);
                    const tabs = streamScoped ? reviewStreamTabs(bundle.grades) : [];
                    const activeTab = streamScoped ? streamTab[bundle.key] || "ALL" : "ALL";
                    const matrix = buildReviewMatrix(
                      streamScoped
                        ? filterByStreamTab(bundle.grades, activeTab)
                        : bundle.grades
                    );
                    const bundleAvg = avgOf(bundle.grades);
                    const feedback = bundle.grades.find((g) => g.feedback)?.feedback;
                    const reviewer = bundle.grades.find((g) => g.reviewedBy && g.reviewer)?.reviewer;
                    return (
                      <div
                        key={bundle.key}
                        className={`overflow-hidden rounded-[24px] border bg-white transition-shadow ${
                          open
                            ? "border-indigo-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.08)]"
                            : "border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04)]"
                        }`}
                      >
                        <div className="p-4 sm:p-5">
                          <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => toggleExpand(bundle.key)}
                                aria-expanded={open}
                                className="group flex max-w-full items-center gap-2 text-left"
                              >
                                <h3 className="truncate text-base font-extrabold tracking-tight text-slate-900 transition-colors group-hover:text-indigo-700 sm:text-lg">
                                  {bundle.subjectName || "Subject"}
                                </h3>
                                <span
                                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${TAB_TONE[tab]}`}
                                >
                                  {TABS.find((item) => item.id === tab)?.label}
                                </span>
                                {open ? (
                                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                                ) : (
                                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                                )}
                              </button>
                              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
                                <Meta icon={School} label="Class" value={bundle.classroomName} />
                                <Meta icon={User} label="Teacher" value={bundle.teacherName} />
                                <Meta
                                  icon={Clock}
                                  label="Updated"
                                  value={format(new Date(bundle.updatedAt), "MMM d, h:mm a")}
                                  muted
                                />
                              </div>
                              {feedback ? (
                                <p className="mt-2 flex items-center gap-1 truncate text-xs font-medium text-rose-600">
                                  <MessageSquare className="h-3 w-3 shrink-0" />
                                  {reviewer?.name ? `Returned by ${reviewer.name}: ` : ""}
                                  {feedback}
                                </p>
                              ) : null}
                            </div>
                            <div className="hidden shrink-0 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-right sm:block">
                              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                Students
                              </p>
                              <p className="font-mono text-xl font-extrabold leading-tight text-slate-900">
                                {new Set(bundle.grades.map((g) => g.studentId)).size}
                              </p>
                              <p className="text-[11px] font-bold text-slate-500">
                                {bundle.grades.length} marks
                                {bundleAvg != null ? (
                                  <>
                                    {" · "}
                                    <span style={{ color: failColor(bundleAvg) }}>
                                      avg {bundleAvg.toFixed(0)}%
                                    </span>
                                  </>
                                ) : null}
                              </p>
                            </div>
                          </div>
                          <div className="mt-4 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleExpand(bundle.key)}
                              aria-expanded={open}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50 hover:text-indigo-700"
                            >
                              {open ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                              {open ? "Hide marks" : "View marks"}
                            </button>
                            <Link
                              to={gradebookHref(slug, bundle)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-600 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50"
                            >
                              <ArrowRight className="h-3.5 w-3.5" />
                              {tab === "RETURNED" ? "Fix in gradebook" : "Open gradebook"}
                            </Link>
                          </div>
                        </div>

                        {open ? (
                          <div className="border-t border-slate-100">
                            {tabs.length > 1 ? (
                              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
                                <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                                  Stream
                                </span>
                                {tabs.map((tabItem) => (
                                  <button
                                    key={tabItem.key}
                                    type="button"
                                    aria-pressed={activeTab === tabItem.key}
                                    onClick={() =>
                                      setStreamTab((previous) => ({
                                        ...previous,
                                        [bundle.key]: tabItem.key,
                                      }))
                                    }
                                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                                      activeTab === tabItem.key
                                        ? "border-indigo-600 bg-indigo-600 text-white"
                                        : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                                    }`}
                                  >
                                    {tabItem.label}
                                    <span
                                      className={`font-mono ${
                                        activeTab === tabItem.key
                                          ? "text-white/80"
                                          : "text-slate-400"
                                      }`}
                                    >
                                      {tabItem.count}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : null}
                            {matrix.rows.length === 0 ? (
                              <div className="px-5 py-10 text-center">
                                <BookOpen className="mx-auto h-6 w-6 text-slate-300" />
                                <p className="mt-2 text-sm font-bold text-slate-600">
                                  No marks in this stream
                                </p>
                              </div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full min-w-[620px] text-left text-sm">
                                  <thead>
                                    <tr className="border-y border-slate-100 bg-slate-50/80 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                                      <th className="sticky left-0 z-20 min-w-[15rem] bg-slate-50/95 px-4 py-3 font-extrabold">
                                        Student
                                      </th>
                                      {streamScoped ? (
                                        <th className="px-3 py-3 font-extrabold">Stream</th>
                                      ) : null}
                                      {matrix.columns.map((column) => (
                                        <th
                                          key={column.key}
                                          className="min-w-[7rem] px-3 py-3 text-center font-extrabold"
                                        >
                                          <span className="block text-slate-700">
                                            {column.column?.shortCode ||
                                              column.column?.label ||
                                              "Legacy"}
                                          </span>
                                          {column.column ? (
                                            <span className="block font-mono text-[10px] font-bold normal-case tracking-normal text-slate-400">
                                              /{column.column.maxScore} ·{" "}
                                              {column.column.weightPct}%
                                            </span>
                                          ) : null}
                                        </th>
                                      ))}
                                      <th className="px-4 py-3 text-center font-extrabold">
                                        Total
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-50">
                                    {matrix.rows.map((row) => (
                                      <tr
                                        key={row.studentId}
                                        className="group transition-colors hover:bg-slate-50/80"
                                      >
                                        <td className="sticky left-0 z-10 bg-white px-4 py-3 group-hover:bg-slate-50">
                                          <div className="flex min-w-0 items-center gap-2.5">
                                            <UserAvatar
                                              name={row.student?.name || "Student"}
                                              userId={row.student?.id}
                                              size="sm"
                                            />
                                            <div className="min-w-0">
                                              <p className="truncate text-sm font-extrabold tracking-tight text-slate-900">
                                                {row.student?.name || "Student"}
                                              </p>
                                              <p className="truncate text-xs font-medium text-slate-500">
                                                {row.student?.email || "—"}
                                              </p>
                                            </div>
                                          </div>
                                        </td>
                                        {streamScoped ? (
                                          <td className="px-3 py-3">
                                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                                              {row.stream || "None"}
                                            </span>
                                          </td>
                                        ) : null}
                                        {matrix.columns.map((column) => {
                                          const grade = row.cells[column.columnId];
                                          if (!grade) {
                                            return (
                                              <td
                                                key={column.key}
                                                className="px-3 py-3 text-center text-slate-300"
                                              >
                                                –
                                              </td>
                                            );
                                          }
                                          const rowTab = teacherSubmissionTabOf(grade);
                                          const gradeFailColor = failColor(
                                            markPercent(grade)
                                          );
                                          return (
                                            <td
                                              key={column.key}
                                              className="px-3 py-3 text-center"
                                            >
                                              <span
                                                className={`inline-block rounded-lg px-2 py-0.5 font-mono text-xs font-extrabold ${scoreTone(rowTab)}`}
                                                style={
                                                  gradeFailColor
                                                    ? { color: gradeFailColor }
                                                    : undefined
                                                }
                                              >
                                                {displayScore(grade)}
                                              </span>
                                            </td>
                                          );
                                        })}
                                        <td className="px-4 py-3 text-center">
                                          <p
                                            className="font-mono text-sm font-extrabold text-slate-900"
                                            style={
                                              failColor(row.total.weighted)
                                                ? { color: failColor(row.total.weighted) }
                                                : undefined
                                            }
                                          >
                                            {row.total.weighted != null
                                              ? `${row.total.weighted.toFixed(1)}%`
                                              : "—"}
                                          </p>
                                          <p className="font-mono text-[10px] font-bold text-slate-400">
                                            {row.total.possible > 0
                                              ? `${row.total.earned}/${row.total.possible}`
                                              : `${row.total.entered} entered`}
                                          </p>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
