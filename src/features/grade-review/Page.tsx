import React from "react";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { gradeReviewApi } from "./api";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { ReviewerQueue } from "./components/ReviewerQueue";
import { TeacherSubmissions } from "./components/TeacherSubmissions";
import { ReportsTab } from "./reports/ReportsTab";
import type { ReviewGrade, TeacherViewTab, UntouchedAssessment } from "./types";
import { useTranslation } from "react-i18next";
import { ListPagination } from "../../components/ui";
import { useListFilters } from "../list-filters";

const REVIEWER_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]);

export function GradeReviewPage() {
  const { t } = useTranslation("pages");
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [grades, setGrades] = React.useState<ReviewGrade[]>([]);
  const [untouched, setUntouched] = React.useState<UntouchedAssessment[]>([]);
  const [teacherStatusCounts, setTeacherStatusCounts] = React.useState<
    Record<string, number> | null
  >(null);
  const [teacherTab, setTeacherTab] = React.useState<TeacherViewTab>("RETURNED");
  const [total, setTotal] = React.useState(0);
  const [assessmentTotals, setAssessmentTotals] = React.useState<Record<string, number>>({});
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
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

  const isReviewer = user?.role ? REVIEWER_ROLES.has(user.role) : false;
  const slug = school?.slug || "";
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = isReviewer && searchParams.get("tab") === "reports" ? "reports" : "queue";
  const setTab = (next: "queue" | "reports") => {
    const params = new URLSearchParams(searchParams);
    if (next === "reports") params.set("tab", "reports");
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };

  const filters = useListFilters({
    fields: [],
    defaultPageSize: isReviewer ? 20 : 10,
    syncUrl: true,
  });

  const fetchData = React.useCallback(async () => {
    if (!school?.id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (isReviewer) {
        const data = await gradeReviewApi.fetchPending(school.id, {
          page: filters.page,
          limit: filters.pageSize,
          compact: true,
          withTotals: true,
        });
        const list = Array.isArray(data?.grades) && data.grades.length
          ? data.grades
          : Array.isArray(data?.batches)
            ? data.batches.flatMap((batch: any) => batch.grades || [])
            : Array.isArray(data)
              ? data
              : [];
        setGrades(list);
        setUntouched([]);
        setAssessmentTotals(data?.assessmentTotals || {});
        setTotal(
          Number(data?.totalPending) || Number(data?.totalBatches) || list.length
        );
      } else {
        const data = await gradeReviewApi.fetchMySubmissions(school.id, {
          page: filters.page,
          limit: filters.pageSize,
          // The tab is a server filter so each tab paginates its own records.
          ...(teacherTab !== "UNTOUCHED" ? { status: teacherTab } : {}),
        });
        const list = Array.isArray(data?.grades)
          ? data.grades
          : Array.isArray(data)
            ? data
            : [];
        setGrades(list);
        setUntouched(Array.isArray(data?.untouched) ? data.untouched : []);
        setTeacherStatusCounts(
          data?.statusCounts && typeof data.statusCounts === "object"
            ? (data.statusCounts as Record<string, number>)
            : null
        );
        setAssessmentTotals({});
        setTotal(Number(data?.total) || list.length);
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to load grade review", "error");
      setGrades([]);
      setUntouched([]);
      setTotal(0);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [school?.id, isReviewer, showToast, filters.page, filters.pageSize, teacherTab]);

  React.useEffect(() => {
    if (tab === "reports") {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchData();
  }, [fetchData, tab]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchData();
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
        {tab !== "reports" ? (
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
          {([
            ["queue", t("gradeReview.tabs.queue")],
            ["reports", t("gradeReview.tabs.reports")],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-selected={tab === key}
              role="tab"
              className={`border-b-2 px-4 py-3 text-sm font-bold transition-colors ${
                tab === key
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-400 hover:text-slate-600"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "reports" && isReviewer ? (
        <ReportsTab />
      ) : isReviewer ? (
        <ReviewerQueue
          schoolId={school?.id || ""}
          slug={slug}
          grades={grades}
          loading={loading}
          periods={periods}
          assessmentTotals={assessmentTotals}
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

      {tab !== "reports" && !(!isReviewer && teacherTab === "UNTOUCHED") && total > filters.pageSize ? (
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
