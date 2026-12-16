/**
 * Subject stream eligibility - Academic copy.
 * Must stay behaviorally identical to src/lib/studentStreams.ts
 * (the SPA copy); tests/stream-scope-resolution.test.ts asserts parity.
 *
 * The subject default only seeds the UI. The stored class-subject assignment
 * is the enforced rule, and no assignment means ALL.
 */

export const SUBJECT_STREAM_SCOPES = ["ALL", "ARTS", "SCIENCE"] as const;
export type SubjectStreamScope = (typeof SUBJECT_STREAM_SCOPES)[number];

function normalizeStream(value: unknown): "ARTS" | "SCIENCE" | null {
  const key = String(value ?? "").trim().toUpperCase();
  if (key === "ART" || key === "ARTS") return "ARTS";
  if (key === "SCI" || key === "SCIENCE" || key === "SCIENCES") return "SCIENCE";
  return null;
}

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
  assignmentScope?: unknown;
  /** SubjectClassStreamScope.allowAllStudents (rare exception). */
  allowAllStudents?: unknown;
  classroomStream?: unknown;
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
  const classStream = normalizeStream(input.classroomStream);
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

export function suggestAssignmentScope(input: {
  subjectDefault?: unknown;
  offeringScope?: unknown;
  classroomStream?: unknown;
}): { scope: SubjectStreamScope; needsReview: boolean } {
  const classStream = normalizeStream(input.classroomStream);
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
  return normalizeStream(studentStream) === resolved.allowedStreams;
}

/**
 * Should this learner see the subject on a Grade Sheet or Report Card?
 *
 * Stream-scoped subjects belong to their stream only. The class-subject
 * exception (allowAllStudents) keeps the subject for everyone. A learner
 * without an assigned stream keeps every subject: a missing stream must never
 * hide marks from their documents.
 */
export function keepsSubjectForStream(
  resolved: Pick<ResolvedSubjectScope, "applies" | "allowedStreams" | "exception">,
  studentStream: unknown
): boolean {
  if (!resolved.applies || resolved.allowedStreams === "BOTH" || resolved.exception) {
    return true;
  }
  if (!normalizeStream(studentStream)) return true;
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
): "ARTS" | "SCIENCE" | null {
  if (!resolved.applies) return null;
  return resolved.allowedStreams === "BOTH" ? null : resolved.allowedStreams;
}
