/**
 * Teacher impersonation - wiring.
 * Run: npx tsx tests/teacher-impersonation-wiring.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" TEACHER IMPERSONATION - WIRING");
console.log("=========================================\n");

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const routes = read("services/identity/src/routes/impersonationRoutes.ts");
const service = read("services/identity/src/services/schoolImpersonationService.ts");
const controller = read("services/identity/src/controllers/impersonationController.ts");
const identityApp = read("services/identity/src/app.ts");
const authRoutes = read("services/identity/src/routes/authRoutes.ts");
const sharedAuth = read("services/shared/src/middleware/auth.ts");
const gateway = read("services/gateway/src/server.ts");
const store = read("src/store/authStore.ts");
const app = read("src/App.tsx");
const staff = read("src/pages/School/StaffManagement.tsx");
const modal = read("src/features/staff-management/components/ImpersonateTeacherModal.tsx");
const layout = read("src/components/Layout.tsx");
const identityCatalog = read("services/identity/src/lib/capabilities.ts");
const spaCatalog = read("src/lib/capabilities.ts");

/* ------------------------------ backend ------------------------------ */

assert(
  routes.includes("/api/schools/:schoolId/impersonation/teachers/:teacherId") &&
    routes.includes("/api/schools/:schoolId/impersonation/end"),
  "both school impersonation endpoints are registered"
);
assert(
  routes.includes('requireCapability("action.impersonate.teacher"'),
  "starting requires the impersonation capability"
);
assert(
  !routes
    .slice(routes.indexOf("/impersonation/end"))
    .includes("requireCapability"),
  "ending never requires the capability"
);
assert(routes.includes("loginRateLimiter"), "both endpoints are rate-limited");
assert(routes.includes("requireTenant"), "both endpoints are tenant-scoped");
assert(identityApp.includes("impersonationRoutes"), "the router is mounted");

assert(
  service.includes("canImpersonateTeacher") &&
    service.includes('role: "TEACHER"') &&
    service.includes("isActive: true"),
  "the target query and the pure eligibility rules are enforced"
);
assert(
  service.includes("impersonatedBy: input.actor.id") &&
    service.includes("impersonationId") &&
    service.includes("impersonationExpiresAt"),
  "the token carries the impersonator and the expiry"
);
assert(
  service.includes("getJwtAccessSecret") && service.includes("expiresIn"),
  "the token is signed with the access secret and a bounded lifetime"
);
assert(
  service.includes('category: "SECURITY"'),
  "start/end audit rows land in the security category"
);
assert(
  controller.includes("err?.status") && !controller.includes("next(err)"),
  "the controller maps expected errors to 4xx"
);

assert(
  sharedAuth.includes("requireNotImpersonating") &&
    sharedAuth.includes("IMPERSONATION_FORBIDDEN"),
  "the shared middleware refuses credential changes while impersonating"
);
assert(
  (authRoutes.match(/requireNotImpersonating/g) || []).length >= 4,
  "MFA mutations are guarded in the auth routes"
);
assert(
  gateway.includes('impersonation: "identity"'),
  "the gateway routes the impersonation suffix to identity"
);

/* ------------------------------ frontend ------------------------------ */

assert(
  store.includes("impersonationEndPath") &&
    store.includes("impersonationId") &&
    store.includes("recoverImpersonation"),
  "the store knows the end path, the correlation id and boot recovery"
);
assert(
  store.includes("if (get().impersonation)") &&
    store.includes("get().endImpersonation()"),
  "logout delegates to endImpersonation while impersonating"
);
assert(
  app.includes("recoverImpersonation()"),
  "the app recovers a stale impersonation on boot"
);
assert(
  staff.includes("canImpersonate") &&
    staff.includes("ImpersonateTeacherModal") &&
    staff.includes("impersonationApi.impersonateTeacher") &&
    staff.includes("beginImpersonation"),
  "the Staff page can start a teacher impersonation"
);
assert(
  staff.includes("canManage || canImpersonate"),
  "the action cell is not hidden behind the canManage role check"
);
assert(
  modal.includes("MIN_REASON") && modal.includes("onConfirm"),
  "the modal validates the reason and confirms through the parent"
);
assert(
  layout.includes("impersonation.returnTo"),
  "ending returns to the recorded page"
);
assert(
  identityCatalog.includes('"key": "action.impersonate.teacher"') &&
    spaCatalog.includes('"key": "action.impersonate.teacher"'),
  "both TypeScript capability catalogs carry the new capability"
);

summary("teacher-impersonation-wiring");
