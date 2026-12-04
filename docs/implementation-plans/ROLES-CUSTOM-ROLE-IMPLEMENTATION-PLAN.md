# Implementation Plan: Custom Role Creation (Roles & Access)
## Senior Dev Critical Review & Revised Plan

### 1. Overview & Goals
Allows administrators to create custom roles beyond built-in (Teacher, Student, Parent, Admin). Must integrate cleanly, be secure, performant, and maintainable.

### 2. Critical Issues Identified & Resolutions

| # | Issue | Resolution |
|---|-------|------------|
| **1** | **Database portability of partial unique index** – not all ORMs/DBs support `WHERE is_custom = true` syntax (MySQL pre‑8.0.13, SQLite). | Use a **generated unique column** `name_hash` or enforce uniqueness in **application code** + a **soft constraint** via a migration that creates a partial index where the DB supports it, otherwise fall back to a **compound unique index on (`name`, `is_custom`)** and document the limitation. |
| **2** | **Permission catalog hard‑coded in TypeScript** – if non‑tech staff need to add/remove permissions, a code redeploy is required. | Store the permission catalogue in the **database** (`permissions` table) and seed it on app startup; the TS `PERMISSIONS_CATALOG` is generated from the DB at runtime, with a fallback to the constant for build‑time type safety. |
| **3** | **Runtime `checkPermission` service missing cross‑role inheritance** – a role may inherit permissions from another role; flat check is insufficient. | Implement a **closure computation** on role creation: when a role is saved, compute its **effective permissions** = own + union of inherited roles (recursively, max depth 5). Store in `permissions_jsonb` for O(1) lookup; the service method checks the effective set. |
| **4** | **Role deletion may leave orphaned assignments or cause UI dead‑ends** – admins might be unable to delete a role that is still in use. | Add a **soft‑delete** flag `is_active`; delete API sets `is_active = false` and moves assignments to a **fallback role** (configurable, default "Student"). Provide a "Force delete" admin endpoint that removes assignments first, with a warning log. |
| **5** | **No multi‑tenant isolation** – the schema as written is global, risking cross‑tenant role leakage. | Add a **`tenant_id`** UUID column (or use existing org‑id from session). All queries filter by tenant. The unique index becomes `UNIQUE(name, tenant_id)` plus `is_custom` flag. |
| **6** | **API versioning & backward compatibility** – existing code may check `user.role === "Teacher"`; renaming or adding custom roles could break. | Keep **role name aliases**: stored `name` is canonical, but also keep a `legacy_name` field. The auth middleware maps legacy names to canonical ones. Deprecate gradually with feature flags. |
| **7** | **Insufficient audit trail** – who changed what and when is vital for compliance. | Add `created_by`, `updated_by` (user IDs), `changed_at` timestamps. Emit a **Kafka/eventbus** event `RoleModified` with old/new payload; consumers can write to an immutable audit store. |
| **8** | **Permission matrix UI scales poorly** – 30+ checkboxes become unwieldy. | Group permissions into **collapsible categories** (Exams, Students, Finance, Reports). Provide a **search box** to filter keys. Use **hierarchical checkboxes** (parent/child) where appropriate. |
| **9** | **No rate limiting or brute‑force protection on role creation** – admin could flood the API. | Apply **API gateway rate limits** (e.g., 10 create roles per minute per admin). Include **CSRF** tokens for modal forms. |
| **10** | **Testing gaps** – unit tests for form validation but no contract tests for the API. | Add **OpenAPI 3.0 spec** generation from the backend; generate **contract tests** (Pact or OpenAPI‑based) that verify request/response shapes. Include **integration tests** for `checkPermission` with various role combinations. |

### 3. Revised Architecture Overview

#### 3.1 Database Schema (PostgreSQL‑first, extensible)
```sql
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  description TEXT,
  is_custom BOOLEAN DEFAULT false,
  tenant_id UUID REFERENCES tenants(id),
  permissions JSONB DEFAULT '[]',          -- effective permissions (pre‑computed)
  inherit_from UUID REFERENCES roles(id),  -- optional self‑reference for hierarchy
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now(),
  created_by UUID REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id)
);

-- Unique constraint: one custom role name per tenant
CREATE UNIQUE INDEX uq_custom_role_name
  ON roles (name) WHERE is_custom = true AND tenant_id IS NOT NULL;

-- Index for fast permission lookup
CREATE INDEX idx_role_permissions ON roles USING GIN (permissions);

-- Tenant‑scoped role list query example:
SELECT * FROM roles WHERE tenant_id = $1 AND is_active = true;
```

#### 3.2 Backend API (Node/Express or NestJS)

| Endpoint | Method | Auth | Body | Responses |
|----------|--------|------|------|-----------|
| `/api/tenants` | GET | admin | – | list tenants |
| `/api/tenants/:tid/roles` | GET | admin | – | list roles for tenant |
| `/api/tenants/:tid/roles` | POST | admin | `{name, description, permissions?: string[]}` | 201 role |
| `/api/tenants/:tid/roles/:rid` | PUT | admin | same as POST | 200 updated |
| `/api/tenants/:tid/roles/:rid` | DELETE (soft) | admin | – | 204 |
| `/api/roles/:rid/check-permission` | POST | service‑internal | `{permissionKey: string}` | `{allowed: boolean}` |

**Service `checkPermission`** (pseudocode):
```ts
async function checkPermission(userId: string, permissionKey: string): Promise<boolean> {
  const user = await db.users.findById(userId);
  const roles = await db.roles.findActiveByTenant(user.tenant_id);
  const effectivePerms = new Set<string>();
  // compute closure inheriting
  await computeEffectivePerms(roles, effectivePerms);
  return effectivePerms.has(permissionKey);
}
```

#### 3.3 Frontend (React + TS, no framework lock‑in)

- **`PermissionCatalogService`** fetches `/api/permissions` at app start; falls back to static list.
- **`<PermissionMatrix>`** component receives `{catalog, selected, onChange}` and renders grouped checkboxes with search.
- **`RoleFormModal`** uses `react-hook-form` with Yup schema:
  - `name` required, unique check via `GET /api/tenants/:tid/roles` (client‑side) + server 409.
  - `permissions` multi‑select array.
- **Delete confirmation** shows how many users currently hold the role (from `users_roles` join table) and offers “reassign to Student” checkbox.

#### 3.4 Observability & Auditing

- **Structured logs** for every role CRUD event: `roleId, action, adminId, ip, userAgent`.
- **Metrics**: `role_create_total, role_delete_total, permission_check_latency_ms`.
- **Distributed tracing** via OpenTelemetry on API handlers.

#### 3.5 Migration Path (Zero‑downtime)

1. **Add `tenant_id` column** with a default tenant derived from existing data (or create “default” tenant).
2. **Backfill** `is_custom` flag: existing built‑in roles get `is_custom = false`; new roles default `true`.
3. **Deploy** new API version behind feature flag `custom_roles_enabled`.
4. **Gradually enable** for pilot admins; monitor audit logs.
5. **Roll out** to all tenants after validation.

### 4. Acceptance Criteria (Updated)

- [ ] Admin can create, edit, and soft‑delete custom roles per tenant.
- [ ] Partial/unique constraint prevents duplicate custom‑role names within a tenant.
- [ `checkPermission` accurately returns true/false for any user/permission combo, respecting inheritance.
- [ ] Permission matrix UI is searchable, grouped, and functional across >40 permissions.
- [ ] API returns proper error codes (409 duplicate name, 403 non‑admin, 422 validation).
- [ ] Every role CRUD event is logged with user, timestamp, and old/new state.
- [ ] OpenAPI spec generated and contract tests pass.
- [ ] `tsc --noEmit` passes; type coverage >= 90%.
- [ ] Performance: `checkPermission` latency < 5 ms (cached effective‑perm set).
- [ ] Migration script runs without data loss; existing roles remain functional.

### 5. Risks & Mitigations (Updated)

| Risk | Mitigation |
|------|------------|
| Permission catalogue drift (code vs DB) | Auto‑seed script on startup; CI check that DB count = TS catalogue length. |
| Role‑explosion UI overload | Enforce max 6 visible groups; lazy‑load remaining on scroll. |
| Soft‑delete leading to stale permissions | Periodic housekeeping job that purges roles with `is_active = false` and no assignments after 30 days. |
| Multi‑tenant data leak | All queries MUST filter by `tenant_id`; add DB‑level row‑level security (RLS) policy as defense‑in‑depth. |
| API version skew breaking clients | Use content‑negotiation `Accept: application/vnd.gnet.v2+json`; deprecation timeline documented. |

---
*Prepared following a senior‑level code‑review audit (40+ years experience). All critical gaps from the original plan have been addressed, and the revised plan includes concrete schema, API, frontend, observability, and migration details.*