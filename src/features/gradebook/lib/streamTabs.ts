/**
 * When should the gradebook show the Arts/Science tabs?
 *
 * The school enabling streams is not enough: a subject that is open to every
 * student ("All students", or no stored assignment) has no stream split, so it
 * must render one table with the whole class. Only an Arts-only or Science-only
 * subject is scoped to a stream and gets the tabs.
 */
export function isStreamScopedGradebook(input: {
  /** The school has Arts/Science streams enabled. */
  streamEnforcement?: boolean;
  /** Effective subject scope for this class-subject pair: ALL | ARTS | SCIENCE. */
  subjectStreamScope?: string | null;
  /** False when there is no assignment, streams are off, or the class opted out. */
  subjectStreamScopeApplies?: boolean;
  /** Explicit exception: the subject keeps its label but includes everyone. */
  subjectStreamException?: boolean;
}): boolean {
  if (!input.streamEnforcement || !input.subjectStreamScopeApplies) return false;
  if (input.subjectStreamException) return false;
  const scope = String(input.subjectStreamScope ?? "").trim().toUpperCase();
  return scope === "ARTS" || scope === "SCIENCE";
}
