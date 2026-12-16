import React from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ListFilterBar, ListPagination } from "../../../components/ui";
import type { FilterFieldDef } from "../../list-filters";
import { notifyGradeDataChanged } from "../../../lib/queryInvalidation";
import { gradeReviewApi, type DuplicatesQuery } from "../api";
import type { DuplicateBatchCard, DuplicateGroup, DuplicatesResponse } from "../types";
import { GradeReviewLoading } from "./GradeReviewLoading";
import { DuplicateGroupCard } from "./DuplicateGroupCard";
import { DeleteGradebookModal } from "./DeleteGradebookModal";
import { RestoreGradebookModal } from "./RestoreGradebookModal";

const PAGE_SIZE = 20;

type Props = {
  schoolId: string;
  canManage: boolean;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
  onOpenRecords: (filters: Record<string, string | null>) => void;
};

type Target = { group: DuplicateGroup; card: DuplicateBatchCard };

/**
 * Duplicate gradebooks.
 *
 * Filter URL params are prefixed with `d` (dq, dsubject, …) because the
 * reviewer queue's filter hook is mounted on the same page and also writes
 * `page`/`q` to the query string. Distinct names keep the two tabs from
 * overwriting each other.
 */
export function DuplicatesTab({
  schoolId,
  canManage,
  showToast,
  onOpenRecords,
}: Props) {
  const { t } = useTranslation("pages");
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [deleteTarget, setDeleteTarget] = React.useState<Target | null>(null);
  const [restoreTarget, setRestoreTarget] = React.useState<Target | null>(null);
  const [busy, setBusy] = React.useState(false);

  const param = (key: string) => searchParams.get(key) || "";
  const page = Math.max(1, Number(param("dpage")) || 1);
  const includeDeleted = param("ddeleted") !== "0";
  const onlyUnresolved = param("dunresolved") === "1";

  // Debounced search: typing must not refetch on every keystroke.
  const [qInput, setQInput] = React.useState(param("dq"));
  React.useEffect(() => setQInput(param("dq")), [param("dq")]);
  React.useEffect(() => {
    const current = param("dq");
    if (qInput === current) return;
    const timer = window.setTimeout(() => {
      // Functional update: a filter changed while typing must not be lost.
      setSearchParams(
        (latest) => {
          const params = new URLSearchParams(latest);
          if (qInput.trim()) params.set("dq", qInput.trim());
          else params.delete("dq");
          params.delete("dpage");
          return params;
        },
        { replace: true }
      );
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const query: DuplicatesQuery = {
    page,
    limit: PAGE_SIZE,
    q: param("dq") || undefined,
    subjectId: param("dsubject") || undefined,
    classId: param("dclass") || undefined,
    teacherId: param("dteacher") || undefined,
    periodId: param("dperiod") || undefined,
    schoolYearId: param("dyear") || undefined,
    includeDeleted: includeDeleted ? undefined : "0",
    onlyUnresolved: onlyUnresolved ? "1" : undefined,
  };

  const queryKey = ["grade-review", "duplicates", "list", schoolId, query] as const;
  const duplicatesQuery = useQuery({
    queryKey,
    enabled: Boolean(schoolId),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    // Do not hammer a disabled feature or a hard 4xx; retry transient 5xx twice.
    retry: (failureCount, err: any) => {
      const status = Number(err?.status);
      if (status === 503 || (status >= 400 && status < 500)) return false;
      return failureCount < 2;
    },
    queryFn: () => gradeReviewApi.fetchDuplicates(schoolId, query) as Promise<DuplicatesResponse>,
  });

  const data = duplicatesQuery.data;
  const groups = data?.groups ?? [];
  const facets = data?.facets;

  const patch = React.useCallback(
    (next: Record<string, string | null>) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          for (const [key, value] of Object.entries(next)) {
            if (!value) params.delete(key);
            else params.set(key, value);
          }
          params.delete("dpage");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setParam = (key: string, value: string | null) => patch({ [key]: value });

  const filterFields: FilterFieldDef[] = React.useMemo(
    () => [
      {
        key: "subjectId",
        label: "Subject",
        type: "enum",
        primary: true,
        allLabel: "All subjects",
        options: (facets?.subjects || []).map((item) => ({
          value: item.id,
          label: `${item.name} (${item.count})`,
        })),
      },
      {
        key: "classId",
        label: "Class",
        type: "enum",
        primary: true,
        allLabel: "All classes",
        options: (facets?.classrooms || []).map((item) => ({
          value: item.id,
          label: `${item.name} (${item.count})`,
        })),
      },
      {
        key: "teacherId",
        label: "Teacher",
        type: "enum",
        primary: true,
        allLabel: "All teachers",
        options: (facets?.teachers || []).map((item) => ({
          value: item.id,
          label: `${item.name} (${item.count})`,
        })),
      },
      {
        key: "periodId",
        label: "Term",
        type: "enum",
        allLabel: "All periods",
        options: (facets?.periods || []).map((item) => ({
          value: item.id,
          label: `${item.name} (${item.count})`,
        })),
      },
      {
        key: "schoolYearId",
        label: "School year",
        type: "enum",
        allLabel: "Active school year",
        options: [
          { value: "ALL", label: "All school years" },
          ...(facets?.years || []).map((year) => ({
            value: year.id,
            label: year.label,
          })),
        ],
      },
    ],
    [facets]
  );
  const filterValues: Record<string, string> = {
    subjectId: param("dsubject"),
    classId: param("dclass"),
    teacherId: param("dteacher"),
    periodId: param("dperiod"),
    schoolYearId: param("dyear"),
  };
  const paramByField: Record<string, string> = {
    subjectId: "dsubject",
    classId: "dclass",
    teacherId: "dteacher",
    periodId: "dperiod",
    schoolYearId: "dyear",
  };

  const hasFilters = Boolean(
    param("dq") ||
      param("dsubject") ||
      param("dclass") ||
      param("dteacher") ||
      param("dperiod") ||
      param("dyear") ||
      !includeDeleted ||
      onlyUnresolved
  );

  const invalidate = () => {
    notifyGradeDataChanged();
    void queryClient.invalidateQueries({ queryKey: ["grade-records"] });
    void queryClient.invalidateQueries({ queryKey: ["grade-change-requests"] });
  };

  const onDelete = async (reason: string) => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const result = await gradeReviewApi.deleteDuplicateGradebook(
        schoolId,
        deleteTarget.card.batchId,
        reason
      );
      showToast(`Deleted ${result.deletedMarks} marks`, "success");
      setDeleteTarget(null);
      invalidate();
    } catch (err: any) {
      showToast(err?.message || "Failed to delete the gradebook copy", "error");
    } finally {
      setBusy(false);
    }
  };

  const onRestore = async (note?: string) => {
    if (!restoreTarget?.card.archiveId) return;
    setBusy(true);
    try {
      const result = await gradeReviewApi.restoreDuplicateGradebook(
        schoolId,
        restoreTarget.card.archiveId,
        note
      );
      showToast(
        result.skipped.length
          ? `Restored ${result.restored} marks, skipped ${result.skipped.length} (a newer grade already exists)`
          : `Restored ${result.restored} marks`,
        result.skipped.length ? "info" : "success"
      );
      setRestoreTarget(null);
      invalidate();
    } catch (err: any) {
      showToast(err?.message || "Failed to restore the gradebook copy", "error");
    } finally {
      setBusy(false);
    }
  };

  const error = duplicatesQuery.error as any;
  const isDisabled = error?.status === 503;
  const shownCount = groups.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600">
            Grade review
          </p>
          <h2 className="mt-1 font-heading text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
            {t("gradeReview.duplicates.title", { defaultValue: "Duplicates" })}
          </h2>
          <p className="mt-1 text-sm font-medium text-slate-500">
            {t("gradeReview.duplicates.subtitle", {
              defaultValue:
                "Gradebooks submitted more than once. Inspect each copy before removing one.",
            })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void duplicatesQuery.refetch()}
          disabled={duplicatesQuery.isFetching}
          className="inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-600 shadow-[0_1px_2px_rgb(15,23,42,0.04)] transition-colors hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${duplicatesQuery.isFetching ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Groups", data.summary.groups],
            ["Copies", data.summary.copies],
            ["Active", data.summary.activeCopies],
            ["Deleted", data.summary.deletedCopies],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15,23,42,0.04)]"
            >
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                {label}
              </p>
              <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">{value}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="space-y-3">
        <ListFilterBar
          fields={filterFields}
          q={qInput}
          onSearchChange={setQInput}
          values={filterValues}
          onValueChange={(key, value) => setParam(paramByField[key] || key, value || null)}
          onClear={() =>
            patch({
              dq: null,
              dsubject: null,
              dclass: null,
              dteacher: null,
              dperiod: null,
              dyear: null,
              ddeleted: null,
              dunresolved: null,
            })
          }
          searchPlaceholder="Search subject, class, teacher…"
          shownCount={shownCount}
        />
        <div className="flex flex-wrap items-center gap-4 px-1">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(event) =>
                setParam("ddeleted", event.target.checked ? null : "0")
              }
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Include deleted
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600">
            <input
              type="checkbox"
              checked={onlyUnresolved}
              onChange={(event) =>
                setParam("dunresolved", event.target.checked ? "1" : null)
              }
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Only unresolved
          </label>
          {data?.truncated ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700">
              <TriangleAlert className="h-3.5 w-3.5" />
              Showing the first gradebooks; narrow the filters to see the rest.
            </span>
          ) : null}
        </div>
      </div>

      {duplicatesQuery.isLoading ? (
        <GradeReviewLoading variant="gradebooks" />
      ) : isDisabled ? (
        <div className="rounded-[32px] border border-dashed border-slate-200 bg-white py-16 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-slate-300" />
          <h3 className="mt-3 text-lg font-extrabold tracking-tight text-slate-900">
            Duplicates is not enabled
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
            This feature is not enabled for this school yet.
          </p>
        </div>
      ) : duplicatesQuery.isError ? (
        <div className="rounded-[32px] border border-rose-100 bg-rose-50 py-16 text-center">
          <TriangleAlert className="mx-auto h-10 w-10 text-rose-300" />
          <h3 className="mt-3 text-lg font-extrabold tracking-tight text-rose-900">
            Could not load duplicates
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-sm text-rose-700">
            {error?.message || "Unexpected error"}
          </p>
          <button
            type="button"
            onClick={() => void duplicatesQuery.refetch()}
            className="mt-4 rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-[32px] border border-dashed border-slate-200 bg-white py-16 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-emerald-300" />
          <h3 className="mt-3 text-lg font-extrabold tracking-tight text-slate-900">
            No duplicates found
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
            {hasFilters
              ? "No gradebook matches these filters."
              : "Every gradebook has a single copy."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={() =>
                patch({
                  dq: null,
                  dsubject: null,
                  dclass: null,
                  dteacher: null,
                  dperiod: null,
                  dyear: null,
                  ddeleted: null,
                  dunresolved: null,
                })
              }
              className="mt-4 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-8">
          {groups.map((group) => (
            <DuplicateGroupCard
              key={group.key}
              group={group}
              canManage={canManage}
              onDelete={(card) => setDeleteTarget({ group, card })}
              onRestore={(card) => setRestoreTarget({ group, card })}
              onOpenRecords={onOpenRecords}
            />
          ))}
        </div>
      )}

      {data && data.total > PAGE_SIZE ? (
        <div className="overflow-hidden rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
          <ListPagination
            total={data.total}
            page={page}
            pageSize={PAGE_SIZE}
            onPageChange={(next) => {
              const params = new URLSearchParams(searchParams);
              params.set("dpage", String(next));
              setSearchParams(params, { replace: true });
            }}
            alwaysShow
            hideRange
          />
        </div>
      ) : null}

      <p className="px-1 text-[11px] font-medium text-slate-400">
        Legacy marks without a submission batch are not listed here; they appear in the
        review queue.
      </p>

      {deleteTarget ? (
        <DeleteGradebookModal
          group={deleteTarget.group}
          card={deleteTarget.card}
          busy={busy}
          onClose={() => setDeleteTarget(null)}
          onConfirm={onDelete}
        />
      ) : null}
      {restoreTarget ? (
        <RestoreGradebookModal
          group={restoreTarget.group}
          card={restoreTarget.card}
          busy={busy}
          onClose={() => setRestoreTarget(null)}
          onConfirm={onRestore}
        />
      ) : null}
    </div>
  );
}
