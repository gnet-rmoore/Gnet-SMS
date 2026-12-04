/**
 * Thin HTTP client to Academic (divisions + grade levels) for fee eligibility.
 */
const ACADEMIC_URL =
  process.env.ACADEMIC_URL || process.env.MONOLITH_URL || "http://localhost:3015";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function internalHeaders() {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  return headers;
}

export type AcademicGradeLevel = {
  id: string;
  name: string;
  schoolId: string;
  divisionId?: string | null;
};

export type AcademicDivision = {
  id: string;
  name: string;
  schoolId: string;
  code?: string | null;
  sortOrder?: number;
};

export type AcademicCalendarPeriod = {
  id: string;
  label: string;
  periodNumber: number;
  orderIndex: number;
  calendarPatternId: string;
  schoolYearKey: string;
};

export type AcademicPeriodRef = Omit<AcademicCalendarPeriod, "schoolYearKey"> & {
  schoolId: string;
  schoolYearKey: string | null;
};

export async function getAcademicCalendarPeriods(
  schoolId: string,
  schoolYearKey: string
): Promise<AcademicCalendarPeriod[]> {
  const res = await fetch(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/academic-years/${encodeURIComponent(schoolYearKey)}/calendar-periods`,
    { headers: internalHeaders() }
  );
  if (!res.ok) {
    throw new Error(`Academic calendar-period lookup failed: ${res.status} ${await res.text()}`);
  }
  const payload: unknown = await res.json();
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { periods?: unknown }).periods)
  ) {
    throw new Error("Academic calendar-period response was invalid");
  }
  const data = payload as { periods: AcademicCalendarPeriod[] };
  return data.periods;
}

export async function getAcademicPeriodInternal(
  schoolId: string,
  periodId: string
): Promise<AcademicPeriodRef> {
  const res = await fetch(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/periods/${encodeURIComponent(periodId)}`,
    { headers: internalHeaders() }
  );
  if (!res.ok) {
    throw Object.assign(
      new Error(`Academic period lookup failed: ${res.status} ${await res.text()}`),
      { status: res.status === 404 ? 404 : 502, code: "ACADEMIC_PERIOD_LOOKUP_FAILED" }
    );
  }
  return res.json();
}

export async function getGradeLevel(
  schoolId: string,
  gradeLevelId: string
): Promise<AcademicGradeLevel | null> {
  try {
    const res = await fetch(
      `${ACADEMIC_URL}/api/internal/schools/${schoolId}/grade-levels/${gradeLevelId}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function listGradeLevels(schoolId: string): Promise<AcademicGradeLevel[]> {
  try {
    const res = await fetch(
      `${ACADEMIC_URL}/api/internal/schools/${schoolId}/grade-levels`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return [];
    const rows = await res.json();
    if (Array.isArray(rows)) return rows;
    return rows && Array.isArray(rows.items) ? rows.items : [];
  } catch {
    return [];
  }
}

export async function getDivision(
  schoolId: string,
  divisionId: string
): Promise<AcademicDivision | null> {
  try {
    const res = await fetch(
      `${ACADEMIC_URL}/api/internal/schools/${schoolId}/divisions/${divisionId}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function listDivisions(schoolId: string): Promise<AcademicDivision[]> {
  try {
    const res = await fetch(
      `${ACADEMIC_URL}/api/internal/schools/${schoolId}/divisions`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return [];
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** Grade level IDs belonging to a division. */
export async function gradeLevelIdsForDivision(
  schoolId: string,
  divisionId: string
): Promise<string[]> {
  const grades = await listGradeLevels(schoolId);
  return grades.filter((g) => g.divisionId === divisionId).map((g) => g.id);
}
