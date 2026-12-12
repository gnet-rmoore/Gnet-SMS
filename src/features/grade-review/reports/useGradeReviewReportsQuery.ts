import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useAuthStore } from "../../../store/authStore";
import { gradeReviewApi } from "../api";
import type {
  GradeReviewReportSections,
  ReportFilters,
  ResolvedReportScope,
} from "./reportTypes";
import { useReportPdfExport } from "./pdf/useReportPdfExport";

/**
 * Top-to-bottom load order. Each request is only enabled after the previous
 * one settles, so a school-wide report never asks the backend for every
 * section at once.
 */
export const REPORT_SECTION_QUEUE = [
  "overview",
  "teachers",
  "students",
  "demographics",
  "performers",
  "honorroll",
  "promotion",
  "teacherperformance",
  "audit",
  "recommendations",
] as const;

export type ReportSectionId = (typeof REPORT_SECTION_QUEUE)[number];

/**
 * Reports are expensive server-side aggregates over a whole school year. Keep
 * a built report warm long enough to be useful when moving between the
 * Grade Review queue and the Reports tab (or between filters), but still
 * refresh it during a long working session.
 */
const REPORT_STALE_MS = 5 * 60_000;
const REPORT_GC_MS = 30 * 60_000;

const SECTION_ALIASES: Record<ReportSectionId, string[]> = {
  overview: ["submission", "passFail", "trend"],
  teachers: ["teachers"],
  students: ["passFail", "breakdowns"],
  demographics: ["demographics"],
  performers: ["performers"],
  honorroll: ["honorRoll"],
  promotion: ["doublePromotion"],
  teacherperformance: ["teacherPerformance"],
  audit: ["audit"],
  recommendations: ["recommendations"],
};

export function reportScopeKey(filters: ReportFilters): string {
  // Audit pagination/filter must not invalidate the other sections.
  const { auditFilter: _auditFilter, page: _page, pageSize: _pageSize, ...base } = filters;
  return JSON.stringify(base);
}

function auditScopeKey(filters: ReportFilters): string {
  return JSON.stringify(filters);
}

export function useGradeReviewReportsQuery(filters: ReportFilters) {
  const schoolId = useAuthStore((state) => state.school?.id);
  const scopeKey = reportScopeKey(filters);
  const fullScopeKey = auditScopeKey(filters);
  const [loadState, setLoadState] = useState({ key: scopeKey, count: 1 });
  const enabledCount = loadState.key === scopeKey ? loadState.count : 1;
  const [pendingPdf, setPendingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const { exporting, exportPdf } = useReportPdfExport();

  // A new scope starts a fresh top-to-bottom load. The key check above makes
  // the first render after a scope change use count=1 even before this effect.
  useEffect(() => {
    setLoadState({ key: scopeKey, count: 1 });
    setPendingPdf(false);
    setPdfError(null);
  }, [scopeKey]);

  const queries = useQueries({
    queries: REPORT_SECTION_QUEUE.map((section, index) => ({
      queryKey: [
        "grade-review-reports",
        schoolId,
        section,
        section === "audit" ? fullScopeKey : scopeKey,
      ],
      enabled: Boolean(schoolId) && index < enabledCount,
      queryFn: async () => {
        if (!schoolId) throw new Error("Missing school");
        return gradeReviewApi.fetchReportSection(schoolId, filters, section);
      },
      staleTime: REPORT_STALE_MS,
      gcTime: REPORT_GC_MS,
      // A report is a snapshot: do not rebuild it just because the window
      // regained focus. The Refresh action refetches explicitly.
      refetchOnWindowFocus: false,
      retry: 1,
    })),
  });

  const lastEnabled = queries[Math.min(enabledCount, REPORT_SECTION_QUEUE.length) - 1];
  useEffect(() => {
    if (enabledCount >= REPORT_SECTION_QUEUE.length) return;
    if (lastEnabled?.isFetched) {
      setLoadState((previous) =>
        previous.key === scopeKey
          ? { ...previous, count: Math.min(REPORT_SECTION_QUEUE.length, previous.count + 1) }
          : { key: scopeKey, count: 2 }
      );
    }
  }, [enabledCount, lastEnabled?.isFetched, scopeKey]);

  const sections = useMemo(() => {
    const merged: Record<string, unknown> = {};
    REPORT_SECTION_QUEUE.forEach((section, index) => {
      const payload = queries[index]?.data?.data;
      if (!payload) return;
      Object.assign(merged, payload);
      for (const alias of SECTION_ALIASES[section]) {
        if (payload[alias] !== undefined) merged[alias] = payload[alias];
      }
    });
    return merged as Partial<GradeReviewReportSections>;
  }, [queries]);

  const loadedSections = useMemo(
    () =>
      new Set(
        REPORT_SECTION_QUEUE.filter(
          (_, index) => queries[index]?.isFetched && Boolean(queries[index]?.data)
        )
      ),
    [queries]
  );

  const scope = (queries[0]?.data?.scope || undefined) as ResolvedReportScope | undefined;
  const allSectionsLoaded =
    enabledCount >= REPORT_SECTION_QUEUE.length && queries.every((query) => query.isFetched);

  useEffect(() => {
    if (!pendingPdf) return;
    const timer = window.setTimeout(() => {
      setPendingPdf(false);
      setPdfError("PDF preparation timed out. Retry after the remaining sections load.");
    }, 60_000);
    return () => window.clearTimeout(timer);
  }, [pendingPdf]);

  const hasQueryError = queries.some(
    (query, index) => index < enabledCount && query.isError
  );
  useEffect(() => {
    if (!pendingPdf || !allSectionsLoaded || !scope) return;
    if (hasQueryError) {
      setPendingPdf(false);
      setPdfError("Some report sections failed to load. Retry them before downloading the PDF.");
      return;
    }
    setPendingPdf(false);
    void exportPdf(scope).catch((error: unknown) => {
      setPdfError(error instanceof Error ? error.message : "PDF export failed");
    });
  }, [pendingPdf, allSectionsLoaded, scope, exportPdf, hasQueryError]);

  const requestPdf = () => {
    setPdfError(null);
    setPendingPdf(true);
  };
  const retrySection = (section: ReportSectionId) => {
    setPdfError(null);
    const index = REPORT_SECTION_QUEUE.indexOf(section);
    if (index >= 0) void queries[index]?.refetch();
  };
  const refresh = () => {
    queries.forEach((query, index) => {
      if (index < enabledCount && query.data) void query.refetch();
    });
  };

  return {
    schoolId,
    scope,
    sections,
    loadedSections,
    enabledCount,
    totalSections: REPORT_SECTION_QUEUE.length,
    firstQuery: queries[0],
    queries,
    isFetching: queries.some((query) => query.isFetching),
    errors: REPORT_SECTION_QUEUE.map((section, index) => ({
      section,
      error: queries[index]?.error as Error | undefined,
    })).filter((item) => item.error),
    allSectionsLoaded,
    pendingPdf,
    exporting,
    preparingPdf: exporting || pendingPdf,
    pdfError,
    requestPdf,
    retrySection,
    refresh,
  };
}
