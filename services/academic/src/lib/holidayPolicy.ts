/**
 * How a holiday affects school operations.
 *
 * `date-holidays` classifies days as public / bank / school / observance /
 * optional. Public, bank and school days close the school; observance and
 * optional days are "working holidays" - they are shown on the calendar but
 * lessons and exams still run.
 *
 * Kept dependency-free so the calendar, the scheduler and unit tests can all
 * share exactly one rule.
 */

export type HolidayWorkKind = "NON_WORKING" | "WORKING";

const WORKING_TYPES = new Set(["observance", "optional", "working"]);

export function holidayWorkKind(type: unknown): HolidayWorkKind {
  const key = String(type ?? "").trim().toLowerCase();
  // Unknown/missing type is treated as a non-working holiday: never assume
  // school runs on a day we cannot classify.
  if (!key) return "NON_WORKING";
  return WORKING_TYPES.has(key) ? "WORKING" : "NON_WORKING";
}

export function isWorkingHoliday(type: unknown): boolean {
  return holidayWorkKind(type) === "WORKING";
}
