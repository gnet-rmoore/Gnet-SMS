/**
 * EP-14: revision snapshot retention policy.
 *
 * Revision snapshots contain full question text and answer keys, so they are
 * pruned on a schedule. The policy keeps:
 * - anything inside the retention window (default 365 days),
 * - the newest rows of a package (caller supplies them as protected ids),
 * - critical lifecycle rows (submit/approve/return/withdraw/reopen/override)
 *   for twice the retention window so review history stays auditable.
 */

export type RevisionRetentionRow = {
  id: string;
  action: string;
  createdAt: Date | string;
};

const CRITICAL_ACTIONS = new Set([
  "SUBMIT",
  "APPROVE",
  "RETURN",
  "WITHDRAW",
  "REOPEN",
  "OVERRIDE",
]);

const DAY_MS = 86_400_000;

/** Returns the ids of rows that are safe to delete. */
export function selectExpiredRevisions(
  rows: RevisionRetentionRow[],
  opts: {
    now: Date;
    retentionDays: number;
    /** Newest rows per package that must survive regardless of age. */
    protectedIds?: Set<string>;
    /** Critical actions survive this many days (default: 2x retention). */
    criticalRetentionDays?: number;
  }
): string[] {
  const retentionDays = Math.max(0, Number(opts.retentionDays) || 0);
  const retentionMs = retentionDays * DAY_MS;
  const criticalMs =
    Math.max(retentionDays, Number(opts.criticalRetentionDays) || retentionDays * 2) *
    DAY_MS;
  const nowMs = opts.now.getTime();

  return rows
    .filter((row) => {
      if (opts.protectedIds?.has(row.id)) return false;
      const created = new Date(row.createdAt).getTime();
      // Keep undateable rows: never delete evidence we cannot reason about.
      if (!Number.isFinite(created)) return false;
      const age = nowMs - created;
      if (age <= retentionMs) return false;
      if (CRITICAL_ACTIONS.has(String(row.action || "").toUpperCase()) && age <= criticalMs) {
        return false;
      }
      return true;
    })
    .map((row) => row.id);
}
