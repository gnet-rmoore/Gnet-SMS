# Custom Role Creation — Implementation Summary

See `ROLES-CUSTOM-ROLE-IMPLEMENTATION-PLAN.md` for the authoritative design. This
summary describes what actually shipped.

## Scope
School Admins can create **custom roles** for their own school. A custom role is a
school-scoped record with a name, optional description, and a curated set of
permissions. Active custom roles can be assigned to staff, and their permissions
resolve into login capabilities, sidebar navigation, and route guards.

> Note: an older version of this summary described `Tenant`/`Role`/`RoleRelation`
> models, `JSONB`, role inheritance, and super-admin-only routing. Those were never
> part of the shipped code and have been removed from the design. `School` is the
> tenant; `CustomRole` is the only new table.

## Files

### Database — `services/identity/prisma/schema.prisma`
- Added `model CustomRole`:
  - `id`, `schoolId`, `name`, `description?`
  - `permissions Json @default("[]")`
  - `isActive`, `createdBy?`, `updatedBy?`, `createdAt`, `updatedAt`
  - `school School @relation(...)`
  - `@@unique([schoolId, name])`, `@@index([schoolId, isActive])`, `@@schema("identity")`
- Added `customRoles CustomRole[]` to `model School`.

### Backend routes — `services/identity/src/routes/userRoutes.ts`
- `GET  /api/schools/:schoolId/roles` → `listCustomRoles`
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN` | `IT_ADMIN` | `PRINCIPAL` | `VPA`)
- `POST /api/schools/:schoolId/roles` → `createCustomRole`
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN`)
- `PATCH /api/schools/:schoolId/roles/:roleId` → `updateCustomRole`
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN`)
- `DELETE /api/schools/:schoolId/roles/:roleId` → `deleteCustomRole`
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN`)
- Removed the duplicate `roles` route from `superAdminRoutes.ts` (it required
  `authenticateSuperAdmin`, which locked out School Admins).

### Backend controller — `services/identity/src/controllers/superAdminController.ts`
- `createCustomRole` delegates to `superAdminService.createCustomRole`.
- `updateCustomRole` / `deleteCustomRole` delegate to the service.
- `listCustomRoles` delegates to `superAdminService.listCustomRoles`.
- All use the shared `sendErr` helper. No direct Prisma access in the controller.

### Backend service — `services/identity/src/services/superAdminService.ts`
- `createCustomRole(schoolId, body)`:
  - trims name/description; name required, `<= 80`; description `<= 255`
  - permissions must be a non-empty subset of the curated allowlist
    (runtime `CAPABILITY_CATALOG` keys + legacy product keys)
  - dedupes and filters unknown keys
  - `prisma.customRole.create`, maps P2002 → `ROLE_NAME_EXISTS`,
    P2003 → `INVALID_SCHOOL`
- `updateCustomRole(schoolId, roleId, body)` verifies school ownership, then updates
  name/description/permissions/active state (`404 ROLE_NOT_FOUND` if absent).
- `deleteCustomRole(schoolId, roleId)` verifies school ownership and refuses to
  delete a role that is still assigned (`409 ROLE_IN_USE`).
- `listCustomRoles(schoolId)` returns roles for the school, newest first.

### Assignment + enforcement
- `services/identity/src/lib/roleChange.ts` defines `custom:<id>` values and allows
  active, same-school custom roles through `assertSchoolAdminRoleChange`.
- `userService.createStaff` / `changeUserRole` (used by staff edit and Change Role)
  validate custom roles against the school before writing `User.role`.
- `capabilityService.resolveEffective` returns the custom role’s
  `CAPABILITY_CATALOG` permissions (always including `nav.dashboard`).
- `src/constants/navByRole.ts` builds a capability-derived sidebar
  (`getNavSectionsForCapabilities`); `navSectionsForSession` and `ProtectedRoute`
  use it for custom roles.

### Permission catalog — `src/i18n/catalogs/permissions.ts`
- `PERMISSIONS_CATALOG` (8 legacy keys) + `isPermissionKey` + `PermissionKey`.
- Runtime actions/features come from `CAPABILITY_CATALOG`; the custom-role form
  merges both lists so every action and sidebar feature is selectable.
- The service allowlist mirrors both sets; `tests/custom-role.test.ts` asserts
  alignment so the two cannot silently drift.

### Frontend API — `src/features/role-access/api.ts`
- `CustomRole` type.
- `listCustomRoles(schoolId) => Promise<{ roles: CustomRole[] }>`
- `createCustomRole(schoolId, body) => Promise<{ role: CustomRole }>`
- `updateCustomRole(schoolId, roleId, body) => Promise<{ role: CustomRole }>`
- `deleteCustomRole(schoolId, roleId) => Promise<{ role: CustomRole; deleted: boolean }>`

### Frontend panel — `src/features/role-access/CustomizeRolesPanel.tsx`
- “New custom role” button toggles an inline form (name, description, active flag,
  grouped actions/features/scope checkboxes).
- Existing custom roles are listed with Edit and Delete actions and refresh after
  create/update/delete.
- “Role to customize” includes a “Custom roles” group; selecting one opens its editor.
- Custom roles also appear in the users-tab role filter and role catalog, staff
  create/edit selectors, Change Role, announcement audiences, document access
  roles, and the MFA required-roles list.

### Tests
- `tests/custom-role.test.ts` — schema, auth scoping, service validation, API/UI
  contract, assignment wiring, and catalog alignment.
- `tests/role-access.test.ts` — built-in role-change policy.
- `tests/gateway-suffix.test.ts` — `roles` suffix resolves to identity.

## Remaining Gaps
- Custom role capabilities resolve at login/session refresh; users must refresh their
  session after the definition changes.
- Custom roles are single-role assignments; there is no additive built-in + custom
  role model.
- Legacy product permission keys remain for old definitions but grant no runtime
  access.
- The implementation now covers custom role inclusion in all major role selectors:
  staff creation/edit, Change Role, role filters, announcement audiences, document
  access roles, MFA required-roles, GlobalSearch subtitles, staff task assignee
  labels, classroom addMember role selector, and profile/role display formatting.

## Verification
- `tsc --noEmit` (root) passes.
- `tsc --noEmit -p services/identity/tsconfig.json` has no errors in the touched
  files (remaining errors are pre-existing: `@aws-sdk/client-ses`, `stripe`,
  `quotaEnforcement` circular types, `capabilityService` `CapabilityOverride`).
- `tests/custom-role.test.ts`, `tests/gateway-suffix.test.ts` pass.
- `inventory:api --check` reports 680 endpoints.

## Deployment
1. Create and apply the identity Prisma migration for `CustomRole`
   (`prisma migrate dev` locally / `prisma migrate deploy` in CI). Docker only runs
   `prisma generate`, which does not create the table.
2. No other services require changes.

## Acceptance Criteria
- [x] School Admin can create a custom role with name/description/permissions.
- [x] Name unique per school (DB constraint).
- [x] Permissions validated against the allowlist.
- [x] Custom roles listed in the Customize Roles panel.
- [x] Endpoint tenant-scoped and school-admin guarded.
- [x] Active custom roles assignable in staff create/edit, Change Role, and filters.
- [x] Custom roles resolve capabilities and capability-derived nav at login.
- [x] TypeScript + source-contract tests pass.
- [ ] Migration applied in a DB-connected environment.
