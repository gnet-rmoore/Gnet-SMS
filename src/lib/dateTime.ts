/**
 * Date/time boundary helpers.
 *
 * `<input type="datetime-local">` and `<input type="date">` return strings with
 * no timezone. Sending them raw makes the server parse them in *its* timezone,
 * which shifts deadlines by the server–school offset. Convert to absolute ISO
 * instants in the browser (the user's/school's zone) before the API call.
 */

/** datetime-local (or date) → absolute ISO instant. */
export function toIsoInstant(value?: string | null): string | undefined {
  const raw = String(value || "").trim();
  if (!raw) return undefined;
  const normalized = raw.includes("T") ? raw : `${raw}T00:00`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Date-only deadline → end of that day in the browser's zone. */
export function toIsoEndOfDay(value?: string | null): string | undefined {
  const raw = String(value || "").trim();
  if (!raw) return undefined;
  const date = new Date(raw.includes("T") ? raw : `${raw}T23:59`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
