/**
 * Student academic streams (Arts / Science).
 * Mirrors src/lib/studentStreams.ts for the identity service.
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

/**
 * Validate a stream value for a user being created/updated.
 * Throws an HttpError-shaped error with a stable `code`.
 */
export function assertStudentStream(input: {
  role: string;
  rawStream: unknown;
  enforcement: boolean;
}): StudentStream | null {
  const { role, rawStream, enforcement } = input;
  if (rawStream === undefined) return null;

  const isBlank = rawStream === null || String(rawStream).trim() === "";
  const stream = normalizeStudentStream(rawStream);

  if (role !== "STUDENT") {
    if (!isBlank) {
      throw Object.assign(new Error("Stream is only available for students"), {
        status: 400,
        code: "STREAM_NOT_FOR_ROLE",
      });
    }
    return null;
  }

  if (!isBlank && !stream) {
    throw Object.assign(new Error("Stream must be Arts or Science"), {
      status: 400,
      code: "STREAM_INVALID",
    });
  }
  if (enforcement && !stream) {
    throw Object.assign(new Error("Streams are enabled. Choose Arts or Science."), {
      status: 400,
      code: "STREAM_REQUIRED",
    });
  }
  return stream;
}
