/** Time/date helpers shared by the class-schedule constraint engine. */

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidHm(hm: string): boolean {
  return TIME_RE.test(hm || "");
}

export function parseHmToMinutes(hm: string): number | null {
  if (!isValidHm(hm)) return null;
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToHm(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function isValidYmd(ymd: string): boolean {
  return YMD_RE.test(ymd || "") && !Number.isNaN(new Date(`${ymd}T12:00:00`).getTime());
}

/** Half-open overlap: touching windows (end == start) do not overlap. */
export function timesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  const as = parseHmToMinutes(aStart);
  const ae = parseHmToMinutes(aEnd);
  const bs = parseHmToMinutes(bStart);
  const be = parseHmToMinutes(bEnd);
  if (as == null || ae == null || bs == null || be == null) return false;
  return as < be && bs < ae;
}

/** Rest minutes between the end of one lesson and the start of the next. */
export function gapMinutes(aEnd: string, bStart: string): number | null {
  const a = parseHmToMinutes(aEnd);
  const b = parseHmToMinutes(bStart);
  if (a == null || b == null) return null;
  return Math.max(0, b - a);
}

/** Inclusive date-range overlap; empty bounds are open-ended. */
export function rangeOverlaps(
  aFrom: string | null | undefined,
  aTo: string | null | undefined,
  bFrom: string | null | undefined,
  bTo: string | null | undefined
): boolean {
  const aStart = aFrom || "";
  const aEnd = aTo || "";
  const bStart = bFrom || "";
  const bEnd = bTo || "";
  if (aEnd && bStart && aEnd < bStart) return false;
  if (bEnd && aStart && bEnd < aStart) return false;
  return true;
}

/** Entry is effective on a YYYY-MM-DD day (empty bounds are open-ended). */
export function isEffectiveOn(
  ymd: string,
  effectiveFrom: string | null | undefined,
  effectiveTo: string | null | undefined
): boolean {
  if (effectiveFrom && ymd < effectiveFrom) return false;
  if (effectiveTo && ymd > effectiveTo) return false;
  return true;
}

/** ISO weekday 1=Mon … 7=Sun for a YYYY-MM-DD date. */
export function isoWeekdayFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function isValidIsoWeekday(day: number): boolean {
  return Number.isInteger(day) && day >= 1 && day <= 7;
}

/** "HH:mm" → minutes, clamped into [0, 24*60]. */
export function clampMinutes(minutes: number): number {
  return Math.max(0, Math.min(24 * 60, Math.round(minutes)));
}
