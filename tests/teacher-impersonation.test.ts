/**
 * Teacher impersonation - pure rules and catalog defaults.
 * Run: npx tsx tests/teacher-impersonation.test.ts
 */
import { createAssert } from "./helpers/assert.ts";
import {
  IMPERSONATE_TEACHER_CAPABILITY,
  canImpersonateTeacher,
  clampMinutes,
} from "../services/identity/src/domain/teacherImpersonation.ts";
import {
  impersonationClaimsForRefresh,
  remainingImpersonationSeconds,
} from "../services/identity/src/domain/impersonationSession.ts";
import {
  DEFAULT_ROLE_CAPABILITIES as IDENTITY_DEFAULTS,
} from "../services/identity/src/lib/capabilities.ts";
import { DEFAULT_ROLE_CAPABILITIES as SPA_DEFAULTS } from "../src/lib/capabilities.ts";
import {
  requireCapability,
  requireNotImpersonating,
  requireRoles,
  requireTenant,
} from "../services/shared/src/middleware/auth.ts";
import {
  SUPER_ADMIN_IMPERSONATION_END,
  impersonationEndPath,
  isImpersonationExpired,
} from "../src/lib/impersonation.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" TEACHER IMPERSONATION - PURE RULES");
console.log("=========================================\n");

const actor = {
  id: "admin-1",
  role: "SCHOOL_ADMIN",
  schoolId: "school-1",
  impersonatedBy: null as string | null,
  capabilities: [IMPERSONATE_TEACHER_CAPABILITY] as string[] | null,
};
const teacher = {
  id: "teacher-1",
  role: "TEACHER",
  schoolId: "school-1",
  isActive: true,
};

const base = { requestedSchoolId: "school-1", schoolLoginAllowed: true };

assert(
  canImpersonateTeacher({ actor, target: teacher, ...base }).ok === true,
  "a capable admin can impersonate an active teacher of their school"
);
assert(
  canImpersonateTeacher({ actor: { ...actor, capabilities: [] }, target: teacher, ...base })
    .ok === false,
  "a JWT without the capability is refused (no role fallback when caps exist)"
);
assert(
  canImpersonateTeacher({ actor: { ...actor, capabilities: null }, target: teacher, ...base })
    .ok === true,
  "legacy tokens fall back to the role list"
);
assert(
  canImpersonateTeacher({ actor: { ...actor, capabilities: null, role: "TEACHER" }, target: teacher, ...base })
    .ok === false,
  "a teacher cannot impersonate without the capability"
);

const nested = canImpersonateTeacher({
  actor: { ...actor, impersonatedBy: "sa-1" },
  target: teacher,
  ...base,
});
assert(
  nested.ok === false && nested.code === "IMPERSONATION_NESTED",
  "nested impersonation is refused"
);
const self = canImpersonateTeacher({
  actor: { ...actor, id: teacher.id },
  target: teacher,
  ...base,
});
assert(self.ok === false && self.code === "SELF_IMPERSONATION", "self-impersonation is refused");
const notTeacher = canImpersonateTeacher({
  actor,
  target: { ...teacher, role: "STUDENT" },
  ...base,
});
assert(
  notTeacher.ok === false && notTeacher.code === "TEACHER_NOT_FOUND",
  "non-teacher targets are refused with the generic not-found code"
);
const inactive = canImpersonateTeacher({
  actor,
  target: { ...teacher, isActive: false },
  ...base,
});
assert(
  inactive.ok === false && inactive.code === "TEACHER_NOT_FOUND",
  "inactive teachers are refused without revealing the state"
);
const otherSchoolTarget = canImpersonateTeacher({
  actor,
  target: { ...teacher, schoolId: "school-2" },
  ...base,
});
assert(otherSchoolTarget.ok === false, "a teacher of another school is refused");
const crossTenant = canImpersonateTeacher({
  actor: { ...actor, schoolId: "school-2" },
  target: teacher,
  ...base,
});
assert(
  crossTenant.ok === false && crossTenant.code === "CROSS_TENANT",
  "cross-tenant actors are refused"
);
const suspended = canImpersonateTeacher({
  actor,
  target: teacher,
  requestedSchoolId: "school-1",
  schoolLoginAllowed: false,
});
assert(
  suspended.ok === false && suspended.code === "SCHOOL_NOT_LOGIN_ALLOWED",
  "a suspended school cannot be impersonated into"
);
const superAdmin = canImpersonateTeacher({
  actor: { ...actor, role: "SUPER_ADMIN", capabilities: [] },
  target: teacher,
  ...base,
});
assert(
  superAdmin.ok === false && superAdmin.code === "USE_PLATFORM_IMPERSONATION",
  "Super Admin is routed to the platform tools instead of bypassing operator sub-role checks"
);

for (const role of ["STUDENT", "PARENT", "API_CLIENT"]) {
  const denied = canImpersonateTeacher({
    actor: { ...actor, role, capabilities: [IMPERSONATE_TEACHER_CAPABILITY] },
    target: teacher,
    ...base,
  });
  assert(
    denied.ok === false && denied.code === "FORBIDDEN",
    `${role} cannot impersonate even when a custom role grants the capability`
  );
}

const now = Date.parse("2026-01-01T00:00:00.000Z");
assert(remainingImpersonationSeconds(null, now) === null, "a normal session has no impersonation window");
assert(
  remainingImpersonationSeconds(
    { impersonatedBy: "sa-1", impersonationExpiresAt: "2026-01-01T00:10:00.000Z" },
    now
  ) === 600,
  "the remaining window is computed from the original expiry"
);
assert(
  remainingImpersonationSeconds(
    { impersonatedBy: "sa-1", impersonationExpiresAt: "2025-12-31T23:59:00.000Z" },
    now
  )! <= 0,
  "a past expiry yields no remaining time"
);
assert(
  remainingImpersonationSeconds({ impersonatedBy: "sa-1" }, now) === 0,
  "a missing expiry is treated as expired instead of being extended"
);
const refreshClaims = impersonationClaimsForRefresh({
  impersonatedBy: "sa-1",
  impersonationId: "imp-1",
  impersonationExpiresAt: "2026-01-01T00:10:00.000Z",
});
assert(
  refreshClaims?.impersonatedBy === "sa-1" && refreshClaims?.impersonationId === "imp-1",
  "refreshing keeps the impersonator and correlation id"
);
assert(impersonationClaimsForRefresh(null) === null, "normal sessions refresh without claims");

function runGuard(guard: any, user: any, extra: Record<string, any> = {}) {
  let status: number | null = null;
  let passed = false;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json() {
      return this;
    },
  };
  guard({ user, ...extra }, res as any, () => {
    passed = true;
  });
  return { status, passed };
}

const platformUser = {
  id: "t1",
  role: "TEACHER",
  schoolId: "school-2",
  impersonatedBy: "sa-1",
  impersonationScope: "PLATFORM",
  capabilities: [] as string[],
};
const schoolUser = {
  id: "t1",
  role: "TEACHER",
  schoolId: "school-2",
  impersonatedBy: "principal-1",
  capabilities: [] as string[],
};

assert(runGuard(requireNotImpersonating, {}).passed, "normal sessions pass the impersonation guard");
assert(
  runGuard(requireNotImpersonating, { impersonatedBy: "sa-1" }).status === 403,
  "school-level impersonation is blocked from credential changes"
);
assert(
  runGuard(requireNotImpersonating, { impersonatedBy: "sa-1", impersonationScope: "SCHOOL" })
    .status === 403,
  "an explicit school scope stays blocked"
);
assert(
  runGuard(requireNotImpersonating, platformUser).passed,
  "Super Admin impersonation keeps full operator rights"
);
assert(
  runGuard(requireRoles(["SCHOOL_ADMIN"]), platformUser).passed,
  "platform impersonation bypasses role allow-lists"
);
assert(
  !runGuard(requireRoles(["SCHOOL_ADMIN"]), schoolUser).passed,
  "school impersonation still obeys role allow-lists"
);
assert(
  runGuard(requireCapability("action.fees.manage", []), platformUser).passed,
  "platform impersonation bypasses capability checks"
);
assert(
  !runGuard(requireCapability("action.fees.manage", []), schoolUser).passed,
  "school impersonation still obeys capability checks"
);
assert(
  runGuard(requireTenant, platformUser, { params: { schoolId: "other-school" } }).passed,
  "platform impersonation can reach any tenant"
);
assert(
  !runGuard(requireTenant, schoolUser, { params: { schoolId: "other-school" } }).passed,
  "school impersonation stays tenant-scoped"
);
assert(
  impersonationClaimsForRefresh({
    impersonatedBy: "sa-1",
    impersonationScope: "PLATFORM",
  })?.impersonationScope === "PLATFORM",
  "the platform scope survives a session refresh"
);

assert(clampMinutes(5) === 15, "minutes clamp to the 15 min floor");
assert(clampMinutes(500) === 120, "minutes clamp to the 120 min ceiling");
assert(clampMinutes(30) === 30, "a valid duration is kept");
assert(clampMinutes(undefined) === 30, "the default duration is 30 minutes");
assert(clampMinutes("abc") === 30, "a non-numeric duration falls back to 30");

assert(
  impersonationEndPath(null) === SUPER_ADMIN_IMPERSONATION_END,
  "legacy sessions end at the Super Admin endpoint"
);
assert(
  impersonationEndPath({ endPath: "/api/schools/s1/impersonation/end" }) ===
    "/api/schools/s1/impersonation/end",
  "school sessions use their own end path"
);
assert(isImpersonationExpired({ expiresAt: "2000-01-01T00:00:00.000Z" }) === true, "past expiry is expired");
assert(isImpersonationExpired({ expiresAt: "2999-01-01T00:00:00.000Z" }) === false, "future expiry is live");
assert(isImpersonationExpired({ expiresAt: "not-a-date" }) === true, "an invalid expiry is treated as expired");
assert(isImpersonationExpired({}) === false, "missing expiry is not expired");

for (const [label, defaults] of [
  ["identity", IDENTITY_DEFAULTS],
  ["SPA", SPA_DEFAULTS],
] as const) {
  for (const role of ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"]) {
    assert(
      (defaults[role] || []).includes(IMPERSONATE_TEACHER_CAPABILITY),
      `${label} defaults grant impersonation to ${role}`
    );
  }
  assert(
    !(defaults.TEACHER || []).includes(IMPERSONATE_TEACHER_CAPABILITY),
    `${label} defaults never grant impersonation to TEACHER`
  );
  assert(
    (defaults.VPI || []).includes("nav.staff"),
    `${label} defaults let VPI reach the Staff page`
  );
}

summary("teacher-impersonation");
