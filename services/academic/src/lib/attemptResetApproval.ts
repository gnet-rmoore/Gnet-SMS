/**
 * Two-person approval rules for reopening an auto-submitted attempt with a
 * points deduction (pure, unit-tested).
 */

export type ApprovalDecision =
  | { ok: true }
  | { ok: false; code: string; message: string };

/** Clamp a requested deduction to a sane, auditable range. */
export function normalizePenaltyPoints(raw: unknown, maxPoints?: number | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const ceiling =
    Number.isFinite(Number(maxPoints)) && Number(maxPoints) > 0
      ? Number(maxPoints)
      : 1000;
  return Math.round(Math.min(n, ceiling) * 100) / 100;
}

/** Deduct points without ever going below zero. */
export function applyScorePenalty(score: number | null | undefined, penalty: number): number {
  const base = Number(score) || 0;
  const deduction = Number.isFinite(penalty) && penalty > 0 ? penalty : 0;
  return Math.max(0, Math.round((base - deduction) * 100) / 100);
}

/**
 * A reset request must be pending, the approver must be a different person
 * from the requester, and the approver must be staff.
 */
export function canApproveAttemptReset(input: {
  status: string;
  requestedBy: string;
  approverId: string | null | undefined;
  approverRole: string | null | undefined;
  staffRoles: readonly string[];
}): ApprovalDecision {
  if (String(input.status || "").toUpperCase() !== "PENDING") {
    return {
      ok: false,
      code: "NOT_PENDING",
      message: "This reset request was already decided.",
    };
  }
  const approverId = String(input.approverId || "");
  if (!approverId) {
    return { ok: false, code: "APPROVER_REQUIRED", message: "An approver is required." };
  }
  if (approverId === String(input.requestedBy || "")) {
    return {
      ok: false,
      code: "SECOND_APPROVER_REQUIRED",
      message: "A second proctor must approve this reset.",
    };
  }
  const role = String(input.approverRole || "");
  const allowed = role === "SUPER_ADMIN" || input.staffRoles.includes(role);
  if (!allowed) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "Only exam staff can approve a reset.",
    };
  }
  return { ok: true };
}
