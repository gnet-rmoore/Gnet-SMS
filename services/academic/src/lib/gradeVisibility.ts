/**
 * Family-facing grade visibility.
 *
 * A grade is visible to a student/parent only when it has been approved AND an
 * active release covers its scope. One resolver is used by the grades API,
 * transcripts, report cards and document verification.
 */

export type GradeScopeReleaseLike = {
  scopeType: string;
  scopeId: string;
  schoolId?: string | null;
  classId?: string | null;
  subjectId?: string | null;
  studentId?: string | null;
  excludedStudentIds?: string[] | null;
  status?: string | null;
};

export type GradeVisibilityInput = {
  studentId: string;
  schoolId?: string | null;
  classId?: string | null;
  subjectId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
  periodId?: string | null;
  status?: string | null;
};

/** Statuses that may be shown once released. */
export const FAMILY_VISIBLE_STATUSES = ["ACCEPTED", "RELEASED"] as const;

export function isFamilyVisibleStatus(status: unknown): boolean {
  return (FAMILY_VISIBLE_STATUSES as readonly string[]).includes(
    String(status ?? "").toUpperCase()
  );
}

function optionalMatch(releaseValue: string | null | undefined, gradeValue: string | null | undefined): boolean {
  if (!releaseValue) return true;
  return Boolean(gradeValue) && releaseValue === gradeValue;
}

/** Does one release cover this grade's scope? */
export function releaseCoversGrade(
  release: GradeScopeReleaseLike,
  grade: GradeVisibilityInput
): boolean {
  if (String(release.status ?? "RELEASED").toUpperCase() !== "RELEASED") return false;
  if (release.schoolId && grade.schoolId && release.schoolId !== grade.schoolId) return false;
  if ((release.excludedStudentIds || []).includes(grade.studentId)) return false;
  if (!optionalMatch(release.studentId, grade.studentId)) return false;
  if (!optionalMatch(release.classId, grade.classId)) return false;
  if (!optionalMatch(release.subjectId, grade.subjectId)) return false;
  switch (String(release.scopeType).toUpperCase()) {
    case "EXAM":
      return Boolean(grade.examId) && release.scopeId === grade.examId;
    case "COMPONENT":
      return (
        Boolean(grade.examComponentId) && release.scopeId === grade.examComponentId
      );
    case "PERIOD":
      return Boolean(grade.periodId) && release.scopeId === grade.periodId;
    default:
      return false;
  }
}

/**
 * The single family-visibility rule. Never show DRAFT, SUBMITTED or REJECTED,
 * and never show an accepted grade without an active release.
 */
export function isGradeVisibleToFamily(
  grade: GradeVisibilityInput,
  releases: GradeScopeReleaseLike[]
): boolean {
  if (!isFamilyVisibleStatus(grade.status)) return false;
  return releases.some((release) => releaseCoversGrade(release, grade));
}

/** Filter releases to the active ones (kept explicit for callers/tests). */
export function activeReleases<T extends GradeScopeReleaseLike>(releases: T[]): T[] {
  return releases.filter(
    (release) => String(release.status ?? "RELEASED").toUpperCase() === "RELEASED"
  );
}
