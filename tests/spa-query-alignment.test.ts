/**
 * Phase 7 - SPA query alignment: stale-time classes, mutation invalidation
 * domains and hover prefetch routing.
 * Run: npx tsx tests/spa-query-alignment.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { STALE_TIME, queryClient as appQueryClient } from "../src/lib/queryClient.ts";
import {
  invalidateGradeData,
  invalidatePeopleData,
  invalidateSettingsData,
} from "../src/lib/queryInvalidation.ts";
import { isCalendarDependentRoute } from "../src/lib/calendarRoutes.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" SPA QUERY ALIGNMENT TESTS");
console.log("=========================================\n");

/* ---- Stale-time classes are documented and ordered ---- */
assert(STALE_TIME.documents === 0, "documents are never reused");
assert(
  STALE_TIME.reference > STALE_TIME.reviewQueue,
  "reference data lives longer than the review queue"
);
assert(
  STALE_TIME.reviewQueue < STALE_TIME.personalGrades,
  "the review queue is fresher than personal grades"
);
assert(
  STALE_TIME.reports >= STALE_TIME.reviewQueue,
  "reports may be reused longer than the live queue"
);
assert(
  appQueryClient.getDefaultOptions().queries?.staleTime === STALE_TIME.personalGrades,
  "the app QueryClient defaults to the personal-grades class"
);
assert(
  appQueryClient.getDefaultOptions().queries?.refetchOnWindowFocus === false,
  "window focus does not silently refetch every query"
);

/* ---- Mutation invalidation domains ---- */
const qc = new QueryClient();
qc.setQueryData(["grade-review", "queue", "s1", "reviewer", 1, 20], { grades: [] });
qc.setQueryData(["grade-review-reports", "s1", "overview", "scope"], { data: {} });
qc.setQueryData(["notifications", "unread", "s1", "u1"], 3);
qc.setQueryData(["settings", "s1"], {});
qc.setQueryData(["academic-calendar", "s1"], {});
qc.setQueryData(["students", "s1", "", "", "", "", 1, 20], {});
qc.setQueryData(["dashboard", "s1"], {});

const isInvalidated = (key: unknown[]) =>
  qc.getQueryCache().find({ queryKey: key })?.state.isInvalidated === true;

await invalidateGradeData(qc);
assert(isInvalidated(["grade-review", "queue", "s1", "reviewer", 1, 20]), "grade writes invalidate the queue");
assert(isInvalidated(["grade-review-reports", "s1", "overview", "scope"]), "grade writes invalidate reports");
assert(isInvalidated(["notifications", "unread", "s1", "u1"]), "grade writes invalidate notification badges");
assert(isInvalidated(["dashboard", "s1"]), "grade writes invalidate the dashboard");
assert(!isInvalidated(["settings", "s1"]), "grade writes leave settings alone");
assert(!isInvalidated(["students", "s1", "", "", "", "", 1, 20]), "grade writes leave the student directory alone");

await invalidateSettingsData(qc);
assert(isInvalidated(["settings", "s1"]), "settings writes invalidate settings");
assert(isInvalidated(["academic-calendar", "s1"]), "settings writes invalidate the shared calendar");
assert(isInvalidated(["grade-review-reports", "s1", "overview", "scope"]), "settings writes invalidate reports");

await invalidatePeopleData(qc);
assert(isInvalidated(["students", "s1", "", "", "", "", 1, 20]), "people writes invalidate the student directory");

/* ---- Hover prefetch routing ---- */
assert(isCalendarDependentRoute("/gnet/grade-review"), "grade review warms the calendar");
assert(isCalendarDependentRoute("/gnet/gradebook?mode=assessment"), "query strings are ignored");
assert(isCalendarDependentRoute("/gnet/class-schedule"), "class schedule warms the calendar");
assert(!isCalendarDependentRoute("/gnet/settings"), "settings does not warm the calendar");
assert(!isCalendarDependentRoute("/gnet/students"), "the student directory does not warm the calendar");
assert(!isCalendarDependentRoute("/"), "the root path matches nothing");

/* ---- Wiring: mutations and hover hooks are connected ---- */
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
assert(
  read("src/main.tsx").includes('from "./lib/queryClient"'),
  "the app uses the shared QueryClient"
);
assert(
  read("src/components/Layout.tsx").includes("prefetchRouteData") &&
    read("src/components/Layout.tsx").includes("onMouseOver"),
  "sidebar hover prefetch is wired"
);
assert(
  read("src/features/grade-review/components/ReviewerQueue.tsx").includes("notifyGradeDataChanged"),
  "review decisions invalidate grade data"
);
assert(
  read("src/features/gradebook/Page.tsx").includes("notifyGradeDataChanged"),
  "gradebook saves invalidate grade data"
);
assert(
  read("src/features/gradebook/lib/gradebookBackgroundSync.ts").includes("notifyGradeDraftChanged"),
  "background draft sync invalidates the queue without touching badges"
);
assert(
  read("src/features/settings/hooks/useSettingsQuery.ts").includes("invalidateSettingsData"),
  "settings saves invalidate the settings domain"
);

console.log("\n=========================================");
if (failed > 0) {
  console.error(` ${failed} assertion(s) failed`);
  process.exit(1);
}
console.log(" All SPA query alignment tests passed");
console.log("=========================================\n");
