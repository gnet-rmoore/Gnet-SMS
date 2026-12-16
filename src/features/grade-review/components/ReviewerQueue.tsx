import React from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronRight,
  BookOpen,
  User,
  Clock,
  ClipboardList,
  Layers,
  CheckCheck,
  Inbox,
  School,
  ArrowRight,
} from "lucide-react";
import { format } from "date-fns";
import { Link } from "react-router-dom";
import {
  FeatureModalShell,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { confirmAction } from "../../../lib/swal";
import { UserAvatar } from "../../../components/UserAvatar";
import { StudentStreamBadge } from "../../../components/StudentStreamBadge";
import { gradeReviewApi } from "../api";
import {
  buildReviewMatrix,
  displayScore,
  filterByStreamTab,
  groupBundlesByAssessment,
  groupIntoBundles,
  gradebookHref,
  reviewStreamTabs,
  withoutReviewedGrades,
  type ReviewGrade,
  type SubmissionBundle,
} from "../types";
import { ListFilterBar } from "../../../components/ui";
import { useListFilters, type FilterFieldDef } from "../../list-filters";
import { ReviewFilters, type ReviewPeriodRef } from "./ReviewFilters";
import { GradeReviewLoading } from "./GradeReviewLoading";
import { notifyGradeDataChanged } from "../../../lib/queryInvalidation";
import { useMarkColors } from "../hooks/useMarkColors";
import { failMarkColor, markPercent } from "../lib/markTone";

type Props = {
  schoolId: string;
  slug: string;
  grades: ReviewGrade[];
  loading: boolean;
  periods: ReviewPeriodRef[];
  /** School-wide submission totals per assessment key. */
  assessmentTotals: Record<string, number>;
  /** Whole-queue filter options (all teachers/classes), not just this page. */
  facets?: {
    teachers: Array<{ id: string; name: string }>;
    classrooms: Array<{ id: string; name: string }>;
  };
  onRefresh: () => Promise<void>;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
};

function BundleMeta({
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
          muted
            ? "text-xs font-semibold text-slate-400"
            : "text-base font-extrabold text-slate-900"
        }`}
      >
        {value}
      </span>
    </span>
  );
}

export function ReviewerQueue({
  schoolId,
  slug,
  grades,
  loading,
  periods,
  assessmentTotals,
  facets,
  onRefresh,
  showToast,
}: Props) {
  const markColors = useMarkColors();
  const failColor = (percent: number | null | undefined) =>
    failMarkColor(percent, markColors.colors, markColors.threshold);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  /** Active stream tab per submission bundle (defaults to ALL). */
  const [streamTab, setStreamTab] = React.useState<Record<string, string>>({});
  /** Term (Exam period) then assessment navigation. */
  const [term, setTerm] = React.useState("ALL");
  const [assessment, setAssessment] = React.useState("ALL");
  const [busy, setBusy] = React.useState(false);
  const [rejectModal, setRejectModal] = React.useState<{
    ids: string[];
    feedback: string;
    label: string;
  } | null>(null);
  /**
   * Marks just decided, keyed by the `updatedAt` they had when decided. They
   * are hidden immediately while the queue refetches. A row that comes back
   * with a different timestamp (reopened, resubmitted or edited) is shown
   * again instead of staying hidden forever.
   */
  const [reviewedStamps, setReviewedStamps] = React.useState<Map<string, string>>(
    () => new Map()
  );
  const queueGrades = React.useMemo(
    () => withoutReviewedGrades(grades, reviewedStamps.keys()),
    [grades, reviewedStamps]
  );
  React.useEffect(() => {
    setReviewedStamps((previous) => {
      if (!previous.size) return previous;
      const current = new Map(
        grades.map((grade) => [grade.id, grade.updatedAt || grade.enteredAt || ""])
      );
      let changed = false;
      const next = new Map(previous);
      for (const [id, stamp] of previous) {
        const now = current.get(id);
        if (now === undefined || now !== stamp) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [grades]);
  const markReviewed = (ids: string[]) => {
    if (!ids.length) return;
    const stamps = new Map(
      queueGrades.map((grade) => [grade.id, grade.updatedAt || grade.enteredAt || ""])
    );
    setReviewedStamps((previous) => {
      const next = new Map(previous);
      for (const id of ids) next.set(id, stamps.get(id) || "");
      return next;
    });
  };

  // Filter options come from the whole queue when the server provides facets;
  // the loaded page is only a fallback.
  const teachers = React.useMemo(() => {
    if (facets?.teachers?.length) {
      return facets.teachers.map((item) => [item.id, item.name] as [string, string]);
    }
    const map = new Map<string, string>();
    for (const g of queueGrades) {
      const id = g.enteredBy || g.teacher?.id;
      if (id) map.set(id, g.teacher?.name || "Teacher");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [queueGrades, facets]);

  const classrooms = React.useMemo(() => {
    if (facets?.classrooms?.length) {
      return facets.classrooms.map((item) => [item.id, item.name] as [string, string]);
    }
    const map = new Map<string, string>();
    for (const g of queueGrades) {
      if (g.classId) map.set(g.classId, g.classroom?.name || "Classroom");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [queueGrades, facets]);

  const filterFields: FilterFieldDef[] = React.useMemo(
    () => [
      {
        key: "teacherId",
        label: "Teacher",
        type: "enum",
        primary: true,
        allLabel: "All teachers",
        options: teachers.map(([value, label]) => ({ value, label })),
      },
      {
        key: "classId",
        label: "Class",
        type: "enum",
        primary: true,
        allLabel: "All classes",
        options: classrooms.map(([value, label]) => ({ value, label })),
      },
    ],
    [teachers, classrooms]
  );

  const filters = useListFilters({ fields: filterFields, syncUrl: true });

  const filtered = React.useMemo(() => {
    const q = filters.committedQ.toLowerCase().trim();
    return queueGrades.filter((g) => {
      if (
        filters.values.teacherId &&
        (g.enteredBy || g.teacher?.id) !== filters.values.teacherId
      )
        return false;
      if (filters.values.classId && g.classId !== filters.values.classId) return false;
      if (!q) return true;
      return (
        (g.student?.name || "").toLowerCase().includes(q) ||
        (g.student?.email || "").toLowerCase().includes(q) ||
        (g.assessmentTitle || "").toLowerCase().includes(q) ||
        (g.exam?.title || "").toLowerCase().includes(q) ||
        (g.teacher?.name || "").toLowerCase().includes(q) ||
        (g.classroom?.name || "").toLowerCase().includes(q) ||
        (g.subject?.name || "").toLowerCase().includes(q)
      );
    });
  }, [queueGrades, filters.committedQ, filters.values.teacherId, filters.values.classId]);

  const bundles = React.useMemo(() => groupIntoBundles(filtered), [filtered]);
  const assessmentGroups = React.useMemo(
    () => groupBundlesByAssessment(bundles),
    [bundles]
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
  const reviewFilterActive = term !== "ALL" || assessment !== "ALL";
  // True pending total from the API; falls back to the loaded page.
  const pendingSubmissionTotal = React.useMemo(
    () =>
      Object.values(assessmentTotals).reduce((sum, value) => sum + value, 0) ||
      bundles.length,
    [assessmentTotals, bundles.length]
  );

  // Derived per-bundle tab/column data is expensive on large review queues and
  // must not be recomputed for every checkbox or expand toggle.
  const bundleViews = React.useMemo(() => {
    const map = new Map<
      string,
      {
        tabs: ReturnType<typeof reviewStreamTabs>;
        streamScoped: boolean;
        matrix: ReturnType<typeof buildReviewMatrix>;
      }
    >();
    for (const group of visibleGroups) {
      for (const bundle of group.bundles) {
        // Only expanded cards render tabs/column groups; skip the rest so a
        // large queue stays responsive.
        if (!expanded.has(bundle.key)) continue;
        // Stream tabs only make sense for an Arts/Science-scoped subject.
        const streamScoped = bundle.grades.some((g) => g.subjectStreamScoped);
        const tabs = streamScoped ? reviewStreamTabs(bundle.grades) : [];
        const activeTab = streamScoped ? streamTab[bundle.key] || "ALL" : "ALL";
        map.set(bundle.key, {
          tabs,
          streamScoped,
          matrix: buildReviewMatrix(
            streamScoped ? filterByStreamTab(bundle.grades, activeTab) : bundle.grades
          ),
        });
      }
    }
    return map;
  }, [visibleGroups, streamTab, expanded]);

  const toggleExpand = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelect = (ids: string[], on?: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const shouldOn = on ?? !ids.every((id) => next.has(id));
      for (const id of ids) {
        if (shouldOn) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const selectAllVisible = () => {
    const ids = filtered.map((g) => g.id);
    const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
    toggleSelect(ids, !allOn);
  };

  const runReview = async (
    ids: string[],
    status: "ACCEPTED" | "REJECTED",
    feedback?: string
  ) => {
    if (!ids.length) return;
    setBusy(true);
    try {
      if (ids.length === 1) {
        await gradeReviewApi.reviewEntry(ids[0], {
          status,
          feedback,
          isLocked: status === "ACCEPTED",
        });
      } else {
        const result = await gradeReviewApi.reviewBatch(schoolId, {
          ids,
          status,
          feedback,
        });
        const failedIds = new Set<string>(
          (result?.failed || [])
            .map((failure: any) => String(failure?.id || ""))
            .filter(Boolean)
        );
        // Hide the decided marks right away; the background refetch only
        // reconciles totals and pulls the next items into the page.
        markReviewed(ids.filter((id) => !failedIds.has(id)));
        if (result?.failed?.length) {
          const reasons = [...new Set(
            result.failed
              .map((failure: any) => failure?.error)
              .filter((message: unknown): message is string => Boolean(message))
          )];
          const detail = reasons.slice(0, 3).join(" · ");
          showToast(
            `${result.reviewed} updated, ${result.failed.length} failed${detail ? `: ${detail}` : ""}`,
            "error"
          );
          // Keep the failed rows selected (and the return dialog open) so the
          // reviewer can act on the reasons instead of starting over.
          setSelected(failedIds);
          setRejectModal((previous) =>
            previous ? { ...previous, ids: [...failedIds] } : previous
          );
        } else {
          showToast(
            status === "ACCEPTED"
              ? `Approved ${result?.reviewed ?? ids.length} grades`
              : `Returned ${result?.reviewed ?? ids.length} grades`,
            "success"
          );
          setSelected(new Set());
          setRejectModal(null);
        }
        // A decision changed marks: refresh the queue, the teacher's
        // submissions, reports and badges together.
        notifyGradeDataChanged();
        void onRefresh();
        return;
      }
      markReviewed(ids);
      showToast(
        status === "ACCEPTED" ? "Grade approved" : "Grade returned to teacher",
        "success"
      );
      setSelected((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      setRejectModal(null);
      notifyGradeDataChanged();
      void onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to update grade", "error");
    } finally {
      setBusy(false);
    }
  };

  const approveIds = async (ids: string[], label: string) => {
    const ok = await confirmAction({
      title: ids.length > 1 ? "Approve this submission?" : "Approve this grade?",
      text:
        ids.length > 1
          ? `${label} — ${ids.length} student marks will lock as accepted.`
          : label,
      confirmText: "Approve",
      icon: "question",
    });
    if (!ok) return;
    await runReview(ids, "ACCEPTED");
  };

  const avgOf = (list: ReviewGrade[]) => {
    // Compare percentages, not raw points from columns with different maxes.
    const scores = list
      .map((grade) => markPercent(grade))
      .filter((value): value is number => value != null);
    if (!scores.length) return null;
    return scores.reduce((a, b) => a + b, 0) / scores.length;
  };
  const avgScore = (bundle: SubmissionBundle) => avgOf(bundle.grades);
  const uniqueStudentCount = (list: ReviewGrade[]) =>
    new Set(list.map((g) => g.studentId)).size;
  const uniqueSubjectCount = (list: ReviewGrade[]) =>
    new Set(list.map((g) => g.subjectId || g.subject?.id || "unknown")).size;
  const uniqueColumnCount = (list: ReviewGrade[]) =>
    new Set(list.map((g) => g.structureColumnId || "none")).size;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-gradient-to-br from-slate-950 to-slate-900 p-6 rounded-[32px] text-white sm:col-span-1">
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-300">
            Awaiting review
          </p>
          <p className="text-3xl font-extrabold tracking-tight font-mono mt-2">
            {pendingSubmissionTotal}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {pendingSubmissionTotal === 1 ? "submission" : "submissions"} in queue ·{" "}
            {uniqueStudentCount(queueGrades)} student
            {uniqueStudentCount(queueGrades) === 1 ? "" : "s"} on this page ·{" "}
            {assessmentGroups.length} assessment{assessmentGroups.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mb-3">
            <Layers className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Assessments</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {assessmentGroups.length}
          </p>
        </div>
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center mb-3">
            <ClipboardList className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-500 font-medium">Selected</p>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono mt-1">
            {selected.size}
          </p>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-3 lg:items-end">
        <div className="flex-1">
          <ListFilterBar
            fields={filterFields}
            q={filters.q}
            onSearchChange={filters.setQ}
            values={filters.values}
            onValueChange={filters.setValue}
            onClear={filters.clear}
            searchPlaceholder="Search student, assessment, class, teacher…"
            shownCount={filtered.length}
          />
        </div>
        <button
          type="button"
          onClick={selectAllVisible}
          className="px-4 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 shrink-0"
        >
          {filtered.length && filtered.every((g) => selected.has(g.id))
            ? "Clear"
            : "Select all"}
        </button>
      </div>

      <ReviewFilters
        groups={assessmentGroups}
        periods={periods}
        assessmentTotals={assessmentTotals}
        term={term}
        assessment={assessment}
        onTermChange={setTerm}
        onAssessmentChange={setAssessment}
      />

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 p-4 bg-indigo-50 border border-indigo-100 rounded-2xl">
          <p className="text-sm font-bold text-indigo-900">
            <span className="font-mono">{selected.size}</span> selected
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                approveIds([...selected], `${selected.size} selected marks`)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white font-bold text-sm rounded-xl hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              Approve selected
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setRejectModal({
                  ids: [...selected],
                  feedback: "",
                  label: `${selected.size} selected marks`,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 text-white font-bold text-sm rounded-xl hover:bg-rose-700 disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              Return selected
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <GradeReviewLoading variant="queue" />
      ) : visibleGroups.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-[32px] border border-dashed border-slate-200">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4 ${
              bundles.length === 0 ? "bg-emerald-50 text-emerald-500" : "bg-slate-100 text-slate-400"
            }`}
          >
            {bundles.length === 0 ? (
              <CheckCircle2 className="w-7 h-7" />
            ) : (
              <Inbox className="w-7 h-7" />
            )}
          </div>
          <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
            {bundles.length === 0 ? "Queue is clear" : "Nothing in this view"}
          </h3>
          <p className="text-slate-500 max-w-sm mx-auto mt-2 text-sm">
            {filters.hasActiveFilters || reviewFilterActive
              ? "No submissions match your filters."
              : "No teacher submissions waiting for review."}
          </p>
          {filters.hasActiveFilters || reviewFilterActive ? (
            <button
              type="button"
              onClick={() => {
                filters.clear();
                setTerm("ALL");
                setAssessment("ALL");
              }}
              className="mt-4 px-4 py-2 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-8">
          {visibleGroups.map((group) => {
            const groupIds = group.grades.map((g) => g.id);
            const groupAllSelected =
              groupIds.length > 0 && groupIds.every((id) => selected.has(id));
            const groupAvg = avgOf(group.grades);
            const groupSubmissionTotal =
              assessmentTotals[group.key] ?? group.bundles.length;
            return (
              <section key={group.key} className="space-y-3">
                <div className="flex flex-col gap-3 rounded-[24px] border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] sm:p-6 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-indigo-600">
                      <ClipboardList className="h-3.5 w-3.5" />
                      Assessment
                    </div>
                    <h2 className="mt-1 truncate text-lg font-extrabold tracking-tight text-slate-900">
                      {group.title}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-slate-500">
                      {group.subjectName ? <span>{group.subjectName}</span> : null}
                      <span>{uniqueStudentCount(group.grades)} students</span>
                      <span>{uniqueSubjectCount(group.grades)} subjects</span>
                      <span>
                        {groupSubmissionTotal} submission
                        {groupSubmissionTotal === 1 ? "" : "s"}
                      </span>
                      {groupAvg != null ? (
                        <span style={{ color: failColor(groupAvg) }}>
                          avg {groupAvg.toFixed(0)}%
                        </span>
                      ) : null}
                      {group.teacherNames.length ? (
                        <span>Teachers: {group.teacherNames.join(", ")}</span>
                      ) : null}
                      {group.classroomNames.length ? (
                        <span>
                          {group.classroomNames.slice(0, 2).join(", ")}
                          {group.classroomNames.length > 2
                            ? ` +${group.classroomNames.length - 2}`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleSelect(groupIds, !groupAllSelected)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50"
                    >
                      <CheckCheck className="h-4 w-4" />
                      {groupAllSelected ? "Clear assessment" : "Select assessment"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => approveIds(groupIds, group.title)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approve assessment
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setRejectModal({ ids: groupIds, feedback: "", label: group.title })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      Return assessment
                    </button>
                  </div>
                </div>
                <div className="space-y-4">
          {group.bundles.map((bundle, index) => {
            const open = expanded.has(bundle.key);
            const ids = bundle.grades.map((g) => g.id);
            const allSelected = ids.every((id) => selected.has(id));
            const avg = avgScore(bundle);
            const view = bundleViews.get(bundle.key);
            const tabs = view?.tabs || [];
            const activeTab = streamTab[bundle.key] || "ALL";
            const matrix = view?.matrix || { columns: [], rows: [] };
            return (
              <motion.div
                key={bundle.key}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.15) }}
                className={`overflow-hidden rounded-[24px] border bg-white transition-shadow ${
                  open
                    ? "border-indigo-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.08)]"
                    : "border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04)]"
                }`}
              >
                <div className="p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => toggleSelect(ids)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      aria-label="Select submission"
                    />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleExpand(bundle.key)}
                        aria-expanded={open}
                        className="group flex max-w-full items-center gap-2 text-left"
                      >
                        <h3 className="truncate text-base font-extrabold tracking-tight text-slate-900 transition-colors group-hover:text-indigo-700 sm:text-lg">
                          {bundle.assessmentTitle}
                        </h3>
                        <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-700 ring-1 ring-amber-100">
                          Awaiting review
                        </span>
                        {open ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                      </button>
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
                        <BundleMeta
                          icon={BookOpen}
                          label="Subject"
                          value={bundle.subjectName || "Not specified"}
                        />
                        <BundleMeta icon={School} label="Class" value={bundle.classroomName} />
                        <BundleMeta icon={User} label="Teacher" value={bundle.teacherName} />
                        <BundleMeta
                          icon={Clock}
                          label="Updated"
                          value={format(new Date(bundle.updatedAt), "MMM d, h:mm a")}
                          muted
                        />
                      </div>
                    </div>
                    <div className="hidden shrink-0 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-right sm:block">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        Students
                      </p>
                      <p className="font-mono text-xl font-extrabold leading-tight text-slate-900">
                        {uniqueStudentCount(bundle.grades)}
                      </p>
                      <p className="text-[11px] font-bold text-slate-500">
                        {uniqueColumnCount(bundle.grades)} columns
                        {avg != null ? (
                          <>
                            {" · "}
                            <span style={{ color: failColor(avg) }}>
                              avg {avg.toFixed(0)}%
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50 hover:text-indigo-700"
                    >
                      {open ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                      {open ? "Hide grades" : "Review grades"}
                    </button>
                    <Link
                      to={gradebookHref(slug, bundle)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-600 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      Open gradebook
                    </Link>
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          approveIds(
                            ids,
                            `${bundle.assessmentTitle} · ${bundle.classroomName}`
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Approve all
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setRejectModal({
                            ids,
                            feedback: "",
                            label: `${bundle.assessmentTitle} · ${bundle.classroomName}`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" />
                        Return all
                      </button>
                    </div>
                  </div>
                </div>

                <AnimatePresence>
                  {open && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="border-t border-slate-50 overflow-hidden"
                    >
                      <div>
                        {tabs.length > 1 && (
                          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
                            <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                              Stream
                            </span>
                            {tabs.map((tab) => (
                              <button
                                key={tab.key}
                                type="button"
                                aria-pressed={activeTab === tab.key}
                                onClick={() =>
                                  setStreamTab((prev) => ({
                                    ...prev,
                                    [bundle.key]: tab.key,
                                  }))
                                }
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                                  activeTab === tab.key
                                    ? "border-indigo-600 bg-indigo-600 text-white"
                                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                                }`}
                              >
                                {tab.label}
                                <span
                                  className={`font-mono ${
                                    activeTab === tab.key
                                      ? "text-white/80"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {tab.count}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                        {matrix.rows.length === 0 ? (
                          <div className="px-5 py-10 text-center">
                            <Inbox className="mx-auto h-6 w-6 text-slate-300" />
                            <p className="mt-2 text-sm font-bold text-slate-600">
                              No marks in this stream
                            </p>
                            <p className="text-xs text-slate-400">
                              Pick another stream tab to see its marks.
                            </p>
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[640px] text-left text-sm">
                              <thead>
                                <tr className="border-y border-slate-100 bg-slate-50/80 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                                  <th className="sticky left-0 z-20 min-w-[15rem] bg-slate-50/95 px-4 py-3 font-extrabold">
                                    Student
                                  </th>
                                  {view?.streamScoped ? (
                                    <th className="px-3 py-3 font-extrabold">Stream</th>
                                  ) : null}
                                  {matrix.columns.map((column) => (
                                    <th
                                      key={column.key}
                                      className="min-w-[7rem] px-3 py-3 text-center font-extrabold"
                                    >
                                      <span className="block text-slate-700" title={column.columnId}>
                                        {column.column?.shortCode ||
                                          column.column?.label ||
                                          "Legacy"}
                                      </span>
                                      {column.column?.label ? (
                                        <span className="mx-auto block max-w-[8rem] truncate text-[10px] font-semibold normal-case tracking-normal text-slate-400">
                                          {column.column.label}
                                        </span>
                                      ) : null}
                                      {column.column ? (
                                        <span className="block font-mono text-[10px] font-bold normal-case tracking-normal text-slate-400">
                                          /{column.column.maxScore} · {column.column.weightPct}%
                                        </span>
                                      ) : null}
                                    </th>
                                  ))}
                                  <th className="min-w-[6rem] px-3 py-3 text-center font-extrabold">
                                    Total
                                  </th>
                                  <th className="px-4 py-3 text-right font-extrabold">
                                    Decision
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-50">
                                {matrix.rows.map((row) => {
                                  const name = row.student?.name || "Student";
                                  const rowGrades = Object.values(row.cells);
                                  const totalFailColor = failColor(row.total.weighted);
                                  return (
                                    <tr
                                      key={row.studentId}
                                      className="group transition-colors hover:bg-slate-50/80"
                                    >
                                      <td className="sticky left-0 z-10 bg-white px-4 py-3 group-hover:bg-slate-50">
                                        <div className="flex min-w-0 items-center gap-2.5">
                                          <input
                                            type="checkbox"
                                            checked={rowGrades.every((g) => selected.has(g.id))}
                                            onChange={() =>
                                              toggleSelect(rowGrades.map((g) => g.id))
                                            }
                                            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                            aria-label={`Select ${name}`}
                                          />
                                          <UserAvatar
                                            name={name}
                                            userId={row.student?.id}
                                            size="sm"
                                          />
                                          <div className="min-w-0">
                                            <p className="truncate text-sm font-extrabold tracking-tight text-slate-900">
                                              {name}
                                            </p>
                                            <p className="truncate text-xs font-medium text-slate-500">
                                              {row.student?.email || "—"}
                                            </p>
                                          </div>
                                        </div>
                                      </td>
                                      {view?.streamScoped ? (
                                        <td className="px-3 py-3">
                                          <StudentStreamBadge stream={row.stream} />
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
                                        const gradeFailColor = failColor(markPercent(grade));
                                        return (
                                          <td
                                            key={column.key}
                                            className="px-3 py-3 text-center"
                                          >
                                            <span
                                              className="rounded-lg bg-indigo-50 px-2 py-0.5 font-mono text-xs font-extrabold text-indigo-700"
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
                                      <td className="px-3 py-3 text-center">
                                        <p
                                          className="font-mono text-sm font-extrabold text-slate-900"
                                          style={totalFailColor ? { color: totalFailColor } : undefined}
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
                                      <td className="px-4 py-3">
                                        <div className="flex items-center justify-end gap-1.5">
                                          <button
                                            type="button"
                                            disabled={busy}
                                            title="Approve this student's marks"
                                            aria-label="Approve this student's marks"
                                            onClick={() =>
                                              approveIds(
                                                rowGrades.map((g) => g.id),
                                                name
                                              )
                                            }
                                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1.5 text-[11px] font-bold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                                          >
                                            <CheckCircle2 className="h-3.5 w-3.5" />
                                            Approve
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busy}
                                            title="Return this student's marks"
                                            aria-label="Return this student's marks"
                                            onClick={() =>
                                              setRejectModal({
                                                ids: rowGrades.map((g) => g.id),
                                                feedback: "",
                                                label: `${name} (${rowGrades.length} marks)`,
                                              })
                                            }
                                            className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1.5 text-[11px] font-bold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                                          >
                                            <XCircle className="h-3.5 w-3.5" />
                                            Return
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {rejectModal && (
        <FeatureModalShell
          eyebrow="Grade review"
          title="Return to teacher"
          subtitle={`${rejectModal.label} — share clear feedback so they can correct and resubmit.`}
          onClose={() => setRejectModal(null)}
          footer={
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="flex-1 px-5 py-3 border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !rejectModal.feedback.trim()}
                onClick={() =>
                  runReview(
                    rejectModal.ids,
                    "REJECTED",
                    rejectModal.feedback.trim()
                  )
                }
                className="flex-1 px-5 py-3 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-sm disabled:opacity-50"
              >
                {busy ? "Returning…" : "Return with feedback"}
              </button>
            </div>
          }
        >
          <div className="p-6 sm:p-8 space-y-2">
            <label className={fieldLabel}>Feedback for teacher</label>
            <div className="flex flex-wrap gap-1.5 pb-1">
              {[
                "Score does not match the rubric",
                "Wrong column or assessment",
                "Missing marks",
                "Recheck the calculation",
              ].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() =>
                    setRejectModal({
                      ...rejectModal,
                      feedback: rejectModal.feedback
                        ? `${rejectModal.feedback}\n${reason}`
                        : reason,
                    })
                  }
                  className="rounded-lg border border-rose-100 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
                >
                  {reason}
                </button>
              ))}
            </div>
            <textarea
              value={rejectModal.feedback}
              onChange={(e) =>
                setRejectModal({ ...rejectModal, feedback: e.target.value })
              }
              rows={5}
              maxLength={2000}
              autoFocus
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-rose-500 resize-none"
              placeholder="e.g. Recheck Question 4 scoring against the rubric…"
            />
            <p className="text-right text-[11px] font-medium text-slate-400">
              {rejectModal.feedback.length}/2000
            </p>
          </div>
        </FeatureModalShell>
      )}
    </div>
  );
}
