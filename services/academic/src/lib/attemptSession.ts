/**
 * Pure rules for attempt session binding and integrity flags (EP-09).
 * Kept dependency-free so they can be unit-tested without Prisma/Redis.
 */

export type AttemptSessionDecision =
  | { ok: true }
  | {
      ok: false;
      code: "ATTEMPT_SESSION_REQUIRED" | "ATTEMPT_SESSION_MISMATCH";
      message: string;
    };

/**
 * A wrong session id is always rejected. A missing one is rejected only when
 * enforcement is on (`EXAM_ATTEMPT_SESSION_ENABLED=true`), so older clients
 * keep working during the pilot rollout.
 */
export function evaluateAttemptSession(input: {
  attemptSessionId?: string | null;
  providedSessionId?: string | null;
  enforce?: boolean;
}): AttemptSessionDecision {
  if (!input.attemptSessionId) return { ok: true };
  const provided = input.providedSessionId || null;
  if (!provided) {
    if (input.enforce) {
      return {
        ok: false,
        code: "ATTEMPT_SESSION_REQUIRED",
        message: "Attempt session is required",
      };
    }
    return { ok: true };
  }
  if (provided !== input.attemptSessionId) {
    return {
      ok: false,
      code: "ATTEMPT_SESSION_MISMATCH",
      message: "This attempt is open in another session. Reload to continue here.",
    };
  }
  return { ok: true };
}

/**
 * True when an explicit resume comes from a different device than the one the
 * attempt started on. Missing values on either side never count as a change,
 * so a legitimate reload is not flagged.
 */
export function resumeChangedDevice(input: {
  startedIp?: string | null;
  startedUserAgent?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): boolean {
  if (input.ip && input.startedIp && input.ip !== input.startedIp) return true;
  if (
    input.userAgent &&
    input.startedUserAgent &&
    input.userAgent !== input.startedUserAgent
  ) {
    return true;
  }
  return false;
}

/** True when the paper version moved after the attempt started. */
export function paperVersionChanged(
  startedVersion?: number | null,
  currentVersion?: number | null
): boolean {
  if (startedVersion == null || currentVersion == null) return false;
  return startedVersion !== currentVersion;
}
