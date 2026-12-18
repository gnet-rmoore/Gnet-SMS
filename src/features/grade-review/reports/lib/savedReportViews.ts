/**
 * Named report views stored per school + user (device-local).
 *
 * The pure list operations are separated from storage so they can be tested
 * without a browser; storage failures are swallowed (private mode, quota).
 */
import type { ReportFilters } from "../reportTypes";

export type SavedReportView = {
  id: string;
  name: string;
  filters: ReportFilters;
};

export function savedViewsStorageKey(schoolId: string, userId: string): string {
  return `gnet:grade-review:report-views:${schoolId || "school"}:${userId || "user"}`;
}

export function parseSavedViews(raw: string | null | undefined): SavedReportView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedReportView =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          Boolean(item.filters) &&
          typeof item.filters === "object"
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        filters: { ...item.filters, page: 1 } as ReportFilters,
      }));
  } catch {
    return [];
  }
}

export function serializeSavedViews(views: SavedReportView[]): string {
  return JSON.stringify(views);
}

export function upsertSavedView(
  views: SavedReportView[],
  view: SavedReportView
): SavedReportView[] {
  const index = views.findIndex((item) => item.id === view.id);
  if (index < 0) return [...views, view];
  const next = [...views];
  next[index] = view;
  return next;
}

export function removeSavedView(
  views: SavedReportView[],
  id: string
): SavedReportView[] {
  return views.filter((item) => item.id !== id);
}

/** Same filters? Ignore paging so a saved view applies cleanly. */
export function sameReportFilters(a: ReportFilters, b: ReportFilters): boolean {
  return JSON.stringify({ ...a, page: 1 }) === JSON.stringify({ ...b, page: 1 });
}

export function loadSavedViews(key: string): SavedReportView[] {
  try {
    return parseSavedViews(window.localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function storeSavedViews(key: string, views: SavedReportView[]): void {
  try {
    window.localStorage.setItem(key, serializeSavedViews(views));
  } catch {
    /* storage may be disabled */
  }
}
