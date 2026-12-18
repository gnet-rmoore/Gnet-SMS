/**
 * Teacher impersonation - pure eligibility rules.
 *
 * School leadership (School Admin, Principal, VPI) may sign in as an active
 * TEACHER of their own school for support purposes. No Prisma import: the
 * service loads the target, this file decides.
 */

export const IMPERSONATE_TEACHER_CAPABILITY = "action.impersonate.teacher";

/** Legacy fallback when the JWT carries no capability array. */
export const IMPERSONATION_LEGACY_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"] as const;

/**
 * Roles that must never hold impersonation power, even if a custom role was
 * granted `action.impersonate.teacher`. Capabilities alone are not an identity
 * check: a school could otherwise hand a student a role with the capability.
 */
export const IMPERSONATION_BLOCKED_ACTOR_ROLES = ["STUDENT", "PARENT", "API_CLIENT"] as const;

export const IMPERSONATION_DEFAULT_MINUTES = 30;
export const IMPERSONATION_MIN_MINUTES = 15;
export const IMPERSONATION_MAX_MINUTES = 120;

export type ImpersonationActor = {
  id: string;
  role: string;
  schoolId?: string | null;
  impersonatedBy?: string | null;
  capabilities?: string[] | null;
};

export type ImpersonationTarget = {
  id: string;
  role: string;
  schoolId: string | null;
  isActive: boolean;
};

export type ImpersonationDecision =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string };

/**
 * Decide whether `actor` may impersonate `target` in `requestedSchoolId`.
 *
 * Deliberately ignores `mustChangePassword` and email verification: support
 * may need to inspect exactly those accounts. Credential mutations are blocked
 * separately while impersonating.
 */
export function canImpersonateTeacher(input: {
  actor: ImpersonationActor;
  target: ImpersonationTarget | null;
  requestedSchoolId: string;
  /** Injected so the domain stays pure (isSchoolLoginAllowed lives in the service). */
  schoolLoginAllowed?: boolean;
}): ImpersonationDecision {
  const { actor, target, requestedSchoolId } = input;
  if (!actor?.id) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "Authentication required." };
  }
  if (actor.impersonatedBy) {
    return {
      ok: false,
      status: 403,
      code: "IMPERSONATION_NESTED",
      message: "You are already impersonating. End that session first.",
    };
  }
  // Super Admins have their own, capability-checked impersonation route. Letting
  // them through here would bypass the platform operator sub-role model (an
  // ANALYST could mint a teacher token).
  if (actor.role === "SUPER_ADMIN") {
    return {
      ok: false,
      status: 403,
      code: "USE_PLATFORM_IMPERSONATION",
      message: "Use the Super Admin impersonation tools for platform access.",
    };
  }
  if ((IMPERSONATION_BLOCKED_ACTOR_ROLES as readonly string[]).includes(actor.role)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You cannot impersonate teacher accounts.",
    };
  }
  const hasCapability = Array.isArray(actor.capabilities)
    ? actor.capabilities.includes(IMPERSONATE_TEACHER_CAPABILITY)
    : (IMPERSONATION_LEGACY_ROLES as readonly string[]).includes(actor.role);
  if (!hasCapability) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You cannot impersonate teacher accounts.",
    };
  }
  if (actor.schoolId && actor.schoolId !== requestedSchoolId) {
    return {
      ok: false,
      status: 403,
      code: "CROSS_TENANT",
      message: "This school is not your school.",
    };
  }
  if (!target) {
    return { ok: false, status: 404, code: "TEACHER_NOT_FOUND", message: "Teacher not found." };
  }
  if (target.id === actor.id) {
    return {
      ok: false,
      status: 400,
      code: "SELF_IMPERSONATION",
      message: "You cannot impersonate yourself.",
    };
  }
  // One message for "wrong role", "inactive" and "other school": do not turn
  // this into an account-enumeration oracle.
  if (
    target.role !== "TEACHER" ||
    !target.isActive ||
    target.schoolId !== requestedSchoolId
  ) {
    return { ok: false, status: 404, code: "TEACHER_NOT_FOUND", message: "Teacher not found." };
  }
  if (input.schoolLoginAllowed === false) {
    return {
      ok: false,
      status: 403,
      code: "SCHOOL_NOT_LOGIN_ALLOWED",
      message: "This school is not allowed to sign in right now.",
    };
  }
  return { ok: true };
}

/** Keep a requested duration inside the supported window. */
export function clampMinutes(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return IMPERSONATION_DEFAULT_MINUTES;
  return Math.min(
    IMPERSONATION_MAX_MINUTES,
    Math.max(IMPERSONATION_MIN_MINUTES, Math.round(n))
  );
}
