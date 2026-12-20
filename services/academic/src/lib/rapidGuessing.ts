/**
 * Rapid-guess detection rules (pure, unit-tested).
 *
 * A "rapid guess" is an answer that is *changed* faster than the configured
 * threshold. It is a signal for proctor review, never a punishment: nothing
 * here auto-submits or blocks a student.
 */

export const DEFAULT_RAPID_GUESS_MS = 3000;
export const DEFAULT_RAPID_GUESS_FLAG_AT = 10;

export type RapidGuessConfig = {
  /** Minimum time between two changes of the same answer to not count. */
  thresholdMs: number;
  /** Count at which the attempt is flagged for the proctor board. */
  flagAt: number;
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/**
 * Read `rapidGuessMs` / `rapidGuessFlagAt` from the exam's raw kiosk JSON.
 * Invalid or missing values fall back to the defaults; values are clamped so a
 * bad config can never disable detection or create a flag storm.
 */
export function resolveRapidGuessConfig(
  rawKioskConfig: string | null | undefined
): RapidGuessConfig {
  let parsed: any = null;
  if (rawKioskConfig) {
    try {
      parsed = JSON.parse(rawKioskConfig);
    } catch {
      parsed = null;
    }
  }
  return {
    thresholdMs: clampInt(parsed?.rapidGuessMs, 500, 60_000, DEFAULT_RAPID_GUESS_MS),
    flagAt: clampInt(parsed?.rapidGuessFlagAt, 1, 1000, DEFAULT_RAPID_GUESS_FLAG_AT),
  };
}

/**
 * Whether a change made at `now` is rapid relative to the previous write.
 * A missing previous timestamp (first answer) or a non-positive threshold never
 * counts. Clock skew (negative delta) is ignored.
 */
export function isRapidAnswerChange(
  previousUpdatedAt: Date | string | null | undefined,
  now: Date,
  thresholdMs: number
): boolean {
  if (!previousUpdatedAt) return false;
  if (!Number.isFinite(thresholdMs) || thresholdMs <= 0) return false;
  const previous = new Date(previousUpdatedAt).getTime();
  if (Number.isNaN(previous)) return false;
  const delta = now.getTime() - previous;
  return delta >= 0 && delta < thresholdMs;
}

/** Whether the accumulated count should flag the attempt for review. */
export function shouldFlagRapidGuessing(count: number, flagAt: number): boolean {
  if (!Number.isFinite(flagAt) || flagAt <= 0) return false;
  return Number(count) >= flagAt;
}
