const CLASSROOM_URL =
  process.env.CLASSROOM_URL || process.env.MONOLITH_URL || "http://localhost:3014";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

export async function listClassroomStudentIds(classroomId: string): Promise<string[]> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  const response = await fetch(
    `${CLASSROOM_URL}/api/internal/classrooms/${encodeURIComponent(classroomId)}/members?role=STUDENT`,
    { headers }
  );
  if (!response.ok) {
    throw new Error(
      `Classroom membership lookup failed: ${response.status} ${await response.text()}`
    );
  }
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error("Classroom membership response was invalid");
  return rows
    .filter(
      (row): row is { userId: string; role: string } =>
        Boolean(row) &&
        typeof row === "object" &&
        (row as { role?: unknown }).role === "STUDENT" &&
        typeof (row as { userId?: unknown }).userId === "string"
    )
    .map((row) => row.userId);
}
