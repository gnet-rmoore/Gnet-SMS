import type { QueryClient } from "@tanstack/react-query";
import { isCalendarDependentRoute } from "../../../lib/calendarRoutes";
import { academicCalendarQueryOptions } from "./useAcademicCalendar";

/**
 * Warm shared reference data when the user hovers a nav link. Only one small,
 * app-wide cached query is prefetched - never page-specific data, which would
 * need the page's filters and could fetch the wrong thing.
 */
export function prefetchRouteData(
  queryClient: QueryClient,
  path: string,
  schoolId?: string
): void {
  if (!schoolId || !isCalendarDependentRoute(path)) return;
  void queryClient.prefetchQuery(academicCalendarQueryOptions(schoolId));
}
