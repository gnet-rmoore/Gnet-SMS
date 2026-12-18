/**
 * Report filters <-> URL.
 *
 * Pure so the Reports tab can keep every filter in the query string (share,
 * bookmark, reload, Back) and so the mapping is unit-testable without React.
 */
import type { ReportFilters } from "../reportTypes";

export const DEFAULT_REPORT_FILTERS: ReportFilters = {
  scopeType: "PERIOD",
  // Review-time reporting: include submitted marks still awaiting a decision.
  statusMode: "PROVISIONAL",
  topN: 10,
  page: 1,
  pageSize: 25,
};

const FILTER_KEYS = [
  "schoolYearId",
  "scopeType",
  "periodId",
  "examComponentId",
  "classId",
  "gradeLevelId",
  "divisionId",
  "subjectId",
  "teacherId",
  "minSubjects",
  "attendanceMin",
  "stream",
  "gender",
  "statusMode",
  "auditFilter",
  "includeInactive",
  "topN",
  "page",
  "pageSize",
] as const;

type FilterKey = (typeof FILTER_KEYS)[number];

function text(params: URLSearchParams, key: string): string | null {
  const raw = String(params.get(key) ?? "").trim();
  return raw ? raw : null;
}

function intIn(params: URLSearchParams, key: string, fallback: number, min: number, max: number) {
  const rawParam = params.get(key);
  if (rawParam == null || rawParam === "") return fallback;
  const raw = Number(rawParam);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function optionalIntIn(params: URLSearchParams, key: string, min: number, max: number) {
  const rawParam = params.get(key);
  if (rawParam == null || rawParam === "") return null;
  const raw = Number(rawParam);
  if (!Number.isFinite(raw)) return null;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

export function parseReportFilters(params: URLSearchParams): ReportFilters {
  const scopeRaw = String(params.get("scopeType") || "").toUpperCase();
  const scopeType =
    scopeRaw === "YEAR" || scopeRaw === "COMPONENT" ? scopeRaw : "PERIOD";
  const statusRaw = String(params.get("statusMode") || "").toUpperCase();
  const stream = String(params.get("stream") || "").toUpperCase();
  const gender = String(params.get("gender") || "").toUpperCase();
  return {
    schoolYearId: text(params, "schoolYearId"),
    scopeType,
    periodId: text(params, "periodId"),
    examComponentId: text(params, "examComponentId"),
    classId: text(params, "classId"),
    gradeLevelId: text(params, "gradeLevelId"),
    divisionId: text(params, "divisionId"),
    subjectId: text(params, "subjectId"),
    teacherId: text(params, "teacherId"),
    minSubjects: optionalIntIn(params, "minSubjects", 1, 10),
    attendanceMin: optionalIntIn(params, "attendanceMin", 0, 100),
    stream: stream === "ARTS" || stream === "SCIENCE" ? stream : null,
    gender: gender === "MALE" || gender === "FEMALE" ? gender : null,
    statusMode: statusRaw === "OFFICIAL" ? "OFFICIAL" : "PROVISIONAL",
    auditFilter: text(params, "auditFilter"),
    includeInactive: params.get("includeInactive") === "1",
    topN: intIn(params, "topN", DEFAULT_REPORT_FILTERS.topN!, 1, 50),
    page: intIn(params, "page", 1, 1, 1_000_000),
    pageSize: intIn(params, "pageSize", 25, 1, 100),
  };
}

/** Replace only the report keys, keeping everything else in the query. */
export function writeReportFilters(
  params: URLSearchParams,
  filters: ReportFilters
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of FILTER_KEYS) next.delete(key);
  const put = (key: FilterKey, value: string | number | boolean | null | undefined) => {
    if (value == null || value === "" || value === false) return;
    next.set(key, String(value));
  };
  put("schoolYearId", filters.schoolYearId);
  put("scopeType", filters.scopeType);
  put("periodId", filters.periodId);
  put("examComponentId", filters.examComponentId);
  put("classId", filters.classId);
  put("gradeLevelId", filters.gradeLevelId);
  put("divisionId", filters.divisionId);
  put("subjectId", filters.subjectId);
  put("teacherId", filters.teacherId);
  put("minSubjects", filters.minSubjects);
  put("attendanceMin", filters.attendanceMin);
  put("stream", filters.stream);
  put("gender", filters.gender);
  put("statusMode", filters.statusMode);
  put("auditFilter", filters.auditFilter);
  put("includeInactive", filters.includeInactive ? "1" : null);
  put("topN", filters.topN);
  put("page", filters.page);
  put("pageSize", filters.pageSize);
  return next;
}

/** One removable chip per filter that differs from its default. */
export function activeReportFilterChips(
  filters: ReportFilters
): Array<{ key: keyof ReportFilters; value: string }> {
  const chips: Array<{ key: keyof ReportFilters; value: string }> = [];
  const ids: Array<keyof ReportFilters> = [
    "schoolYearId",
    "periodId",
    "examComponentId",
    "classId",
    "gradeLevelId",
    "divisionId",
    "subjectId",
    "stream",
    "gender",
    "auditFilter",
  ];
  for (const key of ids) {
    const value = filters[key];
    if (value == null || value === "") continue;
    chips.push({ key, value: String(value) });
  }
  if (filters.statusMode === "OFFICIAL") chips.push({ key: "statusMode", value: "OFFICIAL" });
  if (filters.includeInactive) chips.push({ key: "includeInactive", value: "1" });
  return chips;
}

/** Reset one filter to its default (used by the chip × and Reset all). */
export function clearReportFilter(
  filters: ReportFilters,
  key: keyof ReportFilters
): ReportFilters {
  const next: ReportFilters = { ...filters, page: 1 };
  if (key === "statusMode") next.statusMode = "PROVISIONAL";
  else if (key === "includeInactive") next.includeInactive = false;
  else if (key === "scopeType") next.scopeType = "PERIOD";
  else (next as Record<string, unknown>)[key] = null;
  if (key === "scopeType" || key === "periodId") next.examComponentId = null;
  return next;
}

export function resetReportFilters(): ReportFilters {
  // Full shape (nulls included), so callers can compare keys reliably.
  return parseReportFilters(new URLSearchParams());
}
