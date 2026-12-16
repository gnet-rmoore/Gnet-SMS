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

/* ---------------------------------------------------------------------------
 * Subject eligibility per class-subject assignment.
 * The subject default only seeds the UI; the stored assignment is the rule.
 * No assignment = ALL, so existing classes never lose a subject.
 * ------------------------------------------------------------------------- */

export const SUBJECT_STREAM_SCOPES = ["ALL", "ARTS", "SCIENCE"] as const;
export type SubjectStreamScope = (typeof SUBJECT_STREAM_SCOPES)[number];

export function normalizeSubjectScope(value: unknown): SubjectStreamScope | null {
  const key = String(value ?? "").trim().toUpperCase();
  if (key === "ALL") return "ALL";
  if (key === "ARTS" || key === "ART") return "ARTS";
  if (key === "SCIENCE" || key === "SCI") return "SCIENCE";
  return null;
}

export type ResolvedSubjectScope = {
  scope: SubjectStreamScope;
  applies: boolean;
  allowedStreams: "BOTH" | "ARTS" | "SCIENCE";
  /** Explicit class-subject exception: keep the label but include everyone. */
  exception: boolean;
  reason:
    | "NO_ASSIGNMENT"
    | "STREAMS_OFF"
    | "CLASS_OPTED_OUT"
    | "ASSIGNED"
    | "CLASS_STREAM_MISMATCH";
};

export function resolveAssignedSubjectScope(input: {
  /** Stored value from SubjectClassStreamScope; null/undefined = no record. */
  assignmentScope?: unknown;
  /** SubjectClassStreamScope.allowAllStudents (rare exception). */
  allowAllStudents?: unknown;
  classroomStream?: unknown;
  /** Classroom.streamPolicy: INHERIT | ON | OFF */
  classroomPolicy?: unknown;
  schoolEnforcement: boolean;
}): ResolvedSubjectScope {
  if (!input.schoolEnforcement) {
    return {
      scope: "ALL",
      applies: false,
      allowedStreams: "BOTH",
      exception: false,
      reason: "STREAMS_OFF",
    };
  }
  if (String(input.classroomPolicy ?? "INHERIT").trim().toUpperCase() === "OFF") {
    return {
      scope: "ALL",
      applies: false,
      allowedStreams: "BOTH",
      exception: false,
      reason: "CLASS_OPTED_OUT",
    };
  }
  const assignment = normalizeSubjectScope(input.assignmentScope);
  if (!assignment) {
    return {
      scope: "ALL",
      applies: false,
      allowedStreams: "BOTH",
      exception: false,
      reason: "NO_ASSIGNMENT",
    };
  }
  if (assignment === "ALL") {
    return {
      scope: "ALL",
      applies: true,
      allowedStreams: "BOTH",
      exception: false,
      reason: "ASSIGNED",
    };
  }
  // Only an explicit Arts/Science assignment can carry the exception.
  const exception = Boolean(input.allowAllStudents);
  const classStream = normalizeStudentStream(input.classroomStream);
  if (classStream && classStream !== assignment) {
    return {
      scope: assignment,
      applies: true,
      allowedStreams: assignment,
      exception,
      reason: "CLASS_STREAM_MISMATCH",
    };
  }
  return {
    scope: assignment,
    applies: true,
    allowedStreams: assignment,
    exception,
    reason: "ASSIGNED",
  };
}

/**
 * Seed for the Quick Assign scope control.
 * - single-stream class → that stream
 * - mixed / no streams → ALL (never lose access by default)
 * - needsReview hints that the subject default disagrees
 */
export function suggestAssignmentScope(input: {
  subjectDefault?: unknown;
  offeringScope?: unknown;
  classroomStream?: unknown;
}): { scope: SubjectStreamScope; needsReview: boolean } {
  const classStream = normalizeStudentStream(input.classroomStream);
  if (classStream) return { scope: classStream, needsReview: false };
  const seed =
    normalizeSubjectScope(input.offeringScope) ??
    normalizeSubjectScope(input.subjectDefault) ??
    "ALL";
  return { scope: "ALL", needsReview: seed !== "ALL" };
}

/** Is a student with this stream eligible under a resolved scope? */
export function isStreamAllowedByScope(
  resolved: Pick<ResolvedSubjectScope, "applies" | "allowedStreams" | "exception">,
  studentStream: unknown
): boolean {
  if (!resolved.applies || resolved.allowedStreams === "BOTH" || resolved.exception) {
    return true;
  }
  return normalizeStudentStream(studentStream) === resolved.allowedStreams;
}

/**
 * Should this learner see the subject on a Grade Sheet or Report Card?
 * (Mirrors the academic service's copy.)
 */
export function keepsSubjectForStream(
  resolved: Pick<ResolvedSubjectScope, "applies" | "allowedStreams" | "exception">,
  studentStream: unknown
): boolean {
  if (!resolved.applies || resolved.allowedStreams === "BOTH" || resolved.exception) {
    return true;
  }
  if (!normalizeStudentStream(studentStream)) return true;
  return isStreamAllowedByScope(resolved, studentStream);
}

/**
 * Should the gradebook split by stream? This is a roster question: an
 * exception keeps the Arts/Science label but includes everyone, so it does
 * not split the roster. Use {@link structureStreamForScope} for the structure.
 */
export function isGradebookStreamScoped(
  resolved: Pick<ResolvedSubjectScope, "applies" | "allowedStreams" | "exception">
): boolean {
  return resolved.applies && resolved.allowedStreams !== "BOTH" && !resolved.exception;
}

/**
 * The stream whose gradebook structure applies to this subject.
 *
 * The all-students exception only widens the roster: the subject still uses
 * the structure of its assigned stream (Arts or Science), never a default or
 * the visiting student's own track.
 */
export function structureStreamForScope(
  resolved: Pick<ResolvedSubjectScope, "applies" | "allowedStreams">
): StudentStream | null {
  if (!resolved.applies) return null;
  return resolved.allowedStreams === "BOTH" ? null : resolved.allowedStreams;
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
