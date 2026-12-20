/**
 * Wall-clock math in a school's timezone (S-17).
 *
 * School hours, holidays and "today" are school-local concepts, but the
 * process may run in UTC. These helpers convert between a real instant and a
 * wall-clock time in an IANA zone using Intl (no Temporal dependency).
 */

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

/** Calendar/clock fields of an instant in a timezone. */
export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    // Some engines render midnight as hour 24.
    hour: pick("hour") % 24,
    minute: pick("minute"),
    second: pick("second"),
  };
}

/** Offset of the zone from UTC at one instant, in milliseconds. */
function offsetMs(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * Convert a wall-clock time in a timezone to a real instant.
 * Two passes settle DST boundaries: the first guess may land in the other
 * offset, the second corrects it.
 */
export function zonedTimeToUtc(
  parts: { year: number; month: number; day: number; hour?: number; minute?: number },
  timeZone: string
): Date {
  const hour = parts.hour ?? 0;
  const minute = parts.minute ?? 0;
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute);
  let offset = offsetMs(new Date(guess), timeZone);
  offset = offsetMs(new Date(guess - offset), timeZone);
  return new Date(guess - offset);
}

/** YYYY-MM-DD of an instant in a timezone. */
export function zonedDateKey(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Day of week (0 = Sunday) of a calendar date, independent of any zone. */
export function calendarWeekday(parts: { year: number; month: number; day: number }): number {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** One calendar day later (at midnight) in the zone. */
export function nextZonedMidnight(midnight: Date, timeZone: string): Date {
  const p = zonedParts(midnight, timeZone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return zonedTimeToUtc(
    {
      year: next.getUTCFullYear(),
      month: next.getUTCMonth() + 1,
      day: next.getUTCDate(),
      hour: 0,
      minute: 0,
    },
    timeZone
  );
}

/** Usable IANA zone or UTC (an invalid setting must never crash scheduling). */
export function safeTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format();
    return timeZone;
  } catch {
    return "UTC";
  }
}
