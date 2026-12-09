/**
 * Student academic streams (Arts / Science).
 *
 * Pure helpers shared by the SPA and testable in Node. The server keeps
 * ownership of the stored value; these helpers only normalize and resolve it.
 */

export const STUDENT_STREAMS = ["ARTS", "SCIENCE"] as const;
export type StudentStream = (typeof STUDENT_STREAMS)[number];

export const STUDENT_STREAM_LABELS: Record<StudentStream, string> = {
  ARTS: "Arts",
  SCIENCE: "Science",
};

export function normalizeStudentStream(value: unknown): StudentStream | null {
  const key = String(value ?? "").trim().toUpperCase();
  if (!key) return null;
  if (key === "ART" || key === "ARTS") return "ARTS";
  if (key === "SCI" || key === "SCIENCE" || key === "SCIENCES") return "SCIENCE";
  return null;
}

export function isStudentStream(value: unknown): value is StudentStream {
  return value === "ARTS" || value === "SCIENCE";
}

export function studentStreamLabel(value: unknown): string {
  const stream = normalizeStudentStream(value);
  return stream ? STUDENT_STREAM_LABELS[stream] : "Not specified";
}

/**
 * Stream of an admission application. Prefers the first-class column and
 * falls back to the JSON notes used by legacy rows.
 */
export function admissionStream(app: {
  stream?: unknown;
  notes?: unknown;
} | null | undefined): StudentStream | null {
  const direct = normalizeStudentStream(app?.stream);
  if (direct) return direct;
  try {
    const notes =
      typeof app?.notes === "string" ? JSON.parse(app.notes) : app?.notes;
    return normalizeStudentStream(
      notes && typeof notes === "object"
        ? (notes as Record<string, unknown>).stream
        : null
    );
  } catch {
    return null;
  }
}

/**
 * Subject availability rule (`Subject.streamScope`): ALL, ARTS, or SCIENCE.
 * Invalid scopes are treated as unavailable rather than guessing.
 */
export function isSubjectAvailableToStream(scope: unknown, stream: unknown): boolean {
  const normalizedScope = String(scope ?? "ALL").trim().toUpperCase();
  if (normalizedScope === "ALL") return true;
  const normalizedStream = normalizeStudentStream(stream);
  if (!normalizedStream) return false;
  return normalizedScope === normalizedStream;
}

/**
 * Resolve which stream a gradebook/download should use.
 *
 * Priority: explicit room stream -> explicit query stream -> student stream.
 * When enforcement is off, no stream is applied (legacy behavior).
 */
export function resolveGradebookStream(input: {
  enforcement: boolean;
  studentStream?: unknown;
  queryStream?: unknown;
  roomStream?: unknown;
}): { stream: StudentStream | null; error?: string } {
  if (!input.enforcement) return { stream: null };

  const room = normalizeStudentStream(input.roomStream);
  const query = normalizeStudentStream(input.queryStream);
  const student = normalizeStudentStream(input.studentStream);

  if (input.roomStream && !room) return { stream: null, error: "Invalid classroom stream" };
  if (input.queryStream && !query) return { stream: null, error: "Invalid stream filter" };
  if (input.studentStream && !student) {
    return { stream: null, error: "Invalid student stream" };
  }

  if (room && query && room !== query) {
    return { stream: null, error: "Stream does not match this classroom" };
  }
  if (room && student && room !== student) {
    return { stream: null, error: "Student is not in this classroom's stream" };
  }
  if (query && student && query !== student) {
    return { stream: null, error: "Student is not in the selected stream" };
  }

  const stream = room || query || student || null;
  if (!stream) {
    return { stream: null, error: "Assign a stream before using the gradebook" };
  }
  return { stream };
}
