/**
 * Human label for a retake-eligibility reason (U-14).
 * The list, the take page and the results page all use this so the same
 * server reason reads the same everywhere.
 */
export function retakeReasonLabel(
  reason?: string | null
): { key: string; fallback: string } | null {
  switch (reason) {
    case "NO_RETAKE_POLICY":
    case "RETAKES_DISABLED":
      return {
        key: "onlineExams.retake.reason.disabled",
        fallback: "Retakes are not enabled for this exam.",
      };
    case "MAX_RETAKES_REACHED":
      return {
        key: "onlineExams.retake.reason.maxReached",
        fallback: "You have used all your retakes for this exam.",
      };
    case "WAITING_PERIOD":
      return {
        key: "onlineExams.retake.reason.waiting",
        fallback: "You must wait before retaking this exam.",
      };
    case "ATTEMPT_IN_PROGRESS":
      return {
        key: "onlineExams.retake.reason.inProgress",
        fallback: "You already have an attempt in progress.",
      };
    case "INVALID_RETAKE_POLICY":
      return {
        key: "onlineExams.retake.reason.misconfigured",
        fallback: "The retake policy is misconfigured. Contact the exam office.",
      };
    case "NO_ATTEMPT":
      return null;
    default:
      return reason
        ? {
            key: "onlineExams.retake.reason.unavailable",
            fallback: "A retake is not available for this exam right now.",
          }
        : null;
  }
}
