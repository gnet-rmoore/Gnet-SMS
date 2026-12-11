/**
 * Which stream track applies to one gradebook row.
 *
 * A subject assigned to "All students" is neither Arts nor Science, even when
 * the class contains students from both streams. Those rows must use the
 * Default structure. Only an Arts- or Science-scoped subject selects a track.
 */
export function structureStreamForRow(input: {
  /** True only when the class-subject scope is ARTS or SCIENCE. */
  streamScoped: boolean;
  /** The student's own stream (ARTS | SCIENCE | null). */
  studentStream?: string | null;
}): "ARTS" | "SCIENCE" | null {
  if (!input.streamScoped) return null;
  const stream = String(input.studentStream || "").trim().toUpperCase();
  return stream === "ARTS" || stream === "SCIENCE" ? stream : null;
}
