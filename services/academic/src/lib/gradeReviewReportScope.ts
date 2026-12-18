/**
 * Normalized query scope for Grade Review reports.
 *
 * Parsing is deliberately strict about enums but tolerant about missing
 * values: the service resolves defaults (active year, current period) and
 * rejects a period/component that belongs to another school.
 */

export type ReportScopeType = "YEAR" | "PERIOD" | "COMPONENT";
export type ReportStatusMode = "OFFICIAL" | "PROVISIONAL";

export type ReportScopeInput = {
  schoolYearId: string | null;
  scopeType: ReportScopeType;
  periodId: string | null;
  examComponentId: string | null;
  classId: string | null;
  gradeLevelId: string | null;
  divisionId: string | null;
  /** One subject only (subject id); null = every subject. */
  subjectId: string | null;
  /** One teacher only (user id); null = every teacher. */
  teacherId: string | null;
  /** Qualification minimum for honor/performance lists (null = 3, or 1 for one subject). */
  minSubjects: number | null;
  /** Attendance minimum for promotion criteria (null = 95). */
  attendanceMin: number | null;
  stream: "ARTS" | "SCIENCE" | null;
  gender: "MALE" | "FEMALE" | null;
  statusMode: ReportStatusMode;
  includeInactive: boolean;
  auditFilter: string | null;
  topN: number;
  page: number;
  pageSize: number;
};

function text(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  return raw ? raw : null;
}

function upper(value: unknown): string | null {
  const raw = text(value);
  return raw ? raw.toUpperCase() : null;
}

export function parseReportScopeQuery(query: Record<string, unknown>): ReportScopeInput {
  const allowed = new Set([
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
    "includeInactive",
    "auditFilter",
    "topN",
    "page",
    "pageSize",
    "section",
    "format",
  ]);
  const unknown = Object.keys(query).filter((key) => !allowed.has(key));
  if (unknown.length) {
    throw Object.assign(new Error(`Unknown report filter(s): ${unknown.join(", ")}`), {
      status: 400,
      code: "INVALID_SCOPE",
    });
  }
  const scopeTypeRaw = upper(query.scopeType) || "PERIOD";
  if (!["YEAR", "PERIOD", "COMPONENT"].includes(scopeTypeRaw)) {
    throw Object.assign(new Error("scopeType must be YEAR, PERIOD or COMPONENT"), {
      status: 400,
      code: "INVALID_SCOPE",
    });
  }
  const streamRaw = upper(query.stream);
  if (streamRaw && streamRaw !== "ARTS" && streamRaw !== "SCIENCE") {
    throw Object.assign(new Error("stream must be ARTS or SCIENCE"), {
      status: 400,
      code: "INVALID_SCOPE",
    });
  }
  const genderRaw = upper(query.gender);
  if (genderRaw && genderRaw !== "MALE" && genderRaw !== "FEMALE") {
    throw Object.assign(new Error("gender must be MALE or FEMALE"), {
      status: 400,
      code: "INVALID_SCOPE",
    });
  }
  const statusModeRaw = upper(query.statusMode) || "OFFICIAL";
  if (statusModeRaw !== "OFFICIAL" && statusModeRaw !== "PROVISIONAL") {
    throw Object.assign(new Error("statusMode must be OFFICIAL or PROVISIONAL"), {
      status: 400,
      code: "INVALID_SCOPE",
    });
  }

  const topN = Math.min(50, Math.max(1, Number(query.topN) || 10));
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
  const optionalInt = (value: unknown, min: number, max: number): number | null => {
    if (value == null || String(value).trim() === "") return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.min(max, Math.max(min, Math.round(number)));
  };

  return {
    schoolYearId: text(query.schoolYearId),
    scopeType: scopeTypeRaw as ReportScopeType,
    periodId: text(query.periodId),
    examComponentId: text(query.examComponentId),
    classId: text(query.classId),
    gradeLevelId: text(query.gradeLevelId),
    divisionId: text(query.divisionId),
    subjectId: text(query.subjectId),
    teacherId: text(query.teacherId),
    minSubjects: optionalInt(query.minSubjects, 1, 10),
    attendanceMin: optionalInt(query.attendanceMin, 0, 100),
    stream: (streamRaw as "ARTS" | "SCIENCE" | null) ?? null,
    gender: (genderRaw as "MALE" | "FEMALE" | null) ?? null,
    statusMode: statusModeRaw,
    includeInactive: String(query.includeInactive ?? "0") === "1",
    auditFilter: upper(query.auditFilter),
    topN,
    page,
    pageSize,
  };
}

export function reportScopeKey(scope: ReportScopeInput): string {
  return JSON.stringify({
    schoolYearId: scope.schoolYearId,
    scopeType: scope.scopeType,
    periodId: scope.periodId,
    examComponentId: scope.examComponentId,
    classId: scope.classId,
    gradeLevelId: scope.gradeLevelId,
    divisionId: scope.divisionId,
    subjectId: scope.subjectId,
    teacherId: scope.teacherId,
    minSubjects: scope.minSubjects,
    attendanceMin: scope.attendanceMin,
    stream: scope.stream,
    gender: scope.gender,
    statusMode: scope.statusMode,
    includeInactive: scope.includeInactive,
    topN: scope.topN,
  });
}
