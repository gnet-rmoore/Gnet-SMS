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

- Gateway maps the `roles` school-suffix to the **identity** service.
- Handlers: `superAdminController.listCustomRoles` / `createCustomRole`
  (naming is legacy; they are tenant-scoped, not platform-only).

### 3.3 Service validation — `superAdminService.createCustomRole`
- Trims `name` / `description`.
- Name required, `<= 80` chars; description `<= 255` chars.
- Permissions must be a non-empty subset of the curated allowlist
  (mirrors `src/i18n/catalogs/permissions.ts`).
- Duplicate name → `409 ROLE_NAME_EXISTS`; unknown school → `400 INVALID_SCHOOL`.

### 3.4 Frontend — `src/features/role-access/CustomizeRolesPanel.tsx`
- “New custom role” button renders an inline form (name, description, permission
  checkboxes).
- Created roles are listed in a “Custom roles” section and refreshed after create.
- The panel states plainly that custom roles are **definitions only** today.

### 3.5 Tests
- `tests/custom-role.test.ts` — schema/route/service/UI/contract guards.
- `tests/gateway-suffix.test.ts` — `roles` suffix routed to identity.

## 4. Known Gap (must be closed before claiming full feature parity)

**Custom roles do not yet affect authorization or user assignment.** Creating one
writes a record that is not referenced by login, JWT, nav, or route guards. This is
intentional for the MVP but must not be presented to users as access-changing.

Closing the gap is a larger, separate piece of work:
1. Add assignment (e.g. `User.customRoleId` or a join table) and surface it in the
   Change Role flow.
2. Make the auth/session layer resolve capabilities for custom roles (either by
   mapping custom permissions into `CAPABILITY_CATALOG` keys or by translating them).
3. Decide how custom role + built-in role combine, and how nav/route guards consume
   it. This touches the SPA nav (`navByRole`) and every `requireRoles`/capability
   guard, so it needs its own migration + rollout plan.
4. Migration/backfill for any new columns and defaults for existing users.

Do **not** implement the above piecemeal inside this feature without a lease from a
staff engineer; it is cross-cutting.

## 5. Deployment Checklist
- [ ] Create + apply the identity Prisma migration for `CustomRole`
      (`prisma migrate dev` / `deploy`). `prisma generate` alone does not create the
      table.
- [ ] Confirm `roles` suffix still maps to identity in the gateway.
- [ ] Run `tsc --noEmit`, `tests/custom-role.test.ts`, `tests/gateway-suffix.test.ts`,
      and `inventory:api --check`.

## 6. Acceptance Criteria (MVP)
- [x] School Admin can create a custom role with name, description, permissions.
- [x] Names are unique per school (DB constraint).
- [x] Permission input is validated against a curated allowlist.
- [x] Created roles are visible in the Customize Roles panel.
- [x] Endpoint is tenant-scoped and school-admin guarded.
- [x] TypeScript compiles; source-contract tests pass.
- [ ] Migration applied in a DB-connected environment.
- [ ] Authorization integration (Section 4) — future work.

## 7. Risks
| Risk | Mitigation |
|------|------------|
| Misleading users into thinking custom roles grant access | UI copy states roles are definitions only until Section 4 lands. |
| Schema drift / missing migration | Deployment checklist requires an applied migration before use. |
| Permission catalog drift (UI vs service) | Allowlist duplicated in service + catalog; `tests/custom-role.test.ts` asserts alignment. |
| Re-introducing a duplicate `Tenant`/`Role` model | This plan explicitly forbids it; `School` is the tenant. |
| Route accidentally re-exposed as super-admin-only | `tests/custom-role.test.ts` asserts it is not in `superAdminRoutes`. |
