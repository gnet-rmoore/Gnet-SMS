/**
 * Impersonation session claims - pure helpers shared by token minting and
 * refresh (/api/auth/me).
 *
 * Support sessions are short-lived: a refresh must never extend the window
 * that the start endpoint granted. These helpers compute the remaining time
 * from the original `impersonationExpiresAt` claim.
 */

export type ImpersonationClaims = {
  impersonatedBy?: string | null;
  impersonationId?: string | null;
  impersonationExpiresAt?: string | null;
  /** "PLATFORM" for Super Admin impersonation, absent/"SCHOOL" otherwise. */
  impersonationScope?: string | null;
};

/**
 * Seconds left in the impersonation window.
 *
 * - `null` means "not an impersonated session" (normal login).
 * - `<= 0` means the window is over (or the expiry is unparseable), so the
 *   session must end instead of being refreshed.
 */
export function remainingImpersonationSeconds(
  claims: ImpersonationClaims | null | undefined,
  now: number = Date.now()
): number | null {
  if (!claims?.impersonatedBy) return null;
  const expiresAt = Date.parse(String(claims.impersonationExpiresAt || ""));
  if (!Number.isFinite(expiresAt)) return 0;
  return Math.floor((expiresAt - now) / 1000);
}

/** Claims to copy into a refreshed token (never extends the window). */
export function impersonationClaimsForRefresh(
  claims: ImpersonationClaims | null | undefined
): ImpersonationClaims | null {
  if (!claims?.impersonatedBy) return null;
  return {
    impersonatedBy: claims.impersonatedBy,
    ...(claims.impersonationId ? { impersonationId: claims.impersonationId } : {}),
    impersonationExpiresAt: claims.impersonationExpiresAt ?? null,
    ...(claims.impersonationScope ? { impersonationScope: claims.impersonationScope } : {}),
  };
}
