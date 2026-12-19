/**
 * Scope resolution shared by grade-release readiness and release writes.
 *
 * Readiness must evaluate exactly the scopes a release will write: releasing
 * an EXAM also releases its linked ExamComponent by default, so readiness
 * counts component-only marks by default too. Keeping the rule in one pure
 * function is what prevents the two from drifting apart again (G-05).
 */

export type ReleaseScope = { scopeType: string; scopeId: string };

/** Scopes one release request writes for the given primary scope. */
export function resolveReleaseScopes(
  exam: { id: string; examComponentId?: string | null },
  scopeType: string,
  scopeId: string,
  options: { includeComponent?: boolean } = {}
): ReleaseScope[] {
  const scopes: ReleaseScope[] = [{ scopeType, scopeId }];
  if (scopeType === "EXAM" && exam.examComponentId && options.includeComponent !== false) {
    scopes.push({ scopeType: "COMPONENT", scopeId: exam.examComponentId });
  }
  return scopes;
}
