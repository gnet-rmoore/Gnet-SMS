import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "../../../store/authStore";
import { gradeReviewApi } from "../api";
import type { ReportFilters } from "./reportTypes";

export function reportScopeKey(filters: ReportFilters): string {
  return JSON.stringify(filters);
}

export function useGradeReviewReportsQuery(filters: ReportFilters, enabled = true) {
  const schoolId = useAuthStore((state) => state.school?.id);
  return useQuery({
    queryKey: ["grade-review-reports", schoolId, reportScopeKey(filters)],
    enabled: Boolean(schoolId) && enabled,
    queryFn: async () => {
      if (!schoolId) throw new Error("Missing school");
      return gradeReviewApi.fetchReports(schoolId, filters);
    },
    staleTime: 60_000,
  });
}
