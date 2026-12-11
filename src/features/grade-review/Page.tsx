import React from "react";
import { RefreshCw, ClipboardCheck } from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { gradeReviewApi } from "./api";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { ReviewerQueue } from "./components/ReviewerQueue";
import { TeacherSubmissions } from "./components/TeacherSubmissions";
import type { ReviewGrade } from "./types";
import { useTranslation } from "react-i18next";
import { ListPagination } from "../../components/ui";
import { useListFilters } from "../list-filters";

const REVIEWER_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]);

export function GradeReviewPage() {
  const { t } = useTranslation("pages");
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();
  const [grades, setGrades] = React.useState<ReviewGrade[]>([]);
  const [total, setTotal] = React.useState(0);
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

  const filters = useListFilters({
    fields: [],
    defaultPageSize: isReviewer ? 20 : 50,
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
        });
        const list = Array.isArray(data?.grades)
          ? data.grades
          : Array.isArray(data)
            ? data
            : [];
        setGrades(list);
        setTotal(
          Number(data?.totalPending) || Number(data?.totalBatches) || list.length
        );
      } else {
        const data = await gradeReviewApi.fetchMySubmissions(school.id, {
          page: filters.page,
          limit: filters.pageSize,
        });
        const list = Array.isArray(data?.grades)
          ? data.grades
          : Array.isArray(data)
            ? data
            : [];
        setGrades(list);
        setTotal(Number(data?.total) || list.length);
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to load grade review", "error");
      setGrades([]);
      setTotal(0);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [school?.id, isReviewer, showToast, filters.page, filters.pageSize]);

  React.useEffect(() => {
    setLoading(true);
    fetchData();
  }, [fetchData]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchData();
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 pb-16">
      <PageToast toast={toast} />

      <section className="relative overflow-hidden rounded-[32px] border border-slate-800/70 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-6 text-white shadow-[0_1px_2px_rgb(15,23,42,0.08),0_24px_64px_rgb(15,23,42,0.18)] sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-indigo-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-36 left-1/4 h-80 w-80 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-300">
              <ClipboardCheck size={13} />
              {isReviewer ? "Academic supervision" : "My teaching"}
            </span>
            <h1 className="font-heading text-2xl font-extrabold tracking-tight sm:text-3xl">
              {t("gradeReview.title")}
            </h1>
            <p className="max-w-2xl text-sm font-medium leading-relaxed text-slate-300">
              {t("gradeReview.subtitle")}
            </p>
            <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-bold">
              <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-slate-200">
                {grades.length} mark{grades.length === 1 ? "" : "s"} loaded
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-slate-200">
                {isReviewer
                  ? `${total} review item${total === 1 ? "" : "s"} in queue`
                  : `${total} mark${total === 1 ? "" : "s"} tracked`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || loading}
            className="inline-flex w-fit items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </section>

      {isReviewer ? (
        <ReviewerQueue
          schoolId={school?.id || ""}
          slug={slug}
          grades={grades}
          loading={loading}
          periods={periods}
          onRefresh={onRefresh}
          showToast={showToast}
        />
      ) : (
        <TeacherSubmissions
          slug={slug}
          grades={grades}
          loading={loading}
          periods={periods}
        />
      )}

      {total > filters.pageSize ? (
        <div className="rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
          <ListPagination
            total={total}
            page={filters.page}
            pageSize={filters.pageSize}
            onPageChange={filters.setPage}
            onPageSizeChange={filters.setPageSize}
            alwaysShow
          />
        </div>
      ) : null}
    </div>
  );
}
