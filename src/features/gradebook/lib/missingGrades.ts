/**
 * A Gradebook score is "missing" when nothing was really entered:
 * null, undefined, an empty string, or a zero (schools use 0 for ungraded).
 */
export function isMissingGrade(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  const text = String(value).trim();
  if (!text) return true;
  const num = Number(text);
  return Number.isFinite(num) && num === 0;
}
