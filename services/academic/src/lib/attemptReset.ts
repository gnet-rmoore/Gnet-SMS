/**
 * Rules for reopening an attempt that was auto-submitted after reaching the
 * violation limit (pure, unit-tested).
 *
 * This is a proctor recovery action, not a retake: the same attempt resumes,
 * its violation counter is cleared, and the historical violation rows and the
 * proctor audit trail are kept.
 */

export type ResetDecision =
  | { ok: true }
  | { ok: false; code: string; message: string };

export type ResetAttemptInput = {
  status: string;
  submitReason?: string | null;
  now: Date;
  /** The attempt's own deadline (server-authoritative). */
  endsAt: Date;
  /** The exam's overall window end. */
  examEndDate: Date;
  /** Whether the actor may force past the attempt deadline. */
  canForce: boolean;
  /** Extra minutes requested for a forced reopen. */
  extraMinutes?: number;
};

/**
 * Allow reopening when:
 * - the attempt was AUTO_SUBMITTED because of MAX_VIOLATIONS, and
 * - the exam window is still open, and
 * - either the attempt deadline has not passed, or a forcing actor grants
 *   extra time while the exam window is still open.
 */
export function canResetAutoSubmittedAttempt(input: ResetAttemptInput): ResetDecision {
  const status = String(input.status || "").toUpperCase();
  if (status !== "AUTO_SUBMITTED") {
    return {
      ok: false,
      code: "NOT_AUTO_SUBMITTED",
      message: "Only an automatically submitted attempt can be reopened.",
    };
  }
  const reason = String(input.submitReason || "").toUpperCase();
  if (!reason.startsWith("MAX_VIOLATIONS")) {
    return {
      ok: false,
      code: "NOT_VIOLATION_SUBMIT",
      message: "This attempt was not closed for reaching the violation limit.",
    };
  }

  const now = input.now.getTime();
  const examEnd = new Date(input.examEndDate).getTime();
  const attemptEnd = new Date(input.endsAt).getTime();
  if (Number.isNaN(examEnd) || Number.isNaN(attemptEnd) || Number.isNaN(now)) {
    return { ok: false, code: "INVALID_WINDOW", message: "The exam window is invalid." };
  }
  if (now >= examEnd) {
    return {
      ok: false,
      code: "WINDOW_CLOSED",
      message: "The exam window has ended. Offer the student a retake instead.",
    };
  }
  if (now < attemptEnd) return { ok: true };

  const extra = Math.max(0, Math.trunc(Number(input.extraMinutes) || 0));
  if (input.canForce && extra > 0) return { ok: true };

  return {
    ok: false,
    code: "WINDOW_CLOSED",
    message:
      "The attempt's time is over. An administrator can reopen it with extra minutes while the exam window is open.",
  };
}
