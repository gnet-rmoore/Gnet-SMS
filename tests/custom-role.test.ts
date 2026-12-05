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
const api = read("src/features/role-access/api.ts");
const catalog = read("src/i18n/catalogs/permissions.ts");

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
  panel.includes("New custom role") && panel.includes("newRoleForm"),
  "Customize Roles panel shows create form"
);
assert(
  panel.includes("customRoles") && panel.includes("No custom roles yet"),
  "Customize Roles panel lists created roles"
);

// Permission catalog alignment
const keys = [...catalog.matchAll(/key:\s*"([^"]+)"/g)].map((m) => m[1]);
assert(keys.length > 0, "permission catalog has keys");
assert(keys.includes("exams.schedule.manage"), "catalog includes exam schedule manage");
assert(service.includes("exams.schedule.manage"), "service allowlist matches catalog key");

summary("custom-role");
