/**
 * Retake eligibility rules, kept pure so the student exam list can evaluate
 * them from the attempts it already loaded instead of one query per exam (S-08).
 */

export type RetakeAttempt = {
  id: string;
  attemptNumber: number;
  status: string;
  submittedAt: Date | string | null;
  score?: number | null;
  maxScore?: number | null;
};

export type RetakeEligibility =
  | { eligible: true; nextAttemptNumber: number; reason?: string; isFirstAttempt?: boolean }
  | {
      eligible: false;
      reason: string;
      attemptsUsed?: number;
      maxRetakes?: number;
      waitUntil?: string;
      attemptId?: string;
    };

export function evaluateRetakeEligibility(
  exam: { retakePolicy: string | null },
  attemptsInput: RetakeAttempt[],
  now: Date = new Date()
): RetakeEligibility {
  const attempts = [...attemptsInput].sort((a, b) => a.attemptNumber - b.attemptNumber);

  // The first attempt is not a retake: it must never depend on a retake policy.
  if (attempts.length === 0) {
    return { eligible: true, nextAttemptNumber: 1, reason: "FIRST_ATTEMPT", isFirstAttempt: true };
  }

  if (!exam.retakePolicy) {
    return { eligible: false, reason: "NO_RETAKE_POLICY" };
  }

  let policy: { maxRetakes?: number; waitingPeriodHours?: number; scoreRetention?: string };
  try {
    policy = JSON.parse(exam.retakePolicy);
  } catch {
    return { eligible: false, reason: "INVALID_RETAKE_POLICY" };
  }

  const maxRetakes = policy.maxRetakes ?? 0;
  if (maxRetakes <= 0) {
    return { eligible: false, reason: "RETAKES_DISABLED" };
  }

  const completedAttempts = attempts.filter((a) => a.status !== "IN_PROGRESS");
  // maxRetakes counts attempts AFTER the first one.
  if (completedAttempts.length > maxRetakes) {
    return {
      eligible: false,
      reason: "MAX_RETAKES_REACHED",
      attemptsUsed: completedAttempts.length,
      maxRetakes,
    };
  }

  const lastAttempt = completedAttempts[completedAttempts.length - 1];
  const waitingPeriodHours = policy.waitingPeriodHours ?? 0;
  if (waitingPeriodHours > 0 && lastAttempt?.submittedAt) {
    const waitUntil = new Date(
      new Date(lastAttempt.submittedAt).getTime() + waitingPeriodHours * 60 * 60 * 1000
    );
    if (now < waitUntil) {
      return { eligible: false, reason: "WAITING_PERIOD", waitUntil: waitUntil.toISOString() };
    }
  }

  const inProgress = attempts.find((a) => a.status === "IN_PROGRESS");
  if (inProgress) {
    return { eligible: false, reason: "ATTEMPT_IN_PROGRESS", attemptId: inProgress.id };
  }

  return {
    eligible: true,
    nextAttemptNumber: completedAttempts.length + 1,
    isFirstAttempt: false,
  };
}
