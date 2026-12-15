/**
 * Nav segments whose pages depend on the academic calendar (periods,
 * components, templates). Kept dependency-free so it can be unit tested.
 */
export const CALENDAR_SEGMENTS = new Set([
  "dashboard",
  "gradebook",
  "grade-review",
  "exams",
  "class-schedule",
  "calendar",
  "curriculum",
  "lesson-plans",
  "report-cards",
  "grades",
  "promotion",
  "reports",
]);

/** True when a route path belongs to a page that reads the academic calendar. */
export function isCalendarDependentRoute(path: string): boolean {
  return (path.split("?")[0] || "")
    .split("/")
    .filter(Boolean)
    .some((segment) => CALENDAR_SEGMENTS.has(segment.toLowerCase()));
}
