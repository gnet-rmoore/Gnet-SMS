/**
 * EP-21: pure selector for paper deadline reminders and review-SLA escalation.
 *
 * The academic sweep calls this for each package; the service claims the
 * notice with a CAS update before notifying so replicas cannot double-send.
 */

export type PaperNoticeKind = "DUE_24H" | "DUE_2H" | "REVIEW_ESCALATION";

const HOUR_MS = 3_600_000;

export function selectPaperNotice(input: {
  status: string;
  paperDueAt?: Date | string | null;
  submittedAt?: Date | string | null;
  now: Date;
  lastReminderKind?: string | null;
  escalatedAt?: Date | string | null;
  slaHours?: number;
}): PaperNoticeKind | null {
  const status = String(input.status || "").toUpperCase();
  const nowMs = input.now.getTime();

  // Review-SLA escalation: a submission that has waited too long.
  if (status === "SUBMITTED") {
    if (input.escalatedAt) return null;
    const submitted = input.submittedAt ? new Date(input.submittedAt).getTime() : NaN;
    if (!Number.isFinite(submitted)) return null;
    const slaHours = Math.max(1, Number(input.slaHours) || 48);
    return nowMs - submitted >= slaHours * HOUR_MS ? "REVIEW_ESCALATION" : null;
  }

  // Deadline reminders only while the paper is still with the author.
  if (status !== "DRAFT" && status !== "RETURNED") return null;
  if (!input.paperDueAt) return null;
  const dueMs = new Date(input.paperDueAt).getTime();
  if (!Number.isFinite(dueMs)) return null;
  const remaining = dueMs - nowMs;
  if (remaining <= 0) return null;

  const last = String(input.lastReminderKind || "");
  if (remaining <= 2 * HOUR_MS) {
    return last === "DUE_2H" ? null : "DUE_2H";
  }
  if (remaining <= 24 * HOUR_MS) {
    return last === "DUE_24H" || last === "DUE_2H" ? null : "DUE_24H";
  }
  return null;
}
