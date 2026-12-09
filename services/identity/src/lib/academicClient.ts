const ACADEMIC_URL = process.env.ACADEMIC_URL || "http://localhost:3015";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function internalHeaders() {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  return headers;
}

/**
 * `GET /api/students/:studentId/grades` lived in the monolith's userController
 * but returns GradeEntry data, which Academic now owns. Identity keeps the
 * client-facing route (frontend path stays identical) and proxies to Academic.
 */
export async function fetchStudentGrades(studentId: string, authHeader?: string) {
  const res = await fetch(`${ACADEMIC_URL}/api/students/${studentId}/grades`, {
    headers: authHeader ? { authorization: authHeader } : undefined,
  });
  if (!res.ok) {
    throw new Error(`Academic service returned ${res.status}`);
  }
  return res.json();
}

/**
 * How many GradeEntry rows exist for a student. Used to require confirmation
 * before changing a student's Arts/Science stream. Returns null when the
 * academic service cannot be reached (the caller fails open).
 */
export async function countStudentGradeEntries(studentId: string): Promise<number | null> {
  try {
    const res = await fetch(
      `${ACADEMIC_URL}/api/internal/students/${studentId}/grade-entry-count`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return Number(data?.count) || 0;
  } catch {
    return null;
  }
}

/** Public apply form — list grade levels without user JWT. */
export async function fetchSchoolGradeLevelsInternal(schoolId: string) {
  const res = await fetch(`${ACADEMIC_URL}/api/internal/schools/${schoolId}/grade-levels`, {
    headers: internalHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Academic grade-levels returned ${res.status}`);
  }
  return res.json();
}
