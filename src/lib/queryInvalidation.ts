import type { QueryClient } from "@tanstack/react-query";
import { queryClient } from "./queryClient";

/**
 * Query-key roots grouped by the data domain they belong to. Invalidation uses
 * prefix matching, so a root covers every key that starts with it (all pages,
 * filters and tabs of that feature).
 */
export const QUERY_ROOTS = {
  /** Anything derived from marks: queues, reports, badges, notifications. */
  grades: [
    "grade-review",
    "grade-review-reports",
    "notifications",
    "staff-portal-badges",
    "dashboard",
  ],
  /** Anything derived from school settings, calendar or structure. */
  settings: [
    "settings",
    "academic-calendar",
    "calendar-page",
    "curriculum-selectors",
    // Reports embed settings, calendar and grade structures.
    "grade-review-reports",
  ],
  /** People and rooms: rosters, classes, directories, badges. */
  people: [
    "students",
    "paged-students",
    "classrooms",
    "staff-portal",
    "staff-portal-badges",
    "registrar",
  ],
} as const;

export type QueryDomain = keyof typeof QUERY_ROOTS;

/** Invalidate every cached query whose key starts with one of the roots. */
export function invalidateRoots(
  queryClient: QueryClient,
  roots: readonly string[]
): Promise<void> {
  return Promise.all(
    [...new Set(roots)].map((root) =>
      queryClient.invalidateQueries({ queryKey: [root] })
    )
  ).then(() => undefined);
}

export function invalidateGradeData(queryClient: QueryClient): Promise<void> {
  return invalidateRoots(queryClient, QUERY_ROOTS.grades);
}

export function invalidateSettingsData(queryClient: QueryClient): Promise<void> {
  return invalidateRoots(queryClient, QUERY_ROOTS.settings);
}

export function invalidatePeopleData(queryClient: QueryClient): Promise<void> {
  return invalidateRoots(queryClient, QUERY_ROOTS.people);
}

/**
 * Fire-and-forget variants for non-React modules (background sync, API
 * helpers) that use the app-wide client.
 */
export function notifyGradeDataChanged(): void {
  void invalidateGradeData(queryClient);
}

/**
 * Draft saves only change queues and aggregates - badges and the dashboard
 * don't move until the marks are submitted.
 */
export function notifyGradeDraftChanged(): void {
  void invalidateRoots(queryClient, ["grade-review", "grade-review-reports"]);
}

export function notifySettingsDataChanged(): void {
  void invalidateSettingsData(queryClient);
}

export function notifyPeopleDataChanged(): void {
  void invalidatePeopleData(queryClient);
}
