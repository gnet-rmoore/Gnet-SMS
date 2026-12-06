# Implementation Plan: Custom Role Creation (Roles & Access)

## 1. Goal

Allow a School Admin to define **custom role records** for their school beyond the
built-in role enum (Teacher, Student, Parent, Admin…), scoped to the school, with a
curated permission selection.

## 2. Reality Check (Important)

An earlier draft of this plan assumed a greenfield schema (`tenants`, `roles`,
`inherit_from`, RLS, Kafka events, OpenAPI/Pact, react-hook-form). **None of that
matches this codebase.** Following it would duplicate existing models and introduce
bugs. The actual architecture is:

- **Tenant == `School`.** There is no separate `tenants` table. Do **not** add one.
- **Built-in roles are an enum** (`SCHOOL_ASSIGNABLE_ROLES` in
  `services/identity/src/lib/roleChange.ts` and the SPA mirror). Custom roles are
  **not** members of that enum.
- **Capabilities, not roles, drive access.** Runtime permissions come from
  `CAPABILITY_CATALOG` + `DEFAULT_ROLE_CAPABILITIES` + per-school
  `SchoolRoleCapabilityOverride` rows, resolved by `capabilityService`.
- **Identity owns role/capability data.** Other services never read `CustomRole`.

## 3. Current Implementation (MVP, shipped)

### 3.1 Data model — `services/identity/prisma/schema.prisma`
```
model CustomRole {
  id          String   @id @default(uuid())
  schoolId    String
  name        String
  description String?
  permissions Json     @default("[]")
  isActive    Boolean  @default(true)
  createdBy   String?
  updatedBy   String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  school School @relation(fields: [schoolId], references: [id], onDelete: Cascade)

  @@unique([schoolId, name])
  @@index([schoolId, isActive])
  @@schema("identity")
}
```
- `School.customRoles CustomRole[]` relation added.
- Case-sensitive uniqueness per school (`@@unique([schoolId, name])`).

### 3.2 API — `services/identity/src/routes/userRoutes.ts`
| Method | Path | Auth |
|--------|------|------|
| GET | `/api/schools/:schoolId/roles` | `authenticate` + `requireTenant` + `SCHOOL_ADMIN`/`IT_ADMIN` |
| POST | `/api/schools/:schoolId/roles` | `authenticate` + `requireTenant` + `SCHOOL_ADMIN` |
| PATCH | `/api/schools/:schoolId/roles/:roleId` | `authenticate` + `requireTenant` + `SCHOOL_ADMIN` |
| DELETE | `/api/schools/:schoolId/roles/:roleId` | `authenticate` + `requireTenant` + `SCHOOL_ADMIN` |

- Gateway maps the `roles` school-suffix to the **identity** service.
- Handlers: `superAdminController.listCustomRoles` / `createCustomRole`
  (naming is legacy; they are tenant-scoped, not platform-only).

### 3.3 Service validation — `superAdminService.createCustomRole`
- Trims `name` / `description`.
- Name required, `<= 80` chars; description `<= 255` chars.
- Permissions must be a non-empty subset of the curated allowlist: runtime
  `CAPABILITY_CATALOG` keys (actions + sidebar features) plus the legacy product keys
  mirrored in `src/i18n/catalogs/permissions.ts`.
- Duplicate name → `409 ROLE_NAME_EXISTS`; unknown school → `400 INVALID_SCHOOL`.
- `updateCustomRole` / `deleteCustomRole` first verify the role belongs to the
  `:schoolId` tenant, then update/delete by id.

### 3.4 Frontend — `src/features/role-access/CustomizeRolesPanel.tsx`
- “New custom role” button renders an inline form (name, description, active flag,
  grouped actions/features/scope checkboxes).
- Created roles are listed in a “Custom roles” section with Edit and Delete actions.
- “Role to customize” includes a “Custom roles” group; selecting one opens its editor.
- The role catalog on the users tab previews custom roles and their selected
  capabilities.
- Active custom roles are assignable everywhere a staff role is chosen.

### 3.5 Assignment and enforcement
- A custom role is stored on `User.role` as `custom:<roleId>`.
- Staff creation (`POST /api/schools/:schoolId/staff`) and staff edit / Change Role
  (`PATCH /api/users/:userId`, `PATCH /api/users/:userId/role`) accept active custom
  roles that belong to the same school.
- `capabilityService.resolveEffective` resolves `custom:<roleId>` to the role’s saved
  `CAPABILITY_CATALOG` permissions (plus `nav.dashboard`), so login/session
  capabilities already reflect the custom role.
- The SPA builds its sidebar for custom roles from the granted `nav.*` capabilities
  (`getNavSectionsForCapabilities`), and `ProtectedRoute` checks those capabilities
  instead of the static built-in role allowlist.
- Inactive custom roles are hidden from pickers; deleting a role that is still
  assigned returns `409 ROLE_IN_USE`.

### 3.6 Tests
- `tests/custom-role.test.ts` — schema/route/service/UI/contract guards.
- `tests/role-access.test.ts` — built-in role-change policy.
- `tests/gateway-suffix.test.ts` — `roles` suffix routed to identity.

## 4. Remaining Gaps

- Custom role permissions are resolved at login/session refresh; users must refresh
  their session after a role definition changes.
- Custom roles are single-role assignments. There is no additive built-in role +
  custom role model; assign whichever single role the user should have.
- Legacy product permission keys are preserved for old role definitions but grant no
  runtime access; re-save the role with capability keys to make it effective.
- Custom roles are now included in all major role selectors: staff creation/edit,
  Change Role, role filters/audiences, announcement target roles, document access
  roles, MFA required-roles, GlobalSearch subtitles, staff task assignee labels,
  classroom addMember role selectors, and profile/role display formatting.

## 5. Deployment Checklist
- [ ] Create + apply the identity Prisma migration for `CustomRole`
      (`prisma migrate dev` / `deploy`). `prisma generate` alone does not create the
      table.
- [ ] Confirm `roles` suffix still maps to identity in the gateway.
- [ ] Run `tsc --noEmit`, `tests/custom-role.test.ts`, `tests/role-access.test.ts`,
      `tests/gateway-suffix.test.ts`, and `inventory:api --check`.

## 6. Acceptance Criteria
- [x] School Admin can create a custom role with name, description, permissions.
- [x] School Admin can edit, deactivate, and delete custom roles for their school.
- [x] Custom roles appear in Roles & Access selectors and the role catalog.
- [x] Names are unique per school (DB constraint).
- [x] Permission input is validated against a curated allowlist (actions + features).
- [x] Created roles are visible in the Customize Roles panel.
- [x] Endpoint is tenant-scoped and school-admin guarded.
- [x] Active custom roles are assignable in staff creation, staff edit, Change Role,
      and role filters/audiences.
- [x] Custom roles resolve capabilities and a capability-derived sidebar at login.
- [x] TypeScript compiles; source-contract tests pass.
- [ ] Migration applied in a DB-connected environment.

## 7. Risks
| Risk | Mitigation |
|------|------------|
| Assigning a role that grants no useful access | Form requires at least one capability; `nav.dashboard` is always granted. |
| Schema drift / missing migration | Deployment checklist requires an applied migration before use. |
| Permission catalog drift (UI vs service) | Allowlist duplicated in service + catalog; `tests/custom-role.test.ts` asserts alignment. |
| Re-introducing a duplicate `Tenant`/`Role` model | This plan explicitly forbids it; `School` is the tenant. |
| Deleting a role that users still hold | Delete returns `409 ROLE_IN_USE` until affected users are reassigned. |
| Route accidentally re-exposed as super-admin-only | `tests/custom-role.test.ts` asserts it is not in `superAdminRoutes`. |
