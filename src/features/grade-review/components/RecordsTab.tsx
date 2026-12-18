import React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  School,
  Search,
  User,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../../store/authStore";
import { hasCapabilityOrRole } from "../../../lib/capabilities";
import { STALE_TIME } from "../../../lib/queryClient";
import { formatDate } from "../../../i18n/format";
import { gradeReviewApi, type RecordsQuery } from "../api";
import type {
  GradebookCard,
  GradeRecord,
  RecordsResponse,
  ReturnTarget,
  StructureColumnInfo,
} from "../types";
import { buildReviewMatrix, displayScore } from "../types";
import { RecordDrawer, StatusPill } from "./RecordDrawer";
import { GradeReviewLoading } from "./GradeReviewLoading";
import { MarkScore } from "./MarkScore";
import { gradebookApi } from "../../gradebook/api";
import { defaultMaxScoreForColumn } from "../../../lib/assessmentStructure";
import { UserAvatar } from "../../../components/UserAvatar";
import { StudentStreamBadge } from "../../../components/StudentStreamBadge";
import {
  EditScoreModal,
  RejectGradesModal,
  ReturnRecordsModal,
} from "./RecordActionModals";

const PAGE_SIZE = 25;
const GRADEBOOK_PAGE_SIZE = 12;
const RETURN_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];

type Props = {
  schoolId: string;
  requireSecondGradeConfirm: boolean;
  showToast: (message: string, type?: "success" | "error") => void;
  onOpenApprovals: (requestId?: string) => void;
};

const STATUS_CHIPS = [
  { key: "", label: "All" },
  { key: "SUBMITTED", label: "Submitted" },
  { key: "ACCEPTED", label: "Approved" },
  { key: "REJECTED", label: "Rejected" },
] as const;

export function RecordsTab({
  schoolId,
  requireSecondGradeConfirm,
  showToast,
  onOpenApprovals,
}: Props) {
  const { t } = useTranslation("pages");
  const { user, capabilities } = useAuthStore();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { slug = "" } = useParams<{ slug: string }>();

  const param = (key: string) => searchParams.get(key) || "";
  const status = param("status");
  const released = param("released") === "1";
  const teacherId = param("teacherId");
  const subjectId = param("subjectId");
  const classId = param("classId");
  const periodId = param("periodId");
  const examComponentId = param("examComponentId");
  const examId = param("examId");
  const schoolYearId = param("schoolYearId");
  const q = param("q");
  const page = Math.max(1, Number(param("page")) || 1);
  const groupBy = param("groupBy") === "record" ? "record" : "batch";
  const pageSizeForMode = groupBy === "batch" ? GRADEBOOK_PAGE_SIZE : PAGE_SIZE;

  const canRequest = hasCapabilityOrRole(
    capabilities,
    "action.grade_change.request",
    RETURN_ROLES,
    user?.role
  );
  const canEdit = hasCapabilityOrRole(
    capabilities,
    "action.grade_records.edit",
    RETURN_ROLES,
    user?.role
  );
  const canReview = hasCapabilityOrRole(
    capabilities,
    "action.grade_review.decide",
    RETURN_ROLES,
    user?.role
  );

  const [qInput, setQInput] = React.useState(q);
  React.useEffect(() => setQInput(q), [q]);
  React.useEffect(() => {
    if (qInput === q) return;
    const timer = setTimeout(() => patch({ q: qInput.trim() || null }), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const patch = (next: Record<string, string | null>) => {
    // Functional update: the debounced search must not write stale params.
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        for (const [key, value] of Object.entries(next)) {
          if (value == null || value === "") params.delete(key);
          else params.set(key, value);
        }
        if (!("page" in next)) params.delete("page");
        return params;
      },
      { replace: true }
    );
  };

  const filter: RecordsQuery = {
    status,
    released: released ? "1" : null,
    teacherId,
    subjectId,
    classId,
    periodId,
    examComponentId,
    examId,
    schoolYearId,
    q,
    groupBy,
  };

  const queryKey = [
    "grade-records",
    schoolId,
    status,
    released ? "1" : "0",
    teacherId,
    subjectId,
    classId,
    periodId,
    examComponentId,
    examId,
    schoolYearId,
    q,
    groupBy,
    page,
  ] as const;

  const recordsQuery = useQuery({
    queryKey,
    queryFn: () =>
      gradeReviewApi.fetchRecords(schoolId, {
        ...filter,
        page,
        limit: pageSizeForMode,
      }) as Promise<RecordsResponse>,
    placeholderData: keepPreviousData,
    staleTime: STALE_TIME.reviewQueue,
  });

  const data = recordsQuery.data;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const facets = data?.facets;

  const yearLabel = React.useCallback(
    (id?: string | null) => {
      if (!id) return "";
      const year = facets?.schoolYears.find((item) => item.id === id);
      return year?.label || year?.yearKey || "";
    },
    [facets?.schoolYears]
  );

  /* ----------------------------- selection ----------------------------- */
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectAllMatching, setSelectAllMatching] = React.useState(false);
  // Page changes clear the explicit selection too: selected ids from another
  // page would make the bulk bar count rows it cannot act on.
  const filterSignature = queryKey.slice(2).join("|");
  const previousSignature = React.useRef(filterSignature);
  React.useEffect(() => {
    if (previousSignature.current === filterSignature) return;
    previousSignature.current = filterSignature;
    setSelected(new Set());
    setSelectAllMatching(false);
  }, [filterSignature]);

  const selectedRows = rows.filter((row) => selected.has(row.id));
  const returnableRows = selectedRows.filter(
    (row) => String(row.status).toUpperCase() === "ACCEPTED"
  );
  // In "all matching" mode the server resolves to approved rows; a Submitted
  // or Rejected filter can never produce any, so the action is hidden.
  const filterReturnable = selectAllMatching && (!status || status === "ACCEPTED");
  const canReturnSelection = canRequest && (filterReturnable || returnableRows.length > 0);
  const allOnPage = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const isRowSelected = (id: string) => selectAllMatching || selected.has(id);

  const toggleRow = (id: string) => {
    if (selectAllMatching) {
      // Leaving "all matching" starts an explicit selection from this page.
      setSelectAllMatching(false);
      setSelected(new Set(rows.filter((row) => row.id !== id).map((row) => row.id)));
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const togglePage = () => {
    setSelectAllMatching(false);
    setSelected(allOnPage ? new Set() : new Set(rows.map((row) => row.id)));
  };

  /* ------------------------------ modals ------------------------------- */
  const [returnTarget, setReturnTarget] = React.useState<ReturnTarget | null>(null);
  const [returnAction, setReturnAction] = React.useState<"RETURN" | "REJECT_APPROVED">("RETURN");
  const [editTarget, setEditTarget] = React.useState<GradeRecord | null>(null);
  const [rejectIds, setRejectIds] = React.useState<string[] | null>(null);
  const [drawer, setDrawer] = React.useState<GradeRecord | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["grade-records"] });
    void queryClient.invalidateQueries({ queryKey: ["grade-change-requests"] });
    void queryClient.invalidateQueries({ queryKey: ["grade-review"] });
  };

  const openReturn = (action: "RETURN" | "REJECT_APPROVED" = "RETURN") => {
    const compactFilter = Object.fromEntries(
      Object.entries(filter).filter(([, value]) => value != null && value !== "")
    );
    setReturnAction(action);
    if (selectAllMatching) {
      setReturnTarget({
        mode: "filter",
        filter: compactFilter,
        // The server resolves the selection to approved rows only; the chip
        // counts are per status, so use the approved count when unfiltered.
        count:
          status === "ACCEPTED" ? total : facets?.summary.approved ?? total,
      });
    } else if (returnableRows.length) {
      setReturnTarget({ mode: "ids", records: returnableRows });
    }
  };

  const submitReturn = async (reason: string) => {
    if (!returnTarget) return;
    setSubmitting(true);
    try {
      const groupKey =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : String(Date.now());
      const result: any = await gradeReviewApi.createChangeRequest(schoolId, {
        action: returnAction,
        reason,
        ...(returnTarget.mode === "ids"
          ? { items: returnTarget.records.map((record) => ({ gradeEntryId: record.id })) }
          : returnTarget.mode === "filter"
            ? { filter: returnTarget.filter }
            : { submissionBatchIds: returnTarget.batches.map((batch) => batch.id) }),
        groupKey,
      });
      setReturnTarget(null);
      setSelected(new Set());
      setSelectAllMatching(false);
      refresh();
      if (result?.applied) {
        showToast(
          t("gradeReview.records.returnedNow", {
            defaultValue: "Grades returned to the teacher.",
          }),
          "success"
        );
      } else {
        showToast(
          t("gradeReview.records.requestSent", {
            defaultValue: "Return request sent - a second staff member must confirm it.",
          }),
          "success"
        );
        onOpenApprovals(result?.request?.id);
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to return the grades", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const submitEdit = async (score: number, reason: string) => {
    if (!editTarget) return;
    setSubmitting(true);
    try {
      const previous = editTarget.score;
      await gradeReviewApi.overrideScore(editTarget.id, { score, reason });
      showToast(
        t("gradeReview.records.edited", {
          defaultValue: "Score updated: {{from}} → {{to}}",
          from: previous ?? "—",
          to: score,
        }),
        "success"
      );
      setEditTarget(null);
      refresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to update the score", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const submitReview = async (ids: string[], decision: "ACCEPTED" | "REJECTED", feedback?: string) => {
    if (!ids.length) return;
    setSubmitting(true);
    try {
      const result: any = await gradeReviewApi.reviewBatch(schoolId, {
        ids,
        status: decision,
        ...(feedback ? { feedback } : {}),
      });
      const failed = Number(result?.failed?.length) || 0;
      showToast(
        failed
          ? t("gradeReview.records.reviewPartial", {
              defaultValue: "{{ok}} reviewed, {{failed}} failed",
              ok: result?.reviewed ?? 0,
              failed,
            })
          : t("gradeReview.records.reviewed", {
              defaultValue: "{{count}} grade(s) {{decision}}",
              count: ids.length,
              decision: decision === "ACCEPTED" ? "approved" : "rejected",
            }),
        failed ? "error" : "success"
      );
      setRejectIds(null);
      setSelected(new Set());
      refresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to review the grades", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedSubmitted = selectedRows.filter(
    (row) => String(row.status).toUpperCase() === "SUBMITTED"
  );

  // Shared by the drawer and the row menu.
  const startReturn = (
    recordsToReturn: GradeRecord[],
    action: "RETURN" | "REJECT_APPROVED" = "RETURN"
  ) => {
    const eligible = recordsToReturn.filter(
      (record) => String(record.status).toUpperCase() === "ACCEPTED"
    );
    if (!eligible.length) return;
    setReturnAction(action);
    setReturnTarget({ mode: "ids", records: eligible });
  };

  /** Whole-gradebook actions from a gradebook card. */
  const openGradebookAction = (
    card: GradebookCard,
    action: "RETURN" | "REJECT_APPROVED"
  ) => {
    setReturnAction(action);
    const label = `${card.subject.name} · ${card.assessmentTitle}`;
    if (card.batchId) {
      setReturnTarget({
        mode: "batches",
        batches: [{ id: card.batchId, label, count: card.approvedCount }],
      });
    } else if (card.selection.filter) {
      setReturnTarget({
        mode: "filter",
        filter: card.selection.filter,
        count: card.approvedCount,
        label,
      });
    }
  };

  /** Open the flat list pre-filtered to one gradebook. */
  const viewGradebookRecords = (card: GradebookCard) => {
    patch({
      groupBy: "record",
      status: null,
      examId: card.filters.examId,
      examComponentId: card.filters.examComponentId,
      classId: card.filters.classId,
      subjectId: card.filters.subjectId,
      teacherId: card.filters.teacherId,
    });
  };
  const startApprove = (targets: GradeRecord[]) =>
    void submitReview(
      targets.map((row) => row.id),
      "ACCEPTED"
    );
  const startReject = (targets: GradeRecord[]) => setRejectIds(targets.map((row) => row.id));

  const activeFilterCount = [
    status,
    released ? "1" : "",
    teacherId,
    subjectId,
    classId,
    periodId,
    examComponentId,
    examId,
    schoolYearId,
    q,
  ].filter(Boolean).length;

  /* ------------------------------- render ------------------------------ */
  return (
    <div className="space-y-4">
      {/* Sticky filter bar */}
      <div className="sticky top-0 z-10 space-y-3 rounded-2xl border border-slate-200 bg-white/95 p-4 backdrop-blur">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex w-fit items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => patch({ groupBy: "record" })}
              className={`rounded-lg px-3 py-1.5 ${
                groupBy === "record"
                  ? "bg-white text-indigo-700"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {t("gradeReview.records.viewRecords", { defaultValue: "Records" })}
            </button>
            <button
              type="button"
              onClick={() => patch({ groupBy: "batch" })}
              className={`rounded-lg px-3 py-1.5 ${
                groupBy === "batch"
                  ? "bg-white text-indigo-700"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {t("gradeReview.records.viewGradebooks", { defaultValue: "Gradebooks" })}
            </button>
          </div>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder={t("gradeReview.records.searchPlaceholder", {
                defaultValue: "Search student or assessment…",
              })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-9 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
            />
            {qInput ? (
              <button
                type="button"
                onClick={() => setQInput("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {groupBy === "record"
              ? STATUS_CHIPS.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => patch({ status: chip.key || null })}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                      status === chip.key
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                    }`}
                  >
                    {chip.key === ""
                      ? t("gradeReview.records.all", { defaultValue: "All" })
                      : chip.key === "ACCEPTED"
                        ? t("gradeReview.records.approved", { defaultValue: "Approved" })
                        : chip.key === "SUBMITTED"
                          ? t("gradeReview.records.submitted", { defaultValue: "Submitted" })
                          : t("gradeReview.records.rejected", { defaultValue: "Rejected" })}
                  </button>
                ))
              : null}
            <button
              type="button"
              onClick={() => patch({ released: released ? null : "1" })}
              className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
                released
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-indigo-300"
              }`}
              aria-pressed={released}
            >
              {t("gradeReview.records.releasedOnly", { defaultValue: "Released" })}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Filter className="h-4 w-4 text-slate-400" />
          <Select
            aria-label={t("gradeReview.records.teacher", { defaultValue: "Teacher" })}
            value={teacherId}
            onChange={(value) => patch({ teacherId: value })}
            options={(facets?.teachers || []).map((option) => ({
              value: option.id,
              label: `${option.name} (${option.count})`,
            }))}
            placeholder={t("gradeReview.records.teacher", { defaultValue: "Teacher" })}
          />
          <Select
            aria-label={t("gradeReview.records.subject", { defaultValue: "Subject" })}
            value={subjectId}
            onChange={(value) => patch({ subjectId: value })}
            options={(facets?.subjects || []).map((option) => ({
              value: option.id,
              label: `${option.name} (${option.count})`,
            }))}
            placeholder={t("gradeReview.records.subject", { defaultValue: "Subject" })}
          />
          <Select
            aria-label={t("gradeReview.records.class", { defaultValue: "Class" })}
            value={classId}
            onChange={(value) => patch({ classId: value })}
            options={(facets?.classrooms || []).map((option) => ({
              value: option.id,
              label: `${option.name} (${option.count})`,
            }))}
            placeholder={t("gradeReview.records.class", { defaultValue: "Class" })}
          />
          <Select
            aria-label={t("gradeReview.records.term", { defaultValue: "Term" })}
            value={periodId}
            onChange={(value) => patch({ periodId: value })}
            options={(facets?.periods || []).map((option) => ({
              value: option.id,
              label: `${option.name} (${option.count})`,
            }))}
            placeholder={t("gradeReview.records.term", { defaultValue: "Term" })}
          />
          <Select
            aria-label={t("gradeReview.records.assessment", { defaultValue: "Assessment" })}
            value={
              examComponentId
                ? `component:${examComponentId}`
                : examId
                  ? `exam:${examId}`
                  : ""
            }
            onChange={(value) =>
              patch({
                examComponentId: value.startsWith("component:") ? value.slice(10) : null,
                examId: value.startsWith("exam:") ? value.slice(5) : null,
              })
            }
            options={(facets?.assessments || []).map((option) => ({
              value: option.componentId
                ? `component:${option.componentId}`
                : `exam:${option.examId}`,
              label: `${option.label} (${option.count})`,
            }))}
            placeholder={t("gradeReview.records.assessment", { defaultValue: "Assessment" })}
          />
          <Select
            aria-label={t("gradeReview.records.schoolYear", { defaultValue: "School year" })}
            value={
              schoolYearId ||
              facets?.schoolYears.find((year) => year.status === "ACTIVE")?.id ||
              ""
            }
            onChange={(value) =>
              // Periods belong to a year: a stale term would filter to nothing.
              patch({ schoolYearId: value, periodId: null })
            }
            options={[
              { value: "ALL", label: t("gradeReview.records.allYears", { defaultValue: "All years" }) },
              ...(facets?.schoolYears || []).map((year) => ({
                value: year.id,
                label: year.label || year.yearKey,
              })),
            ]}
            placeholder={t("gradeReview.records.schoolYear", { defaultValue: "School year" })}
          />
          {activeFilterCount ? (
            <button
              type="button"
              onClick={() => {
                // Clear the records filters only - keep the tab and anything
                // the reviewer queue owns in the same URL.
                const params = new URLSearchParams(searchParams);
                for (const key of [
                  "status",
                  "released",
                  "teacherId",
                  "subjectId",
                  "classId",
                  "periodId",
                  "examComponentId",
                  "examId",
                  "schoolYearId",
                  "q",
                  "page",
                ]) {
                  params.delete(key);
                }
                setSearchParams(params, { replace: true });
              }}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
              {t("gradeReview.records.clear", { defaultValue: "Clear" })}
            </button>
          ) : null}
        </div>
      </div>

      {/* Summary chips */}
      <div className="flex flex-wrap items-center gap-2 px-1" aria-live="polite">
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
          {t("gradeReview.records.approved", { defaultValue: "Approved" })}{" "}
          {facets?.summary.approved ?? 0}
        </span>
        <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700">
          {t("gradeReview.records.rejected", { defaultValue: "Rejected" })}{" "}
          {facets?.summary.rejected ?? 0}
        </span>
        <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">
          {t("gradeReview.records.submitted", { defaultValue: "Submitted" })}{" "}
          {facets?.summary.submitted ?? 0}
        </span>
        <span className="ml-auto text-xs font-semibold text-slate-400">
          {t("gradeReview.records.total", { defaultValue: "{{count}} records", count: total })}
        </span>
      </div>

      {data?.queryTruncated ? (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {t("gradeReview.records.searchTruncated", {
            defaultValue: "Search truncated to the first 200 students - refine it.",
          })}
        </p>
      ) : null}

      {/* Bulk bar */}
      {selected.size || selectAllMatching ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-3 py-2">
          <span className="mr-1 text-xs font-bold text-indigo-700">
            {selectAllMatching
              ? t("gradeReview.records.selectedAll", {
                  defaultValue: "All {{count}} matching records",
                  count: total,
                })
              : t("gradeReview.records.selected", {
                  defaultValue: "{{count}} selected",
                  count: selected.size,
                })}
          </span>
          {canReturnSelection ? (
            <button
              type="button"
              onClick={() => openReturn("RETURN")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("gradeReview.records.returnToTeacher", { defaultValue: "Return to teacher" })}
            </button>
          ) : null}
          {canReturnSelection ? (
            <button
              type="button"
              onClick={() => openReturn("REJECT_APPROVED")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
            >
              <X className="h-3.5 w-3.5" />
              {t("gradeReview.records.unapprove", { defaultValue: "Un-approve" })}
            </button>
          ) : null}
          {canEdit && selectedRows.length === 1 && selectedRows[0].canEdit ? (
            <button
              type="button"
              onClick={() => setEditTarget(selectedRows[0])}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-3.5 w-3.5" />
              {t("gradeReview.records.editScore", { defaultValue: "Edit score" })}
            </button>
          ) : null}
          {canReview && selectedSubmitted.length ? (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitReview(selectedSubmitted.map((row) => row.id), "ACCEPTED")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {t("gradeReview.records.approve", { defaultValue: "Approve" })}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setRejectIds(selectedSubmitted.map((row) => row.id))}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                {t("gradeReview.records.reject", { defaultValue: "Reject" })}
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setSelected(new Set());
              setSelectAllMatching(false);
            }}
            className="ml-auto text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            {t("gradeReview.records.clearSelection", { defaultValue: "Clear selection" })}
          </button>
        </div>
      ) : null}

      {/* Select all matching banner */}
      {allOnPage && total > rows.length && !selectAllMatching ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
          {t("gradeReview.records.pageSelected", {
            defaultValue: "All {{count}} records on this page are selected.",
            count: rows.length,
          })}
          {total > 500 ? (
            <span className="font-semibold text-amber-600">
              {t("gradeReview.records.tooMany", {
                defaultValue:
                  "{{count}} match - narrow the filters or split the return (max 500).",
                count: total,
              })}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setSelectAllMatching(true)}
              className="font-bold text-indigo-600 hover:text-indigo-800"
            >
              {t("gradeReview.records.selectAllMatching", {
                defaultValue: "Select all {{count}} matching records",
                count: total,
              })}
            </button>
          )}
        </div>
      ) : null}

      {/* Table / cards */}
      {recordsQuery.isError ? (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <AlertCircle className="h-8 w-8 text-rose-500" />
            <p className="text-sm font-semibold text-slate-600">
              {(recordsQuery.error as Error)?.message || "Failed to load grade records"}
            </p>
            <button
              type="button"
              onClick={() => recordsQuery.refetch()}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700"
            >
              {t("gradeReview.records.retry", { defaultValue: "Retry" })}
            </button>
          </div>
        </div>
      ) : recordsQuery.isLoading ? (
        <GradeReviewLoading
          variant={groupBy === "batch" ? "gradebooks" : "records"}
          cards={3}
        />
      ) : groupBy === "batch" ? (
        <div className="space-y-3">
          {(data?.gradebooks ?? []).length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
              <p className="text-sm font-semibold text-slate-500">
                {t("gradeReview.records.emptyGradebooks", {
                  defaultValue: "No approved gradebooks match these filters yet.",
                })}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {t("gradeReview.records.emptyGradebooksHint", {
                  defaultValue:
                    "Approved grades from another school year are hidden by default - pick \"All years\" above. Rejected grades are already back with the teacher and are listed in the Records view.",
                })}
              </p>
            </div>
          ) : (
            (data?.gradebooks ?? []).map((card) => (
              <GradebookCardView
                key={card.key}
                schoolId={schoolId}
                card={card}
                onViewRecords={() => viewGradebookRecords(card)}
                onReturn={() => openGradebookAction(card, "RETURN")}
                onUnapprove={() => openGradebookAction(card, "REJECT_APPROVED")}
              />
            ))
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {rows.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm font-semibold text-slate-500">
                {status
                  ? t("gradeReview.records.emptyStatus", {
                      defaultValue: "No {{status}} records match these filters.",
                      status,
                    })
                  : t("gradeReview.records.empty", {
                      defaultValue: "No grade records match these filters yet.",
                    })}
              </p>
            </div>
          ) : (
            <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        checked={allOnPage || selectAllMatching}
                        onChange={togglePage}
                        aria-label={t("gradeReview.records.selectPage", {
                          defaultValue: "Select page",
                        })}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                    </th>
                    {[
                      ["student", "Student"],
                      ["class", "Class"],
                      ["subject", "Subject"],
                      ["assessment", "Assessment"],
                      ["column", "Column"],
                      ["score", "Score"],
                      ["status", "Status"],
                      ["reviewedBy", "Reviewed by"],
                      ["updated", "Updated"],
                      ["actions", ""],
                    ].map(([key, label]) => (
                      <th key={key} className="whitespace-nowrap px-3 py-3">
                        {label
                          ? t(`gradeReview.records.${key}`, { defaultValue: label })
                          : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className="cursor-pointer hover:bg-indigo-50/40"
                      onClick={() => setDrawer(row)}
                    >
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isRowSelected(row.id)}
                          onChange={() => toggleRow(row.id)}
                          aria-label={`${t("gradeReview.records.select", {
                            defaultValue: "Select",
                          })} ${row.student?.name || "record"}`}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 font-semibold text-slate-800">
                        {row.student?.name || "Student"}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-3 text-slate-600">
                        {row.classroom?.name || "Class"}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-3 text-slate-600">
                        {row.subject?.name || "Subject"}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 text-slate-600">
                        <span className="block truncate">{row.assessmentTitle || "Assessment"}</span>
                        {yearLabel(row.schoolYearId) ? (
                          <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-400">
                            {yearLabel(row.schoolYearId)}
                          </span>
                        ) : null}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-3 text-slate-500">
                        {row.structureColumn?.label || row.structureColumn?.shortCode || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">
                        <MarkScore mark={row}>
                          {row.score ?? "—"}
                          {row.structureColumn?.maxScore
                            ? ` / ${row.structureColumn.maxScore}`
                            : ""}
                        </MarkScore>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col gap-1">
                          <StatusPill status={row.status} />
                          {row.pendingRequest ? (
                            <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-500">
                              {t("gradeReview.records.awaiting", {
                                defaultValue: "Awaiting confirmation",
                              })}
                            </span>
                          ) : null}
                          {row.isReleased ? (
                            <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-400">
                              {t("gradeReview.records.released", { defaultValue: "Released" })}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-3 text-slate-500">
                        {row.reviewer?.name || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-400">
                        {row.updatedAt ? formatDate(row.updatedAt) : "—"}
                      </td>
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <RowMenu
                          record={row}
                          onOpen={() => setDrawer(row)}
                          onReturn={() => startReturn([row], "RETURN")}
                          onUnapprove={() => startReturn([row], "REJECT_APPROVED")}
                          onEdit={() => setEditTarget(row)}
                          onApprove={() => startApprove([row])}
                          onReject={() => startReject([row])}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {rows.map((row) => (
                <li key={row.id} className="px-4 py-3">
                  <div className="flex items-start gap-3">
                    <label className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center">
                      <input
                        type="checkbox"
                        checked={isRowSelected(row.id)}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`${t("gradeReview.records.select", {
                          defaultValue: "Select",
                        })} ${row.student?.name || "record"}`}
                        className="h-5 w-5 rounded border-slate-300 text-indigo-600"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setDrawer(row)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-bold text-slate-800">
                        {row.student?.name || "Student"}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {row.assessmentTitle || "Assessment"} · {row.subject?.name || "Subject"}
                        {yearLabel(row.schoolYearId) ? ` · ${yearLabel(row.schoolYearId)}` : ""}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <StatusPill status={row.status} />
                        <span className="font-mono text-xs text-slate-600">
                          <MarkScore mark={row}>
                            {row.score ?? "—"}
                            {row.structureColumn?.maxScore
                              ? ` / ${row.structureColumn.maxScore}`
                              : ""}
                          </MarkScore>
                        </span>
                        {row.pendingRequest ? (
                          <span className="text-[11px] font-bold uppercase text-indigo-500">
                            {t("gradeReview.records.awaiting", {
                              defaultValue: "Awaiting confirmation",
                            })}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
          )}
        </div>
      )}

      {/* Pagination */}
      {total > pageSizeForMode ? (
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-xs font-semibold text-slate-500">
            {t("gradeReview.records.pageOf", {
              defaultValue: "Page {{page}} of {{pages}}",
              page,
              pages: Math.max(1, Math.ceil(total / pageSizeForMode)),
            })}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => patch({ page: String(page - 1) })}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              {t("gradeReview.records.previous", { defaultValue: "Previous" })}
            </button>
            <button
              type="button"
              disabled={page * pageSizeForMode >= total}
              onClick={() => patch({ page: String(page + 1) })}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              {t("gradeReview.records.next", { defaultValue: "Next" })}
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {drawer ? (
        <RecordDrawer
          record={drawer}
          schoolYearLabel={yearLabel(drawer.schoolYearId)}
          slug={slug}
          onClose={() => setDrawer(null)}
          onReturn={() => {
            setDrawer(null);
            startReturn([drawer], "RETURN");
          }}
          onUnapprove={() => {
            setDrawer(null);
            startReturn([drawer], "REJECT_APPROVED");
          }}
          onEdit={() => {
            setDrawer(null);
            setEditTarget(drawer);
          }}
          onApprove={() => {
            setDrawer(null);
            startApprove([drawer]);
          }}
          onReject={() => {
            setDrawer(null);
            startReject([drawer]);
          }}
        />
      ) : null}

      {returnTarget ? (
        <ReturnRecordsModal
          target={returnTarget}
          action={returnAction}
          requireSecondGradeConfirm={requireSecondGradeConfirm}
          submitting={submitting}
          onConfirm={submitReturn}
          onClose={() => setReturnTarget(null)}
        />
      ) : null}

      {editTarget ? (
        <EditScoreModal
          record={editTarget}
          submitting={submitting}
          onSubmit={submitEdit}
          onClose={() => setEditTarget(null)}
        />
      ) : null}

      {rejectIds ? (
        <RejectGradesModal
          count={rejectIds.length}
          submitting={submitting}
          onSubmit={(feedback) => submitReview(rejectIds, "REJECTED", feedback)}
          onClose={() => setRejectIds(null)}
        />
      ) : null}
    </div>
  );
}

/** Icon + label + value meta row, same recipe as the review queue card. */
function CardMeta({
  icon: Icon,
  label,
  value,
  muted = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold ${
        muted ? "text-slate-400" : "text-slate-500"
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">
        <span className="font-bold text-slate-400">{label}:</span> {value}
      </span>
    </span>
  );
}

/** One approved gradebook card - same visual language as the review queue. */
function GradebookCardView({
  schoolId,
  card,
  onViewRecords,
  onReturn,
  onUnapprove,
}: {
  schoolId: string;
  card: GradebookCard;
  onViewRecords: () => void;
  onReturn: () => void;
  onUnapprove: () => void;
}) {
  const { t } = useTranslation("pages");
  const [open, setOpen] = React.useState(false);

  const canLoadStructure = Boolean(
    card.classroom.id && card.filters.examComponentId
  );
  // The records API returns raw entries without the gradebook column metadata.
  // Read the real structure from the same endpoint the Gradebook uses so the
  // card can print every header, including columns with no approved mark.
  const structureQuery = useQuery({
    queryKey: ["gradebook-structure", schoolId, card.key],
    enabled: open && canLoadStructure,
    staleTime: STALE_TIME.reference,
    queryFn: () =>
      gradebookApi.fetchAssessmentGrades(schoolId, {
        classId: card.classroom.id,
        examComponentId: card.filters.examComponentId as string,
        subjectId: card.filters.subjectId || undefined,
      }),
  });

  const entriesQuery = useQuery({
    queryKey: ["gradebook-entries", schoolId, card.key],
    enabled: open,
    staleTime: STALE_TIME.reviewQueue,
    queryFn: async (): Promise<{
      rows: GradeRecord[];
      total: number;
      truncated: boolean;
    }> => {
      const base: RecordsQuery = card.batchId
        ? { submissionBatchId: card.batchId }
        : card.selection.filter
          ? (card.selection.filter as RecordsQuery)
          : { ...card.filters };
      const rows: GradeRecord[] = [];
      let total = card.approvedCount;
      // The records endpoint caps a page at 100. Load every page (the card is
      // capped at 500 marks) so per-student totals are never computed from a
      // partial gradebook.
      for (let page = 1; page <= 5; page += 1) {
        const response = (await gradeReviewApi.fetchRecords(schoolId, {
          ...base,
          status: "ACCEPTED,RELEASED",
          page,
          limit: 100,
        })) as RecordsResponse;
        const pageRows = Array.isArray(response?.rows) ? response.rows : [];
        rows.push(...pageRows);
        total = Number(response?.total) || rows.length;
        if (!pageRows.length || rows.length >= total) break;
      }
      return { rows, total, truncated: rows.length < total };
    },
  });
  const entries = entriesQuery.data?.rows ?? [];
  const entriesTotal = entriesQuery.data?.total ?? card.approvedCount;
  const entriesTruncated = entriesQuery.data?.truncated ?? false;

  const columnById = React.useMemo(() => {
    const map = new Map<string, StructureColumnInfo>();
    const structure = structureQuery.data?.assessment?.gradebookStructure ?? [];
    structure.forEach((column, index) => {
      map.set(column.id, {
        id: column.id,
        shortCode: column.shortCode || column.code || "",
        label: column.label || column.name || "",
        maxScore: defaultMaxScoreForColumn(column),
        weightPct: Number(column.weightPct) || 0,
        order: index,
        isActive: column.isActive !== false,
      });
    });
    return map;
  }, [structureQuery.data]);

  // Enrich entries with the real column metadata before pivoting, then add the
  // columns that have no approved mark so every gradebook header is printed.
  const matrix = React.useMemo(() => {
    const enriched = entries.map((entry) => ({
      ...entry,
      structureColumn:
        entry.structureColumn ||
        (entry.structureColumnId
          ? columnById.get(entry.structureColumnId) ?? null
          : null),
    }));
    return buildReviewMatrix(enriched);
  }, [entries, columnById]);

  const matrixColumns = React.useMemo(() => {
    const columns = [...matrix.columns];
    const present = new Set(columns.map((column) => column.columnId));
    for (const column of columnById.values()) {
      if (column.isActive === false || present.has(column.id)) continue;
      columns.push({ key: column.id, columnId: column.id, column });
    }
    return columns.sort((a, b) => {
      const aOrder = a.column?.order;
      const bOrder = b.column?.order;
      if (aOrder != null && bOrder != null && aOrder !== bOrder) return aOrder - bOrder;
      if (aOrder != null && bOrder == null) return -1;
      if (aOrder == null && bOrder != null) return 1;
      return (a.column?.shortCode || a.columnId).localeCompare(
        b.column?.shortCode || b.columnId
      );
    });
  }, [matrix.columns, columnById]);

  const showStream = React.useMemo(
    () =>
      entries.some((entry) => entry.subjectStreamScoped) &&
      matrix.rows.some((row) => Boolean(row.stream)),
    [entries, matrix.rows]
  );

  return (
    <article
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
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              className="group flex max-w-full items-center gap-2 text-left"
            >
              <h3 className="truncate text-base font-extrabold tracking-tight text-slate-900 transition-colors group-hover:text-indigo-700 sm:text-lg">
                {card.assessmentTitle}
              </h3>
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                {card.subject.name}
              </span>
              {card.pendingRequest ? (
                <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-indigo-600 ring-1 ring-indigo-100">
                  {t("gradeReview.records.awaiting", { defaultValue: "Awaiting confirmation" })}
                </span>
              ) : null}
              {card.isReleased ? (
                <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-600 ring-1 ring-emerald-100">
                  {t("gradeReview.records.released", { defaultValue: "Released" })}
                </span>
              ) : null}
              {open ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              )}
            </button>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
              <CardMeta
                icon={BookOpen}
                label={t("gradeReview.records.subject", { defaultValue: "Subject" })}
                value={card.subject.name}
              />
              <CardMeta
                icon={School}
                label={t("gradeReview.records.class", { defaultValue: "Class" })}
                value={card.classroom.name}
              />
              <CardMeta
                icon={User}
                label={t("gradeReview.records.teacher", { defaultValue: "Teacher" })}
                value={card.teacher.name}
              />
              <CardMeta
                icon={Clock}
                label={t("gradeReview.records.updated", { defaultValue: "Updated" })}
                value={card.updatedAt ? formatDate(card.updatedAt) : "—"}
                muted
              />
            </div>
          </div>
          <div className="hidden shrink-0 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-right sm:block">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              {t("gradeReview.records.studentsLabel", { defaultValue: "Students" })}
            </p>
            <p className="font-mono text-xl font-extrabold leading-tight text-slate-900">
              {card.studentCount || "—"}
            </p>
            <p className="text-[11px] font-bold text-slate-500">
              {t("gradeReview.records.marksCount", {
                defaultValue: "{{count}} marks",
                count: card.approvedCount,
              })}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50 hover:text-indigo-700"
          >
            {open ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
            {open
              ? t("gradeReview.records.hideGrades", { defaultValue: "Hide grades" })
              : t("gradeReview.records.viewGrades", { defaultValue: "View grades" })}
          </button>
          <button
            type="button"
            onClick={onViewRecords}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-600 transition-colors hover:border-indigo-200 hover:bg-indigo-50/50"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            {t("gradeReview.records.viewRecordsAction", { defaultValue: "View records" })}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {card.canRequest ? (
              <>
                <button
                  type="button"
                  onClick={onReturn}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-indigo-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  {t("gradeReview.records.returnGradebook", { defaultValue: "Return gradebook" })}
                </button>
                <button
                  type="button"
                  onClick={onUnapprove}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
                >
                  <X className="h-4 w-4" />
                  {t("gradeReview.records.unapprove", { defaultValue: "Un-approve" })}
                </button>
              </>
            ) : null}
          </div>
        </div>

        {card.tooLarge ? (
          <p className="mt-3 text-xs font-semibold text-amber-600">
            {t("gradeReview.records.gradebookTooLarge", {
              defaultValue:
                "This gradebook has more than 500 approved marks; return part of it from the records view.",
            })}
          </p>
        ) : null}
        {card.isReleased && !card.tooLarge ? (
          <p className="mt-3 text-xs font-semibold text-slate-400">
            {t("gradeReview.records.gradebookReleased", {
              defaultValue:
                "Released to families - revoke the release in Exam Details before returning it.",
            })}
          </p>
        ) : null}
      </div>

      {open ? (
        <div className="border-t border-slate-100 bg-slate-50/40 px-4 py-4 sm:px-5">
          {entriesQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              {t("gradeReview.records.loadingMarks", { defaultValue: "Loading marks…" })}
            </div>
          ) : entriesQuery.isError ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-rose-600">
              <AlertCircle className="h-4 w-4" />
              {(entriesQuery.error as Error)?.message || "Failed to load the marks"}
            </p>
          ) : matrix.rows.length === 0 ? (
            <p className="text-sm font-semibold text-slate-500">
              {t("gradeReview.records.noMarks", { defaultValue: "No marks in this gradebook." })}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-y border-slate-100 bg-slate-50/80 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                      <th className="sticky left-0 z-20 min-w-[15rem] bg-slate-50/95 px-4 py-3 font-extrabold">
                        {t("gradeReview.records.student", { defaultValue: "Student" })}
                      </th>
                      {showStream ? (
                        <th className="px-3 py-3 font-extrabold">
                          {t("gradeReview.records.stream", { defaultValue: "Stream" })}
                        </th>
                      ) : null}
                      {matrixColumns.map((column) => (
                        <th
                          key={column.key}
                          className="min-w-[7rem] px-3 py-3 text-center font-extrabold"
                        >
                          <span className="block text-slate-700" title={column.columnId}>
                            {column.column?.shortCode || column.column?.label || "Legacy"}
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
                        {t("gradeReview.records.total", { defaultValue: "Total" })}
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
                        {showStream ? (
                          <td className="px-3 py-3">
                            <StudentStreamBadge stream={row.stream} />
                          </td>
                        ) : null}
                        {matrixColumns.map((column) => {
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
                          return (
                            <td key={column.key} className="px-3 py-3 text-center">
                              <span className="rounded-lg bg-indigo-50 px-2 py-0.5 font-mono text-xs font-extrabold text-indigo-700">
                                <MarkScore mark={grade}>{displayScore(grade)}</MarkScore>
                              </span>
                            </td>
                          );
                        })}
                        <td className="px-3 py-3 text-center">
                          <p className="font-mono text-sm font-extrabold text-slate-900">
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
              {entriesTruncated ? (
                <p className="mt-2 text-xs font-semibold text-slate-400">
                  {t("gradeReview.records.previewCapped", {
                    defaultValue:
                      "Showing {{shown}} of {{count}} marks - the table is a preview; the return covers all of them.",
                    shown: entries.length,
                    count: entriesTotal,
                  })}
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}

function Select({
  value,
  onChange,
  options,
  placeholder,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder: string;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`max-w-[200px] rounded-xl border px-3 py-2 text-xs font-bold outline-none ${
        value
          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
          : "border-slate-200 bg-white text-slate-600"
      }`}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Compact per-row action menu; only capabilities the row allows are listed. */
function RowMenu({
  record,
  onOpen,
  onReturn,
  onUnapprove,
  onEdit,
  onApprove,
  onReject,
}: {
  record: GradeRecord;
  onOpen: () => void;
  onReturn: () => void;
  onUnapprove: () => void;
  onEdit: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useTranslation("pages");
  const [open, setOpen] = React.useState(false);
  const [position, setPosition] = React.useState<{ top: number; left: number } | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const MENU_WIDTH = 192;

  const openMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Fixed coordinates: the table wrapper scrolls, so an absolutely
    // positioned menu would be clipped for the last rows.
    setPosition({
      top: Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - 260)),
      left: Math.max(8, rect.right - MENU_WIDTH),
    });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const actions = [
    record.canRequest
      ? {
          key: "return",
          label: t("gradeReview.records.returnToTeacher", {
            defaultValue: "Return to teacher",
          }),
          run: onReturn,
        }
      : null,
    record.canRequest
      ? {
          key: "unapprove",
          label: t("gradeReview.records.unapprove", { defaultValue: "Un-approve" }),
          run: onUnapprove,
        }
      : null,
    record.canEdit
      ? {
          key: "edit",
          label: t("gradeReview.records.editScore", { defaultValue: "Edit score" }),
          run: onEdit,
        }
      : null,
    record.canReview
      ? {
          key: "approve",
          label: t("gradeReview.records.approve", { defaultValue: "Approve" }),
          run: onApprove,
        }
      : null,
    record.canReview
      ? {
          key: "reject",
          label: t("gradeReview.records.reject", { defaultValue: "Reject" }),
          run: onReject,
        }
      : null,
  ].filter(Boolean) as Array<{ key: string; label: string; run: () => void }>;

  return (
    <div>
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("gradeReview.records.rowActions", { defaultValue: "Row actions" })}
        className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && position ? (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
            className="fixed inset-0 z-10 cursor-default"
          />
          <div
            role="menu"
            style={{
              position: "fixed",
              top: position.top,
              left: position.left,
              width: MENU_WIDTH,
            }}
            className="z-20 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpen();
              }}
              className="block w-full px-4 py-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              {t("gradeReview.records.viewDetails", { defaultValue: "View details" })}
            </button>
            {actions.map((action) => (
              <button
                key={action.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  action.run();
                }}
                className="block w-full px-4 py-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                {action.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
