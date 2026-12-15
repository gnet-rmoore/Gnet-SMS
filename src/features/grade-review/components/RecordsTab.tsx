import React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Filter,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../../store/authStore";
import { hasCapabilityOrRole } from "../../../lib/capabilities";
import { STALE_TIME } from "../../../lib/queryClient";
import { formatDate } from "../../../i18n/format";
import { gradeReviewApi, type RecordsQuery } from "../api";
import type { GradeRecord, RecordsResponse, ReturnTarget } from "../types";
import { RecordDrawer, StatusPill } from "./RecordDrawer";
import {
  EditScoreModal,
  RejectGradesModal,
  ReturnRecordsModal,
} from "./RecordActionModals";

const PAGE_SIZE = 25;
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
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value == null || value === "") params.delete(key);
      else params.set(key, value);
    }
    if (!("page" in next)) params.delete("page");
    setSearchParams(params, { replace: true });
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
    page,
  ] as const;

  const recordsQuery = useQuery({
    queryKey,
    queryFn: () =>
      gradeReviewApi.fetchRecords(schoolId, {
        ...filter,
        page,
        limit: PAGE_SIZE,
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
        count: total,
      });
    } else if (selectedRows.length) {
      setReturnTarget({ mode: "ids", records: selectedRows });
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
          : { filter: returnTarget.filter }),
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
    setReturnAction(action);
    setReturnTarget({ mode: "ids", records: recordsToReturn });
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
            {STATUS_CHIPS.map((chip) => (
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
            ))}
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
            onChange={(value) => patch({ schoolYearId: value })}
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
          {canRequest &&
          (selectAllMatching ||
            selectedRows.some((row) => String(row.status).toUpperCase() === "ACCEPTED")) ? (
            <button
              type="button"
              onClick={() => openReturn("RETURN")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("gradeReview.records.returnToTeacher", { defaultValue: "Return to teacher" })}
            </button>
          ) : null}
          {canRequest &&
          (selectAllMatching ||
            selectedRows.some((row) => String(row.status).toUpperCase() === "ACCEPTED")) ? (
            <button
              type="button"
              onClick={() => openReturn("REJECT_APPROVED")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
            >
              <X className="h-3.5 w-3.5" />
              {t("gradeReview.records.unapprove", { defaultValue: "Un-approve" })}
            </button>
          ) : null}
          {canEdit && selectedRows.length === 1 ? (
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
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {recordsQuery.isError ? (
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
        ) : recordsQuery.isLoading ? (
          <div className="divide-y divide-slate-100">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-4 py-4">
                <div className="h-4 w-4 animate-pulse rounded bg-slate-200" />
                <div className="h-4 flex-1 animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-16 animate-pulse rounded bg-slate-200" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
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
                        {row.score ?? "—"}
                        {row.structureColumn?.maxScore ? ` / ${row.structureColumn.maxScore}` : ""}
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
                          {row.score ?? "—"}
                          {row.structureColumn?.maxScore ? ` / ${row.structureColumn.maxScore}` : ""}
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

      {/* Pagination */}
      {total > PAGE_SIZE ? (
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-xs font-semibold text-slate-500">
            {t("gradeReview.records.pageOf", {
              defaultValue: "Page {{page}} of {{pages}}",
              page,
              pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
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
              disabled={page * PAGE_SIZE >= total}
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
    <div className="relative">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((value) => !value);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("gradeReview.records.rowActions", { defaultValue: "Row actions" })}
        className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open ? (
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
            className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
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
