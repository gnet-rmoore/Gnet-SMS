/**
 * Clean a raw Gradebook score coming from an Excel/CSV template.
 *
 * Mirrors src/lib/gradeValue.ts for the academic service (the SPA and the API
 * must agree; tests assert parity).
 *
 * Copied cells often carry quotes/apostrophes, non-breaking spaces or
 * thousands separators. We remove that noise but never guess: anything that
 * is not a plain number (for example "10/20" or "8 (80%)") is reported as an
 * error instead of being silently mangled into another number.
 *
 * Accepted examples: "'1,234.5'" -> 1234.5, " 85 " -> 85, "7,5" -> 7.5,
 *                    "1.234,56" -> 1234.56, "0" -> 0
 */

export type CleanGradeValue = {
  /** Parsed number, or null when the cell is blank or invalid. */
  value: number | null;
  /** True when the cell had no content once quotes/whitespace were removed. */
  blank: boolean;
  /** Human-readable reason when the value could not be parsed. */
  error: string | null;
};

const NOISE = /["'`\u2018\u2019\u201C\u201D\u00a0\u2007\u202f]/g;
const INVALID = "Score must be a number";

export function cleanGradeValue(input: unknown): CleanGradeValue {
  if (input === null || input === undefined) {
    return { value: null, blank: true, error: null };
  }
  if (typeof input === "number") {
    return Number.isFinite(input)
      ? { value: input, blank: false, error: null }
      : { value: null, blank: false, error: INVALID };
  }

  let raw = String(input).replace(NOISE, " ").replace(/\s+/g, "").trim();
  if (!raw) return { value: null, blank: true, error: null };

  let sign = 1;
  if (raw.startsWith("+")) raw = raw.slice(1);
  else if (raw.startsWith("-")) {
    sign = -1;
    raw = raw.slice(1);
  }
  if (!raw || !/^[\d.,]+$/.test(raw)) {
    return { value: null, blank: false, error: INVALID };
  }

  const separators = [...raw]
    .map((character, index) => (character === "." || character === "," ? index : -1))
    .filter((index) => index >= 0);
  let decimalIndex = -1;
  if (separators.length) {
    const last = separators[separators.length - 1];
    const hasDot = raw.includes(".");
    const hasComma = raw.includes(",");
    if (hasDot && hasComma) {
      // Both present: the rightmost one is the decimal separator.
      decimalIndex = last;
    } else if (separators.length > 1) {
      // Repeated separator: grouping unless the final group is not 3 digits.
      const separator = raw[last];
      const parts = raw.split(separator);
      decimalIndex = parts[parts.length - 1].length === 3 ? -1 : last;
    } else {
      const separator = raw[last];
      const [before, after] = raw.split(separator);
      // A single comma with three digits after is a thousands separator,
      // except after a leading zero ("0,500" is a decimal); a single dot is
      // always a decimal point in this app.
      decimalIndex =
        separator === "," &&
        after.length === 3 &&
        before.length >= 1 &&
        before.length <= 3 &&
        before !== "0"
          ? -1
          : last;
    }
  }

  // Digits before the decimal point must be valid 3-digit grouping.
  const groupingPart = decimalIndex >= 0 ? raw.slice(0, decimalIndex) : raw;
  const groupingGroups = groupingPart.split(/[.,]/);
  if (groupingGroups.length > 1) {
    const [head, ...rest] = groupingGroups;
    if (!head || head.length > 3 || rest.some((group) => group.length !== 3)) {
      return { value: null, blank: false, error: INVALID };
    }
  }

  let normalized = "";
  for (let index = 0; index < raw.length; index++) {
    const character = raw[index];
    if (character === "." || character === ",") {
      if (index === decimalIndex) normalized += ".";
      continue;
    }
    normalized += character;
  }
  if (!/\d/.test(normalized)) {
    return { value: null, blank: false, error: INVALID };
  }
  const value = Number(normalized) * sign;
  if (!Number.isFinite(value)) {
    return { value: null, blank: false, error: INVALID };
  }
  return { value, blank: false, error: null };
}
