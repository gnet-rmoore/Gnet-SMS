/** Default + parse helpers for Identity.School.securityPolicy JSON. */

export type MfaMode = "OFF" | "OPTIONAL" | "REQUIRED";

export type SecurityPolicy = {
  passwordMinLength: number;
  requireStrongPassword: boolean;
  sessionIdleMinutes: number;
  forcePasswordChangeDays: number;
  mfaMode: MfaMode;
  mfaRequiredRoles: string[];
  allowSmsMfa: boolean;
  /** Four-eyes control for returning approved grades. Default ON. */
  requireSecondGradeConfirm: boolean;
};

export const DEFAULT_SECURITY_POLICY: SecurityPolicy = {
  passwordMinLength: 10,
  requireStrongPassword: false,
  sessionIdleMinutes: 0,
  forcePasswordChangeDays: 0,
  // Enrolled admins must complete the MFA challenge; enrollment itself stays
  // opt-in so a broken authenticator can never lock a school out.
  mfaMode: "OPTIONAL",
  mfaRequiredRoles: ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "SUPER_ADMIN"],
  allowSmsMfa: false,
  // A return of an approved grade is a two-person action unless the school
  // explicitly turns it off (kept ON for every existing school).
  requireSecondGradeConfirm: true,
};

const VALID_MFA_MODES = new Set<MfaMode>(["OFF", "OPTIONAL", "REQUIRED"]);

export function parseSecurityPolicy(
  raw: string | null | undefined | object
): SecurityPolicy {
  let parsed: any = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === "object") {
    parsed = raw;
  }
  const minLen = Math.min(
    32,
    Math.max(6, Number(parsed.passwordMinLength) || DEFAULT_SECURITY_POLICY.passwordMinLength)
  );
  const mfaMode = VALID_MFA_MODES.has(parsed.mfaMode) ? parsed.mfaMode : DEFAULT_SECURITY_POLICY.mfaMode;
  const mfaRequiredRoles = Array.isArray(parsed.mfaRequiredRoles)
    ? parsed.mfaRequiredRoles.map(String)
    : DEFAULT_SECURITY_POLICY.mfaRequiredRoles;
  return {
    passwordMinLength: minLen,
    requireStrongPassword: Boolean(parsed.requireStrongPassword),
    sessionIdleMinutes: Math.max(0, Number(parsed.sessionIdleMinutes) || 0),
    forcePasswordChangeDays: Math.max(0, Number(parsed.forcePasswordChangeDays) || 0),
    mfaMode,
    mfaRequiredRoles,
    allowSmsMfa: Boolean(parsed.allowSmsMfa),
    // F7: absent means ON - existing schools keep the four-eyes control.
    requireSecondGradeConfirm: parsed.requireSecondGradeConfirm !== false,
  };
}

export function serializeSecurityPolicy(
  policy: Partial<SecurityPolicy> | null | undefined
): string {
  const merged = { ...DEFAULT_SECURITY_POLICY, ...(policy || {}) };
  return JSON.stringify({
    ...merged,
    passwordMinLength: Math.min(
      32,
      Math.max(6, Number(merged.passwordMinLength) || DEFAULT_SECURITY_POLICY.passwordMinLength)
    ),
    mfaMode: VALID_MFA_MODES.has(merged.mfaMode) ? merged.mfaMode : "OFF",
    mfaRequiredRoles: Array.isArray(merged.mfaRequiredRoles)
      ? merged.mfaRequiredRoles.map(String)
      : [],
    allowSmsMfa: Boolean(merged.allowSmsMfa),
    requireSecondGradeConfirm: merged.requireSecondGradeConfirm !== false,
  });
}

/** Returns an error message if password fails policy; otherwise null. */
export function validatePasswordAgainstPolicy(
  password: string,
  policy: SecurityPolicy = DEFAULT_SECURITY_POLICY
): string | null {
  if (!password || password.length < policy.passwordMinLength) {
    return `Password must be at least ${policy.passwordMinLength} characters`;
  }
  if (policy.requireStrongPassword) {
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      return "Password must include at least one letter and one number";
    }
  }
  return null;
}
