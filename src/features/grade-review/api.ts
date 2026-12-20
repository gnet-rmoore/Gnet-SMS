import { api } from "../../services/api";
import type { ReportEnvelope, ReportFilters } from "./reports/reportTypes";
import type {
  DuplicateDeleteResult,
  DuplicateRestoreResult,
  DuplicatesResponse,
  ScoreAppeal,
} from "./types";

function reportQuery(filters: ReportFilters & { section?: string }): string {
  const q = new URLSearchParams();
  if (filters.section) q.set("section", filters.section);
  q.set("scopeType", filters.scopeType);
  if (filters.periodId) q.set("periodId", filters.periodId);
  if (filters.examComponentId) q.set("examComponentId", filters.examComponentId);
  if (filters.classId) q.set("classId", filters.classId);
  if (filters.gradeLevelId) q.set("gradeLevelId", filters.gradeLevelId);
  if (filters.divisionId) q.set("divisionId", filters.divisionId);
  if (filters.subjectId) q.set("subjectId", filters.subjectId);
  if (filters.teacherId) q.set("teacherId", filters.teacherId);
  if (filters.minSubjects != null) q.set("minSubjects", String(filters.minSubjects));
  if (filters.attendanceMin != null) q.set("attendanceMin", String(filters.attendanceMin));
  if (filters.stream) q.set("stream", filters.stream);
  if (filters.gender) q.set("gender", filters.gender);
  if (filters.statusMode) q.set("statusMode", filters.statusMode);
  if (filters.auditFilter) q.set("auditFilter", filters.auditFilter);
  if (filters.topN) q.set("topN", String(filters.topN));
  if (filters.page) q.set("page", String(filters.page));
  if (filters.pageSize) q.set("pageSize", String(filters.pageSize));
  return q.toString();
}

export type RecordsQuery = {
  status?: string;
  teacherId?: string | null;
  classId?: string | null;
  subjectId?: string | null;
  periodId?: string | null;
  examComponentId?: string | null;
  examId?: string | null;
  studentId?: string | null;
  submissionBatchId?: string | null;
  schoolYearId?: string | null;
  released?: "0" | "1" | null;
  q?: string | null;
  from?: string | null;
  to?: string | null;
  unbatched?: "0" | "1" | null;
  groupBy?: "record" | "batch" | null;
  page?: number;
  limit?: number;
};

export type ChangeRequestQuery = {
  view?: "mine" | "awaiting" | "history";
  status?: string;
  page?: number;
  limit?: number;
};

export type DuplicatesQuery = {
  page?: number;
  limit?: number;
  q?: string;
  classId?: string;
  subjectId?: string;
  teacherId?: string;
  periodId?: string;
  schoolYearId?: string;
  includeDeleted?: "0" | "1";
  onlyUnresolved?: "0" | "1";
  includeSummary?: "0" | "1";
  includeFacets?: "0" | "1";
};

function duplicatesQuery(opts?: DuplicatesQuery): string {
  const q = new URLSearchParams();
  if (!opts) return "";
  for (const key of [
    "q",
    "classId",
    "subjectId",
    "teacherId",
    "periodId",
    "schoolYearId",
    "includeDeleted",
    "onlyUnresolved",
    "includeSummary",
    "includeFacets",
  ] as const) {
    const value = opts[key];
    if (value != null && value !== "") q.set(key, String(value));
  }
  if (opts.page) q.set("page", String(opts.page));
  if (opts.limit) q.set("limit", String(opts.limit));
  return q.toString();
}

function recordsQuery(opts?: RecordsQuery): string {
  const q = new URLSearchParams();
  if (!opts) return "";
  for (const key of [
    "status",
    "teacherId",
    "classId",
    "subjectId",
    "periodId",
    "examComponentId",
    "examId",
    "studentId",
    "submissionBatchId",
    "schoolYearId",
    "released",
    "q",
    "from",
    "to",
    "unbatched",
    "groupBy",
  ] as const) {
    const value = opts[key];
    if (value != null && value !== "") q.set(key, String(value));
  }
  if (opts.page) q.set("page", String(opts.page));
  if (opts.limit) q.set("limit", String(opts.limit));
  return q.toString();
}

function requestQuery(opts?: ChangeRequestQuery): string {
  const q = new URLSearchParams();
  if (opts?.view) q.set("view", opts.view);
  if (opts?.status) q.set("status", opts.status);
  if (opts?.page) q.set("page", String(opts.page));
  if (opts?.limit) q.set("limit", String(opts.limit));
  return q.toString();
}

export const gradeReviewApi = {
  fetchPending: (
    schoolId: string,
    opts?: {
      page?: number;
      limit?: number;
      compact?: boolean;
      withTotals?: boolean;
      withFacets?: boolean;
      teacherId?: string | null;
      classId?: string | null;
    }
  ) => {
    const q = new URLSearchParams();
    if (opts?.page) q.set("page", String(opts.page));
    if (opts?.limit) q.set("limit", String(opts.limit));
    if (opts?.compact) q.set("compact", "1");
    if (opts?.withTotals) q.set("withTotals", "1");
    if (opts?.withFacets) q.set("withFacets", "1");
    if (opts?.teacherId) q.set("teacherId", opts.teacherId);
    if (opts?.classId) q.set("classId", opts.classId);
    const qs = q.toString();
    return api.get(
      `/api/schools/${schoolId}/grades/pending${qs ? `?${qs}` : ""}`
    );
  },

  fetchMySubmissions: (
    schoolId: string,
    opts?: { page?: number; limit?: number; status?: string }
  ) => {
    const q = new URLSearchParams();
    if (opts?.page) q.set("page", String(opts.page));
    if (opts?.limit) q.set("limit", String(opts.limit));
    if (opts?.status) q.set("status", opts.status);
    const qs = q.toString();
    return api.get(
      `/api/schools/${schoolId}/grades/my-submissions${qs ? `?${qs}` : ""}`
    );
  },

  reviewEntry: (
    id: string,
    data: { status: "ACCEPTED" | "REJECTED"; feedback?: string; isLocked?: boolean }
  ) => api.patch(`/api/grade-entries/${id}`, data),

  reviewBatch: (
    schoolId: string,
    data: { ids: string[]; status: "ACCEPTED" | "REJECTED"; feedback?: string }
  ) => api.post(`/api/schools/${schoolId}/grades/review-batch`, data),

  reopenEntry: (id: string, data?: { reason?: string }) =>
    api.post(`/api/grade-entries/${id}/reopen`, data || {}),

  /** Every submitted / approved / rejected record (staff view). */
  fetchRecords: (schoolId: string, opts?: RecordsQuery) => {
    const qs = recordsQuery(opts);
    return api.get(`/api/schools/${schoolId}/grade-records${qs ? `?${qs}` : ""}`);
  },

  /** Return / un-approve approved grades. Resolved server-side when a filter is sent (C4). */
  createChangeRequest: (
    schoolId: string,
    body: {
      action: "RETURN" | "REJECT_APPROVED";
      reason: string;
      items?: Array<{ gradeEntryId: string }>;
      filter?: Omit<RecordsQuery, "page" | "limit" | "groupBy">;
      submissionBatchIds?: string[];
      groupKey?: string;
    }
  ) => api.post(`/api/schools/${schoolId}/grade-change-requests`, body),

  fetchChangeRequests: (schoolId: string, opts?: ChangeRequestQuery) => {
    const qs = requestQuery(opts);
    return api.get(
      `/api/schools/${schoolId}/grade-change-requests${qs ? `?${qs}` : ""}`
    );
  },

  fetchChangeRequest: (id: string) => api.get(`/api/grade-change-requests/${id}`),

  confirmChangeRequest: (id: string, note?: string) =>
    api.post(`/api/grade-change-requests/${id}/confirm`, note ? { note } : {}),

  declineChangeRequest: (id: string, note?: string) =>
    api.post(`/api/grade-change-requests/${id}/decline`, note ? { note } : {}),

  cancelChangeRequest: (id: string) =>
    api.post(`/api/grade-change-requests/${id}/cancel`, {}),

  /** Direct audited edit of an approved score (never unlocks, D1). */
  overrideScore: (id: string, data: { score: number; reason: string }) =>
    api.post(`/api/grade-entries/${id}/override-score`, data),

  fetchReportSection: (
    schoolId: string,
    filters: ReportFilters,
    section: string
  ) =>
    api.get(
      `/api/schools/${schoolId}/grade-review/reports/${encodeURIComponent(
        section
      )}?${reportQuery(filters)}`
    ) as Promise<ReportEnvelope>,

  fetchReports: (schoolId: string, filters: ReportFilters) =>
    api.get(
      `/api/schools/${schoolId}/grade-review/reports/all?${reportQuery(filters)}`
    ) as Promise<ReportEnvelope>,

  fetchReportClassrooms: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/classrooms`) as Promise<
      Array<{ id: string; name: string; subjectId?: string | null; parentClassroomId?: string | null }>
    >,

  fetchReportDivisions: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/divisions`) as Promise<
      Array<{ id: string; name: string }>
    >,

  fetchReportGradeLevels: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/grade-levels?page=1&pageSize=200`) as Promise<
      any
    >,

  fetchReportTeachers: (schoolId: string) =>
    api.get(`/api/schools/${schoolId}/staff`) as Promise<
      Array<{ id: string; name?: string | null; role?: string | null }>
    >,

  exportReportsUrl: (schoolId: string, filters: ReportFilters & { section?: string }) =>
    `/api/schools/${schoolId}/grade-review/reports/export?${reportQuery(filters)}`,

  exportReportsCsv: (schoolId: string, filters: ReportFilters & { section?: string }) =>
    api.get(
      `/api/schools/${schoolId}/grade-review/reports/export?${reportQuery(filters)}`
    ) as Promise<string>,

  /** Gradebook duplicates: groups of copies of the same class/subject/assessment. */
  fetchDuplicates: (schoolId: string, opts?: DuplicatesQuery) => {
    const qs = duplicatesQuery(opts);
    return api.get(
      `/api/schools/${schoolId}/grade-review/duplicates${qs ? `?${qs}` : ""}`
    ) as Promise<DuplicatesResponse>;
  },

  deleteDuplicateGradebook: (schoolId: string, batchId: string, reason: string) =>
    api.post(
      `/api/schools/${schoolId}/grade-review/duplicates/batches/${batchId}/delete`,
      { reason }
    ) as Promise<DuplicateDeleteResult>,

  restoreDuplicateGradebook: (schoolId: string, archiveId: string, note?: string) =>
    api.post(
      `/api/schools/${schoolId}/grade-review/duplicates/archives/${archiveId}/restore`,
      note ? { note } : {}
    ) as Promise<DuplicateRestoreResult>,

  // F-03: score appeals filed by students.
  fetchScoreAppeals: (schoolId: string, status?: string) =>
    api.get(
      `/api/schools/${schoolId}/exam-score-appeals${
        status ? `?status=${encodeURIComponent(status)}` : ""
      }`
    ) as Promise<ScoreAppeal[]>,

  decideScoreAppeal: (
    schoolId: string,
    id: string,
    body: { decision: "ACCEPT" | "REJECT"; note?: string; rescore?: boolean }
  ) =>
    api.post(`/api/schools/${schoolId}/exam-score-appeals/${id}/decision`, body) as Promise<{
      appeal: ScoreAppeal;
      rescore: unknown;
      rescoreError: { code: string; message: string } | null;
    }>,
};
