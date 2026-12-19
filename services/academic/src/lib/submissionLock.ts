/**
 * Advisory-lock keys for gradebook writes.
 *
 * Kept pure so the "one lock per gradebook" invariant can be tested without a
 * database. Lock keys are hashed by Postgres (`hashtextextended`), so they only
 * need to be stable and unique per scope - not short.
 */

/**
 * Key for one gradebook submission scope.
 *
 * It is deliberately coarse - one lock per school + class - because the same
 * gradebook can be reached through paths that know different subsets of
 * exam / exam-component / subject ids (and different teachers). Over-
 * serializing concurrent submissions is harmless; missing one is a duplicate
 * gradebook. The transaction under this lock is short.
 */
export function submissionLockKey(input: {
  schoolId: string;
  classId: string;
}): string {
  return ["grade-submission", input.schoolId, input.classId].join(":");
}
