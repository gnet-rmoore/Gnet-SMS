/**
 * Impersonation session helpers (pure).
 *
 * The SPA keeps the original session in `sessionStorage` and the impersonated
 * token in the persisted store. These helpers decide where the end audit event
 * goes and whether a persisted impersonation is stale.
 */

export type ImpersonationMetaLike = {
  reason?: string;
  expiresAt?: string;
  targetName?: string;
  impersonationId?: string;
  /** Where the end audit event is posted. */
  endPath?: string;
  /** Where to return after ending. */
  returnTo?: string;
};

/** Existing Super Admin end endpoint (kept for sessions stored before this feature). */
export const SUPER_ADMIN_IMPERSONATION_END = "/api/super-admin/impersonation/end";

export function impersonationEndPath(meta: ImpersonationMetaLike | null | undefined): string {
  const path = String(meta?.endPath || "").trim();
  return path || SUPER_ADMIN_IMPERSONATION_END;
}

/** True when the impersonation window has passed (invalid date = expired). */
export function isImpersonationExpired(
  meta: ImpersonationMetaLike | null | undefined,
  now: number = Date.now()
): boolean {
  if (!meta?.expiresAt) return false;
  const at = new Date(meta.expiresAt).getTime();
  if (Number.isNaN(at)) return true;
  return at <= now;
}
