import React from "react";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../../store/authStore";
import { hasCapabilityOrRole } from "../../lib/capabilities";
import { STALE_TIME } from "../../lib/queryClient";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { gradeReviewApi } from "./api";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { ReviewerQueue } from "./components/ReviewerQueue";
import { TeacherSubmissions } from "./components/TeacherSubmissions";
import { RecordsTab } from "./components/RecordsTab";
import { ApprovalsTab } from "./components/ApprovalsTab";
import { DuplicatesTab } from "./components/DuplicatesTab";
import { AppealsTab } from "./components/AppealsTab";
import type { GradeChangeRequestsResponse, ReviewGrade, TeacherViewTab, UntouchedAssessment } from "./types";
import { useTranslation } from "react-i18next";
import { ListPagination } from "../../components/ui";
import { useListFilters } from "../list-filters";

const REVIEWER_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"]);

type TabKey = "queue" | "records" | "duplicates" | "approvals" | "appeals" | "reports";

// Reports pull in Recharts and the PDF engine: keep them out of the queue
// chunk and load the tab only when a reviewer opens it.
const ReportsTab = React.lazy(() =>
  import("./reports/ReportsTab").then((module) => ({ default: module.ReportsTab }))
);

export function GradeReviewPage() {
  const { t } = useTranslation("pages");
  const { school, user, capabilities } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const queryClient = useQueryClient();
  const [teacherTab, setTeacherTab] = React.useState<TeacherViewTab>("RETURNED");
  const [periods, setPeriods] = React.useState<
    Array<{ id: string; label?: string | null; shortCode?: string | null }>
  >([]);

  React.useEffect(() => {
    if (!school?.id) {
      setPeriods([]);
      return;
    }
    let cancelled = false;
    academicCalendarApi
      .fetchCalendar(school.id)
      .then((calendar: any) => {
        if (!cancelled) setPeriods(calendar?.periods || []);
      })
      .catch(() => {
        if (!cancelled) setPeriods([]);
      });
    return () => {
      cancelled = true;
    };
  }, [school?.id]);

  const isReviewer = hasCapabilityOrRole(
    capabilities,
    "action.grade_review.decide",
    [...REVIEWER_ROLES],
    user?.role
  );
  const canViewRecords = hasCapabilityOrRole(
    capabilities,
    "action.grade_records.view",
    [...REVIEWER_ROLES, "TEACHER"],
    user?.role
  );
  const canDecideRequests =
    hasCapabilityOrRole(capabilities, "action.grade_change.confirm", [...REVIEWER_ROLES], user?.role) ||
    hasCapabilityOrRole(capabilities, "action.grade_change.request", [...REVIEWER_ROLES], user?.role);
  const canManageDuplicates = hasCapabilityOrRole(
    capabilities,
    "action.grade_records.edit",
    [...REVIEWER_ROLES],
    user?.role
  );
  const slug = school?.slug || "";
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const tab: TabKey =
    isReviewer &&
    (rawTab === "reports" ||
      (rawTab === "records" && canViewRecords) ||
      rawTab === "duplicates" ||
      rawTab === "appeals" ||
      (rawTab === "approvals" && canDecideRequests))
      ? (rawTab as TabKey)
      : "queue";
  const focusRequestId = searchParams.get("request");
  const setTab = (next: TabKey) => {
    const params = new URLSearchParams(searchParams);
    if (next === "queue") params.delete("tab");
    else params.set("tab", next);
    if (next !== "approvals") params.delete("request");
    setSearchParams(params, { replace: true });
  };
  const openApprovals = (requestId?: string) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", "approvals");
    if (requestId) params.set("request", requestId);
    else params.delete("request");
    setSearchParams(params, { replace: true });
  };
  /** Jump to Records pre-filtered to one gradebook copy (Records reads these params). */
  const openRecords = (next: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", "records");
    params.delete("request");
    params.delete("page");
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearchParams(params, { replace: true });
  };

  // One query powers both the Approvals tab and its badge (same key), and
  // carries the school policy for the return modal.
  const approvalsQuery = useQuery({
    queryKey: ["grade-change-requests", school?.id, "awaiting", 1],
    enabled: Boolean(school?.id) && isReviewer && canDecideRequests,
    staleTime: STALE_TIME.reviewQueue,
    queryFn: () =>
      gradeReviewApi.fetchChangeRequests(school!.id, {
        view: "awaiting",
        page: 1,
        limit: 20,
      }) as Promise<GradeChangeRequestsResponse>,
  });
  const requireSecondGradeConfirm =
    approvalsQuery.data?.policy?.requireSecondGradeConfirm !== false;
  const approvalsCount = approvalsQuery.data?.pendingCount ?? 0;

  // Duplicates tab badge: one group only, no facets. Long stale time keeps the
  // grouping scan off every navigation; a mutation invalidates the root key.
  const duplicatesSummaryQuery = useQuery({
    queryKey: ["grade-review", "duplicates", "summary", school?.id],
    enabled: Boolean(school?.id) && isReviewer,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: () =>
      gradeReviewApi.fetchDuplicates(school!.id, {
        limit: 1,
        includeFacets: "0",
        includeSummary: "1",
      }),
  });

  const filters = useListFilters({
    fields: [],
    defaultPageSize: isReviewer ? 20 : 25,
    syncUrl: true,
  });

  // Filters the reviewer queue writes to the URL. The server paginates the
  // filtered set and returns facets for the whole queue.
  const teacherIdParam = searchParams.get("teacherId") || "";
  const classIdParam = searchParams.get("classId") || "";
  const filterKey = `${teacherIdParam}|${classIdParam}`;
  const previousFilterKey = React.useRef(filterKey);
  React.useEffect(() => {
    if (previousFilterKey.current === filterKey) return;
    previousFilterKey.current = filterKey;
    filters.setPage(1);
  }, [filterKey, filters.setPage]);

  const tabKey = isReviewer ? "reviewer" : teacherTab;
  const queueKey = (page: number) =>
    [
      "grade-review",
      isReviewer ? "queue" : "mine",
      school?.id,
      tabKey,
      page,
      filters.pageSize,
      teacherIdParam,
      classIdParam,
    ] as const;

  const fetchQueue = React.useCallback(
    async (page: number) => {
      if (!school?.id) throw new Error("Missing school");
      if (isReviewer) {
        const data = await gradeReviewApi.fetchPending(school.id, {
          page,
          limit: filters.pageSize,
          compact: true,
          withTotals: true,
          withFacets: true,
          teacherId: teacherIdParam || null,
          classId: classIdParam || null,
        });
        const list = Array.isArray(data?.grades) && data.grades.length
          ? data.grades
          : Array.isArray(data?.batches)
            ? data.batches.flatMap((batch: any) => batch.grades || [])
            : Array.isArray(data)
              ? data
              : [];
        return {
          grades: list as ReviewGrade[],
          untouched: [] as UntouchedAssessment[],
          statusCounts: null as Record<string, number> | null,
          assessmentTotals: (data?.assessmentTotals || {}) as Record<string, number>,
          facets: (data?.facets || { teachers: [], classrooms: [] }) as {
            teachers: Array<{ id: string; name: string }>;
            classrooms: Array<{ id: string; name: string }>;
          },
          total: Number(data?.totalPending) || Number(data?.totalBatches) || list.length,
        };
      }
      const data = await gradeReviewApi.fetchMySubmissions(school.id, {
        page,
        limit: filters.pageSize,
        // The tab is a server filter so each tab paginates its own records.
        ...(teacherTab !== "UNTOUCHED" ? { status: teacherTab } : {}),
      });
      const list = Array.isArray(data?.grades)
        ? data.grades
        : Array.isArray(data)
          ? data
          : [];
      return {
        grades: list as ReviewGrade[],
        untouched: (Array.isArray(data?.untouched)
          ? data.untouched
          : []) as UntouchedAssessment[],
        statusCounts:
          data?.statusCounts && typeof data.statusCounts === "object"
            ? (data.statusCounts as Record<string, number>)
            : null,
        assessmentTotals: {} as Record<string, number>,
        facets: { teachers: [], classrooms: [] },
        total: Number(data?.total) || list.length,
      };
    },
    [school?.id, isReviewer, filters.pageSize, teacherTab]
  );

  const queueQuery = useQuery({
    queryKey: queueKey(filters.page),
    enabled: Boolean(school?.id) && (tab === "queue" || !isReviewer),
    staleTime: STALE_TIME.reviewQueue,
    // Keep the current page on screen while the next one loads, but never show
    // another tab's marks under the active tab.
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey as readonly unknown[] | undefined)?.[3] === tabKey
        ? previous
        : undefined,
    queryFn: () => fetchQueue(filters.page),
  });

  const queue = queueQuery.data;
  const grades = queue?.grades ?? [];
  const untouched = queue?.untouched ?? [];
  const teacherStatusCounts = queue?.statusCounts ?? null;
  const assessmentTotals = queue?.assessmentTotals ?? {};
  const facets = queue?.facets ?? { teachers: [], classrooms: [] };
  const total = queue?.total ?? 0;
  const loading = queueQuery.isLoading;
  const refreshing = queueQuery.isFetching && !queueQuery.isLoading;

  React.useEffect(() => {
    if (queueQuery.error) {
      showToast(
        (queueQuery.error as Error)?.message || "Failed to load grade review",
        "error"
      );
    }
  }, [queueQuery.error, showToast]);

  // Warm the next page while the user is reading this one.
  React.useEffect(() => {
    if (tab !== "queue" || !school?.id) return;
    if (total <= filters.page * filters.pageSize) return;
    void queryClient.prefetchQuery({
      queryKey: queueKey(filters.page + 1),
      staleTime: STALE_TIME.reviewQueue,
      queryFn: () => fetchQueue(filters.page + 1),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, filters.page, filters.pageSize, tabKey, school?.id, tab]);

  const onRefresh = async () => {
    await queueQuery.refetch();
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600">
            {isReviewer ? "Academic supervision" : "My teaching"}
          </p>
          <h1 className="mt-1 font-heading text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            {t("gradeReview.title")}
          </h1>
          <p className="mt-1 font-medium text-slate-500">
            {t("gradeReview.subtitle")}
          </p>
        </div>
        {tab === "queue" ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || loading}
            className="inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-600 shadow-[0_1px_2px_rgb(15,23,42,0.04)] transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        ) : null}
      </div>

      {isReviewer ? (
        <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist" aria-label={t("gradeReview.title")}>
          {(
            [
              ["queue", t("gradeReview.tabs.queue"), total || 0],
              ...(canViewRecords
                ? ([["records", t("gradeReview.tabs.records", { defaultValue: "Records" }), 0]] as const)
                : []),
              [
                "duplicates",
                t("gradeReview.tabs.duplicates", { defaultValue: "Duplicates" }),
                duplicatesSummaryQuery.data?.summary.groups ?? 0,
              ],
              ["appeals", t("gradeReview.tabs.appeals", { defaultValue: "Appeals" }), 0],
              ...(canDecideRequests
                ? ([
                    [
                      "approvals",
                      t("gradeReview.tabs.approvals", { defaultValue: "Approvals" }),
                      requireSecondGradeConfirm ? approvalsCount : 0,
                    ],
                  ] as const)
                : []),
              ["reports", t("gradeReview.tabs.reports"), 0],
            ] as Array<[TabKey, string, number]>
          ).map(([key, label, badge]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-selected={tab === key}
              role="tab"
              className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-3 text-sm font-bold transition-colors ${
                tab === key
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-400 hover:text-slate-600"
              }`}
            >
              {label}
              {badge > 0 ? (
                <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-700">
                  {badge > 99 ? "99+" : badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "reports" && isReviewer ? (
        <React.Suspense
          fallback={
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Loading reports…
              </div>
              <div className="mt-4 h-40 animate-pulse rounded-xl bg-slate-100" />
            </div>
          }
        >
          <ReportsTab />
        </React.Suspense>
      ) : tab === "records" && isReviewer && canViewRecords ? (
        <RecordsTab
          schoolId={school?.id || ""}
          requireSecondGradeConfirm={requireSecondGradeConfirm}
          showToast={showToast}
          onOpenApprovals={openApprovals}
        />
      ) : tab === "duplicates" && isReviewer ? (
        <DuplicatesTab
          schoolId={school?.id || ""}
          canManage={canManageDuplicates}
          showToast={showToast}
          onOpenRecords={openRecords}
        />
      ) : tab === "appeals" && isReviewer ? (
        <AppealsTab schoolId={school?.id || ""} showToast={showToast} />
      ) : tab === "approvals" && isReviewer && canDecideRequests ? (
        <ApprovalsTab
          schoolId={school?.id || ""}
          requireSecondGradeConfirm={requireSecondGradeConfirm}
          focusRequestId={focusRequestId}
          showToast={showToast}
        />
      ) : isReviewer ? (
        <ReviewerQueue
          schoolId={school?.id || ""}
          slug={slug}
          grades={grades}
          loading={loading}
          periods={periods}
          assessmentTotals={assessmentTotals}
          facets={facets}
          onRefresh={onRefresh}
          showToast={showToast}
        />
      ) : (
        <TeacherSubmissions
          slug={slug}
          grades={grades}
          untouched={untouched}
          statusCounts={teacherStatusCounts}
          loading={loading}
          periods={periods}
          tab={teacherTab}
          onTabChange={(next) => {
            setTeacherTab(next);
            filters.setPage(1);
          }}
        />
      )}

      {tab === "queue" && !(!isReviewer && teacherTab === "UNTOUCHED") && total > filters.pageSize ? (
        <div className="rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
          <ListPagination
            total={total}
            page={filters.page}
            pageSize={filters.pageSize}
            onPageChange={filters.setPage}
            onPageSizeChange={filters.setPageSize}
            alwaysShow
            hideRange
          />
        </div>
      ) : null}
    </div>
  );
}
