/**
 * First-wave performance policies for the Academic service (Phase 5).
 *
 * Tags use the `{schoolId}` placeholder, resolved per request by the runtime.
 * `keyFields` must list every query param that changes the response: an
 * unknown param disables caching (default deny).
 */
import type { PerfPolicy } from "../../../shared/src/lib/perfCacheCore";

export const ACADEMIC_PERF_POLICIES: PerfPolicy[] = [
  {
    // Calendar/shape: changes only when the calendar or school settings do.
    route: "GET /api/schools/:schoolId/calendar",
    mode: "cache",
    ttlSeconds: 300,
    scope: "tenant",
    tags: ["school:{schoolId}:calendar", "school:{schoolId}:settings"],
    keyFields: [],
    maxBytes: 256 * 1024,
  },
  {
    // Structure-driven gradebook read (roster + structures + window).
    route: "GET /api/schools/:schoolId/gradebook/assessment-grades",
    mode: "cache",
    ttlSeconds: 60,
    scope: "tenant",
    tags: ["school:{schoolId}:grades", "school:{schoolId}:settings"],
    keyFields: ["classId", "examComponentId", "subjectId", "periodId"],
    maxBytes: 512 * 1024,
  },
  {
    route: "GET /api/schools/:schoolId/gradebook/component-grades",
    mode: "cache",
    ttlSeconds: 60,
    scope: "tenant",
    tags: ["school:{schoolId}:grades", "school:{schoolId}:settings"],
    keyFields: ["classId", "examComponentId", "subjectId"],
    maxBytes: 512 * 1024,
  },
  {
    // Review queue: short SWR, facets/totals included in the key.
    route: "GET /api/schools/:schoolId/grades/pending",
    mode: "swr",
    ttlSeconds: 120,
    staleSeconds: 15,
    scope: "tenant",
    tags: ["school:{schoolId}:grades", "school:{schoolId}:people"],
    keyFields: [
      "page",
      "limit",
      "compact",
      "withTotals",
      "withFacets",
      "teacherId",
      "classId",
    ],
    maxBytes: 512 * 1024,
  },
  {
    // Teacher's own submission list: personal scope.
    route: "GET /api/schools/:schoolId/grades/my-submissions",
    mode: "swr",
    ttlSeconds: 60,
    staleSeconds: 30,
    scope: "user",
    tags: [
      "school:{schoolId}:grades",
      "school:{schoolId}:people",
      "school:{schoolId}:calendar",
    ],
    keyFields: ["page", "limit", "status"],
    maxBytes: 512 * 1024,
  },
  {
    // Exam hub classrooms (membership and submission status).
    route: "GET /api/exams/:id/teacher-classrooms",
    mode: "cache",
    ttlSeconds: 60,
    scope: "tenant",
    tags: ["school:{schoolId}:people", "school:{schoolId}:grades"],
    keyFields: [],
    maxBytes: 256 * 1024,
  },
];
