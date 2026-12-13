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
} from "lucide-react";
import { format } from "date-fns";
import { Link } from "react-router-dom";
import { UserAvatar } from "../../../components/UserAvatar";
import {
  displayScore,
  gradebookHref,
  groupBundlesByAssessment,
  groupIntoBundles,
  groupTeacherGradesBySubject,
  groupUntouchedBySubject,
  teacherSubmissionTabOf,
  type AssessmentGroup,
  type ReviewGrade,
  type TeacherSubmissionTab,
  type UntouchedAssessment,
} from "../types";
import { ReviewFilters, type ReviewPeriodRef } from "./ReviewFilters";

type ViewTab = TeacherSubmissionTab | "UNTOUCHED";

type Props = {
  slug: string;
  grades: ReviewGrade[];
  untouched: UntouchedAssessment[];
  loading: boolean;
  periods: ReviewPeriodRef[];
};

const TABS: {
  id: ViewTab;
  label: string;
  hint: string;
}[] = [
  { id: "RETURNED", label: "Returned", hint: "Fix and resubmit" },
  { id: "IN_REVIEW", label: "In review", hint: "Awaiting approval" },
  { id: "UNSUBMITTED", label: "Unsubmitted", hint: "Entered but not sent for review" },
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

const assessmentKeyOf = (g: ReviewGrade) =>
  g.examComponentId || g.examId || g.assessmentTitle || "assessment";

const assessmentTitleOf = (g: ReviewGrade) =>
  g.assessmentTitle || g.examComponent?.label || g.exam?.title || "Assessment";

const columnLabelOf = (g: ReviewGrade) =>
  g.structureColumn?.shortCode ||
  g.structureColumn?.label ||
  g.structureColumnId ||
  "Overall";

export function TeacherSubmissions({ slug, grades, untouched, loading, periods }: Props) {
  const [tab, setTab] = React.useState<ViewTab>("RETURNED");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [term, setTerm] = React.useState("ALL");
  const [assessment, setAssessment] = React.useState("ALL");
  const tabInitialized = React.useRef(false);

  const counts = React.useMemo(() => {
    const c: Record<TeacherSubmissionTab, number> = {
      UNSUBMITTED: 0,
      IN_REVIEW: 0,
      RETURNED: 0,
      APPROVED: 0,
    };
    for (const g of grades) c[teacherSubmissionTabOf(g)] += 1;
    return c;
  }, [grades]);

  React.useEffect(() => {
    if (loading || tabInitialized.current) return;
    tabInitialized.current = true;
    if (counts.RETURNED > 0) setTab("RETURNED");
    else if (counts.IN_REVIEW > 0) setTab("IN_REVIEW");
    else if (counts.UNSUBMITTED > 0) setTab("UNSUBMITTED");
    else if (untouched.length > 0) setTab("UNTOUCHED");
    else setTab("APPROVED");
  }, [loading, counts, untouched.length]);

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

  const visibleGrades = React.useMemo(
    () =>
      tabGrades.filter(
        (g) =>
          (term === "ALL" || (g.examComponent?.periodId || "") === term) &&
          (assessment === "ALL" || assessmentKeyOf(g) === assessment)
      ),
    [tabGrades, term, assessment]
  );

  const subjectGroups = React.useMemo(
    () => groupTeacherGradesBySubject(visibleGrades),
    [visibleGrades]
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

  const tabCount = (id: ViewTab) =>
    id === "UNTOUCHED" ? untouched.length : counts[id];

  const activeTab = TABS.find((item) => item.id === tab);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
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
            <Send className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">In review</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {counts.IN_REVIEW}
          </p>
        </div>
        <div className="bg-white p-5 sm:p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mb-3">
            <FileEdit className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Unsubmitted</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {counts.UNSUBMITTED}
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

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="inline-flex flex-wrap p-1 bg-slate-100 rounded-2xl">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setAssessment("ALL");
              }}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                tab === item.id
                  ? "bg-white text-slate-900 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {item.label}
              <span className="ml-1.5 font-mono text-slate-400">{tabCount(item.id)}</span>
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
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-40 bg-white border border-slate-200 rounded-[32px] animate-pulse"
            />
          ))}
        </div>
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
      ) : subjectGroups.length === 0 ? (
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
                  ? "Nothing unsubmitted"
                  : "No approved marks yet"}
          </h3>
          <p className="text-slate-500 max-w-sm mx-auto mt-2 text-sm">
            {tab === "RETURNED"
              ? "When a reviewer returns a submission, it will show here with feedback."
              : tab === "IN_REVIEW"
                ? "Submit marks from Gradebook to send them for review."
                : tab === "UNSUBMITTED"
                  ? "Marks you entered but have not submitted appear here."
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
        <div className="space-y-6">
          {subjectGroups.map((group, index) => (
            <motion.section
              key={group.key}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.15) }}
              className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden"
            >
              <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-50">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold tracking-tight text-slate-900 truncate">
                      {group.subjectName}
                    </h3>
                    {group.subjectCode && (
                      <span className="font-mono text-[11px] font-bold text-slate-400">
                        {group.subjectCode}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-medium mt-1 truncate">
                    {group.classroomNames.join(" · ") || "Classroom"} ·{" "}
                    {group.grades.length} mark{group.grades.length === 1 ? "" : "s"} ·{" "}
                    {format(new Date(group.updatedAt), "MMM d, h:mm a")}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(["RETURNED", "IN_REVIEW", "UNSUBMITTED", "APPROVED"] as const).map(
                    (key) =>
                      group.counts[key] > 0 ? (
                        <span
                          key={key}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold ${TAB_TONE[key]}`}
                        >
                          {TAB_ICON[key]}
                          {group.counts[key]}
                        </span>
                      ) : null
                  )}
                  <Link
                    to={gradebookHref(slug, group.grades[0])}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm"
                  >
                    Open
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      <th className="px-5 py-3">Student</th>
                      <th className="px-4 py-3">Assessment</th>
                      <th className="px-4 py-3">Column</th>
                      <th className="px-4 py-3 text-right">Score</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Updated</th>
                      <th className="px-3 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {group.grades.map((grade) => {
                      const name = grade.student?.name || "Student";
                      const rowTab = teacherSubmissionTabOf(grade);
                      return (
                        <tr key={grade.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <UserAvatar name={name} userId={grade.student?.id} size="sm" />
                              <div className="min-w-0">
                                <p className="text-sm font-extrabold tracking-tight text-slate-900 truncate">
                                  {name}
                                </p>
                                {rowTab === "RETURNED" && grade.feedback && (
                                  <p className="text-xs text-rose-600 truncate max-w-[220px] flex items-center gap-1">
                                    <MessageSquare className="w-3 h-3 shrink-0" />
                                    {grade.feedback}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-slate-600 max-w-[180px] truncate">
                            {assessmentTitleOf(grade)}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-mono text-xs font-bold text-slate-500">
                              {columnLabelOf(grade)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-extrabold text-slate-900 whitespace-nowrap">
                            {displayScore(grade)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider ${TAB_TONE[rowTab]}`}
                            >
                              {TAB_ICON[rowTab]}
                              {TABS.find((item) => item.id === rowTab)?.label}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right text-xs font-medium text-slate-400 whitespace-nowrap">
                            {format(new Date(grade.updatedAt || grade.enteredAt), "MMM d, h:mm a")}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <Link
                              to={gradebookHref(slug, grade)}
                              aria-label={`Open ${assessmentTitleOf(grade)} in gradebook`}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 transition-colors"
                            >
                              <ArrowRight className="w-4 h-4" />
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
      )}
    </div>
  );
}
