/**
 * Source-contract tests for custom role creation (Roles & Access).
 * Run: npx tsx tests/custom-role.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { createAssert } from "./helpers/assert.ts";

const root = process.cwd();
const { assert, summary } = createAssert();

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

const schema = read("services/identity/prisma/schema.prisma");
const userRoutes = read("services/identity/src/routes/userRoutes.ts");
const superAdminRoutes = read("services/identity/src/routes/superAdminRoutes.ts");
const service = read("services/identity/src/services/superAdminService.ts");
const controller = read("services/identity/src/controllers/superAdminController.ts");
const panel = read("src/features/role-access/CustomizeRolesPanel.tsx");
const changeRole = read("src/features/role-access/ChangeRoleModal.tsx");
const api = read("src/features/role-access/api.ts");
const catalog = read("src/i18n/catalogs/permissions.ts");
const roleChange = read("services/identity/src/lib/roleChange.ts");
const userService = read("services/identity/src/services/userService.ts");
const capabilityService = read("services/identity/src/services/capabilityService.ts");
const navByRole = read("src/constants/navByRole.ts");
const staffManagement = read("src/pages/School/StaffManagement.tsx");
const addStaffModal = read("src/features/staff-management/components/AddStaffModal.tsx");

console.log("=== custom roles ===");

// Schema
assert(/model\s+CustomRole\s*\{/.test(schema), "CustomRole model exists");
assert(
  /model\s+CustomRole\s*\{[\s\S]*?\bschoolId\s+String/.test(schema),
  "CustomRole is school-scoped"
);
assert(
  /model\s+CustomRole\s*\{[\s\S]*?permissions\s+Json/.test(schema),
  "CustomRole stores permissions as Json"
);
assert(
  /model\s+CustomRole\s*\{[\s\S]*?@@unique\(\[schoolId,\s*name\]\)/.test(schema),
  "CustomRole names are unique per school"
);
assert(
  /model\s+School\s*\{[\s\S]*?customRoles\s+CustomRole\[\]/.test(schema),
  "School exposes customRoles relation"
);

// Routes: school-admin scoped, not super-admin
assert(
  /router\.post\(\s*"\/api\/schools\/:schoolId\/roles",\s*authenticate,/.test(userRoutes),
  "POST create role uses standard authenticate (accepts school-admin tokens)"
);
assert(
  !/schools\/:schoolId\/roles[\s\S]{0,200}authenticateSuperAdmin/.test(userRoutes),
  "POST create role does not use super-admin-only auth"
);
assert(
  /router\.post\(\s*"\/api\/schools\/:schoolId\/roles",[\s\S]*?requireRoles\(\["SCHOOL_ADMIN"\]\)[\s\S]*?createCustomRole/.test(
    userRoutes
  ),
  "POST create role uses school-admin auth"
);
assert(
  /router\.get\(\s*"\/api\/schools\/:schoolId\/roles",[\s\S]*?listCustomRoles/.test(userRoutes),
  "GET list roles route exists"
);
assert(
  !/api\/schools\/:schoolId\/roles/.test(superAdminRoutes),
  "roles route is not exposed under super-admin only"
);

// Service validation
assert(
  service.includes("ROLE_PERMISSIONS_REQUIRED") && service.includes("permissions.length === 0"),
  "service requires at least one permission"
);
assert(
  service.includes("ROLE_NAME_TOO_LONG") && service.includes("ROLE_DESCRIPTION_TOO_LONG"),
  "service caps name and description length"
);
assert(
  service.includes("prisma.customRole.create"),
  "service uses the CustomRole model"
);

// Controller + API contract
assert(
  controller.includes("async listCustomRoles"),
  "controller exposes listCustomRoles"
);
assert(
  api.includes("listCustomRoles") && api.includes("CustomRole"),
  "frontend API exposes list + CustomRole type"
);
assert(
  panel.includes("New custom role") && panel.includes("roleForm"),
  "Customize Roles panel shows create form"
);
assert(
  panel.includes("customRoles") && panel.includes("No custom roles yet"),
  "Customize Roles panel lists created roles"
);

// Edit + delete lifecycle
assert(
  /router\.patch\(\s*"\/api\/schools\/:schoolId\/roles\/:roleId",[\s\S]*?requireRoles\(\["SCHOOL_ADMIN"\]\)[\s\S]*?updateCustomRole/.test(
    userRoutes
  ),
  "PATCH role route exists and is school-admin scoped"
);
assert(
  /router\.delete\(\s*"\/api\/schools\/:schoolId\/roles\/:roleId",[\s\S]*?requireRoles\(\["SCHOOL_ADMIN"\]\)[\s\S]*?deleteCustomRole/.test(
    userRoutes
  ),
  "DELETE role route exists and is school-admin scoped"
);
assert(
  service.includes("async updateCustomRole") && service.includes("async deleteCustomRole"),
  "service exposes update and delete"
);
assert(
  service.includes("findFirst({ where: { id: roleId, schoolId } })"),
  "service scopes updates/deletes to the school"
);
assert(
  controller.includes("async updateCustomRole") && controller.includes("async deleteCustomRole"),
  "controller exposes update and delete"
);
assert(
  api.includes("updateCustomRole") && api.includes("deleteCustomRole"),
  "frontend API exposes update and delete"
);
assert(
  panel.includes("openEditRole") && panel.includes("deleteCustomRole"),
  "Customize Roles panel can edit and delete roles"
);
assert(
  changeRole.includes("customRoles") && !changeRole.includes("not assignable"),
  "Change role picker lists custom roles as assignable"
);
assert(
  panel.includes("Actions, features & scope"),
  "custom role form lists actions and features"
);
assert(
  service.includes("CAPABILITY_CATALOG") && service.includes("CAPABILITY_CATALOG.map"),
  "service accepts runtime capability keys for custom roles"
);

// Assignment + enforcement wiring
assert(
  roleChange.includes("CUSTOM_ROLE_PREFIX") && roleChange.includes("customRoleIdFromValue"),
  "identity role policy recognizes custom role values"
);
assert(
  userService.includes("customRoleIdFromValue") &&
    userService.includes("prisma.customRole.findFirst"),
  "staff create/change validates custom roles against the school"
);
assert(
  capabilityService.includes("customRoleIdFromValue") &&
    capabilityService.includes("prisma.customRole.findFirst"),
  "capability resolution loads custom role permissions"
);
assert(
  navByRole.includes("getNavSectionsForCapabilities"),
  "sidebar can be derived from granted capabilities"
);
assert(
  staffManagement.includes("customRoles") && staffManagement.includes("Custom roles"),
  "staff edit and filter selectors include custom roles"
);
assert(
  addStaffModal.includes("customRoles") && addStaffModal.includes("CUSTOM_ROLE_VALUE_PREFIX"),
  "staff creation selector includes custom roles"
);

// Permission catalog alignment
const keys = [...catalog.matchAll(/key:\s*"([^"]+)"/g)].map((m) => m[1]);
assert(keys.length > 0, "permission catalog has keys");
assert(keys.includes("exams.schedule.manage"), "catalog includes exam schedule manage");
assert(service.includes("exams.schedule.manage"), "service allowlist matches catalog key");

summary("custom-role");
