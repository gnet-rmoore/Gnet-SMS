/**
 * Canonical gender values for imports and user writes.
 *
 * Spreadsheets carry "Male", "M", "boy", trailing spaces or zero-width
 * characters; the database should only ever hold MALE | FEMALE | OTHER.
 */
export type CanonicalGender = "MALE" | "FEMALE" | "OTHER";

/** Uppercase, trimmed, without zero-width characters or nbsp. */
export function cleanGenderKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/\s+/g, " ");
}

export function normalizeGenderValue(value: unknown): CanonicalGender | null {
  const key = cleanGenderKey(value);
  if (!key) return null;
  if (["M", "MALE", "BOY", "MAN", "MASCULINE"].includes(key)) return "MALE";
  if (["F", "FEMALE", "GIRL", "WOMAN", "FEMININE"].includes(key)) return "FEMALE";
  if (["OTHER", "NON-BINARY", "NONBINARY", "X"].includes(key)) return "OTHER";
  return null;
}
