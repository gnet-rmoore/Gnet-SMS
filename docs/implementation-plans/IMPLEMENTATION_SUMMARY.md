# Custom Role Creation — Implementation Summary

See `ROLES-CUSTOM-ROLE-IMPLEMENTATION-PLAN.md` for the authoritative design and the
known gap. This summary describes what actually shipped.

## Scope
School Admins can create **custom role definitions** for their own school. A custom
role is a school-scoped record with a name, optional description, and a curated set
of permissions. **It does not yet change what a user can access** (see Gap below).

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
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN` | `IT_ADMIN`)
- `POST /api/schools/:schoolId/roles` → `createCustomRole`
  (`authenticate`, `requireTenant`, `SCHOOL_ADMIN`)
- Removed the duplicate `roles` route from `superAdminRoutes.ts` (it required
  `authenticateSuperAdmin`, which locked out School Admins).

### Backend controller — `services/identity/src/controllers/superAdminController.ts`
- `createCustomRole` delegates to `superAdminService.createCustomRole`.
- `listCustomRoles` delegates to `superAdminService.listCustomRoles`.
- Both use the shared `sendErr` helper. No direct Prisma access in the controller.

### Backend service — `services/identity/src/services/superAdminService.ts`
- `createCustomRole(schoolId, body)`:
  - trims name/description; name required, `<= 80`; description `<= 255`
  - permissions must be a non-empty subset of the curated allowlist
  - dedupes and filters unknown keys
  - `prisma.customRole.create`, maps P2002 → `ROLE_NAME_EXISTS`,
    P2003 → `INVALID_SCHOOL`
- `listCustomRoles(schoolId)` returns roles for the school, newest first.

### Permission catalog — `src/i18n/catalogs/permissions.ts`
- `PERMISSIONS_CATALOG` (8 keys) + `isPermissionKey` + `PermissionKey`.
- The service allowlist mirrors these keys; `tests/custom-role.test.ts` asserts
  alignment so the two cannot silently drift.
- These keys are **not** the same as runtime `CAPABILITY_CATALOG` keys. They are a
  product-facing selection set, not enforcement keys (see Gap).

### Frontend API — `src/features/role-access/api.ts`
- `CustomRole` type.
- `listCustomRoles(schoolId) => Promise<{ roles: CustomRole[] }>`
- `createCustomRole(schoolId, body) => Promise<{ role: CustomRole }>`

### Frontend panel — `src/features/role-access/CustomizeRolesPanel.tsx`
- “New custom role” button toggles an inline form (name, description, permission
  checkboxes).
- Existing custom roles are loaded on mount and listed with their permissions and
  active state; the list refreshes after creation.
- Copy states custom roles are definitions only until authorization integration lands.

### Tests
- `tests/custom-role.test.ts` — schema, auth scoping, service validation, API/UI
  contract, and catalog alignment (18 assertions).
- `tests/gateway-suffix.test.ts` — `roles` suffix resolves to identity.

## Gap
Custom roles are **not** assignable and **not** enforced. They are not referenced by
login, JWT, nav, or route guards. Closing this requires assignment storage plus
capability resolution for custom roles across identity and the SPA — tracked in
Section 4 of the plan. The UI is explicit that creating a role does not yet grant
access.

## Verification
- `tsc --noEmit` (root) passes.
- `tsc --noEmit -p services/identity/tsconfig.json` has no errors in the touched
  files (remaining errors are pre-existing: `@aws-sdk/client-ses`, `stripe`,
  `quotaEnforcement` circular types, `capabilityService` `CapabilityOverride`).
- `tests/custom-role.test.ts`, `tests/gateway-suffix.test.ts` pass.
- `inventory:api --check` reports 678 endpoints.

## Deployment
1. Create and apply the identity Prisma migration for `CustomRole`
   (`prisma migrate dev` locally / `prisma migrate deploy` in CI). Docker only runs
   `prisma generate`, which does not create the table.
2. No other services require changes.

## Acceptance Criteria (MVP)
- [x] School Admin can create a custom role with name/description/permissions.
- [x] Name unique per school (DB constraint).
- [x] Permissions validated against the allowlist.
- [x] Custom roles listed in the Customize Roles panel.
- [x] Endpoint tenant-scoped and school-admin guarded.
- [x] TypeScript + source-contract tests pass.
- [ ] Migration applied in a DB-connected environment.
- [ ] Authorization integration (Gap) — future work.
