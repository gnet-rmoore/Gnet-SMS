/**
 * Which pre-existing identity an enrollment may reuse (A-06).
 *
 * Applicant input never supplies this: only a verified returning match or a
 * staff direct admission can point enrollment at an existing student.
 */
export function resolveTrustedStudentUserId(input: {
  isReturning: boolean;
  matchedStudentUserId?: string | null;
  studentUserId?: string | null;
  source?: string | null;
}): string | null {
  if (input.isReturning && input.matchedStudentUserId) return input.matchedStudentUserId;
  if (input.studentUserId && (input.isReturning || input.source === "STAFF_DIRECT")) {
    return input.studentUserId;
  }
  return null;
}
