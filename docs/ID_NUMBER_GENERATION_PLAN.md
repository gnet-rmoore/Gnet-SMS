# Identity Number Generation Implementation Plan

Status: implemented on 2026-11-29 (schema, allocator, creation paths, settings API/UI, tests, and docs).

## 1. Objective

Implement separate, configurable, concurrency-safe identity number generation for **Students** and **Staff**, and expose the rule configuration through a new **Identity Numbers** tab in the school admin settings page.

The new system must:

- generate student numbers and staff numbers from independent rules and independent counters;
- keep all existing identity numbers unchanged;
- preserve the current student-number behavior by default;
- start generating staff numbers where staff IDs are currently left blank;
- let `SCHOOL_ADMIN` and `IT_ADMIN` configure prefix, start, step, padding, and suffix per school and per identity kind;
- remain unique under concurrent creation and across bulk imports;
- keep manual/supplied IDs valid so bulk import and returning-student lookup continue to work.

## 2. Current state audit

### 2.1 Student IDs

Student IDs are auto-generated on some creation paths, but the format is hardcoded and at least one creation path currently leaves the ID blank.

- `services/identity/src/services/studentIdService.ts:3` sets `START = 100000`.
- `allocateStudentId()` at `services/identity/src/services/studentIdService.ts:11`:
  - reads or creates one `StudentIdCounter` row per school;
  - takes `counter.next`;
  - bumps the counter and retries if the candidate is already used;
  - returns a pure digit string such as `100456`;
  - retries up to 5 times, then throws HTTP 503.
- `backfillStudentIds()` at `services/identity/src/services/studentIdService.ts:54` assigns IDs to existing students that have none.
- `services/identity/prisma/schema.prisma:172` defines `User.studentIdNumber String? @unique`.
- `services/identity/prisma/schema.prisma:230-239` defines `StudentIdCounter` with `schoolId` as primary key and `next Int @default(100000)`.
- Existing generation call sites:
  - generic find-or-create student path: `services/identity/src/services/userService.ts:967-970`;
  - existing student missing an ID on update: `services/identity/src/services/userService.ts:920-947`;
  - bulk import row without `studentIdNumber`: `services/identity/src/services/bulkImportService.ts:640`;
  - explicit backfill: `services/identity/src/services/studentIdService.ts:54-79`.
- Missing generation on an active student creation path:
  - `userService.createStudent()` at `services/identity/src/services/userService.ts:136-239` creates `role: "STUDENT"` at `:203-221` without setting `studentIdNumber`, and its `select` at `:222-238` does not return it.

Gaps:

- `studentIdNumber` is not guaranteed on every student account creation path;
- no configurable prefix, suffix, padding, or step;
- no staff equivalent;
- current counter update is not a conditional compare-and-swap, so two concurrent allocations can both read the same `next` value before one overwrites the other;
- generated values are globally unique only because `studentIdNumber` is globally `@unique`, but counter seeding is per school.

### 2.2 Staff IDs

There is no staff ID generator.

- `services/identity/prisma/schema.prisma:173` defines `User.employeeId String?`.
- `services/identity/prisma/schema.prisma:226` defines `@@unique([schoolId, employeeId])`.
- Manual staff creation does not collect or set `employeeId`:
  - `src/features/staff-management/components/AddStaffModal.tsx:19-33` has no employee ID field;
  - `src/features/staff-management/components/AddStaffModal.tsx:123-136` submits no employee ID;
  - the active route `POST /api/schools/:schoolId/staff` calls `userController.createStaff` (`services/identity/src/routes/userRoutes.ts:124-130`), which uses `userService.createStaff()` at `services/identity/src/services/userService.ts:565-640`;
  - `prisma.user.create` at `services/identity/src/services/userService.ts:605-621` does not set `employeeId`, and its `select` at `:622-636` does not return it;
  - the generic find-or-create path at `services/identity/src/services/userService.ts:972-994` also creates non-student users without setting `employeeId`.
- Bulk import accepts a supplied employee ID:
  - parser/normalizer: `services/identity/src/domain/bulkImport.ts:290-298`;
  - duplicate checks: `services/identity/src/domain/bulkImport.ts:774-778`;
  - persistence: `services/identity/src/services/bulkImportService.ts:965-985`;
  - teacher import persistence: `services/identity/src/services/bulkImportService.ts:1190-1225`.
- Template examples such as `EMP-1001` at `src/features/import-templates/rosterTemplates.ts:151` are sample values only, not generated IDs.

### 2.3 School settings integration points

The school settings page is implemented at `src/features/settings/Page.tsx:139-1132`, with a shim at `src/pages/School/Settings.tsx:1`.

- Stable tab IDs: `src/features/settings/Page.tsx:107-116`.
- URL-driven tab state via `?tab=...`: `src/features/settings/Page.tsx:120-129` and `:166-176`.
- Tab descriptors: `src/features/settings/Page.tsx:446-455`.
- Role filtering: `src/features/settings/Page.tsx:457-469`.
- IT Admin special-case restriction: `src/features/settings/Page.tsx:477-483`.
- Full-settings roles: `canManageFullSettings` at `src/features/settings/Page.tsx:155` (`SCHOOL_ADMIN`, `IT_ADMIN`).
- Settings query/hydration: `src/features/settings/hooks/useSettingsQuery.ts:6-43` and `src/features/settings/Page.tsx:254-323`.
- Persistence by `PATCH /api/schools/:schoolId`: `src/features/settings/api.ts:15-17`.
- Closest component template: `src/features/settings/components/SecuritySettingsTab.tsx`, mirrored by `handleSaveSecurity` at `src/features/settings/Page.tsx:701-717`.
- Backend validation: `services/identity/src/validation/schemas.ts:179-241`.
- Backend persistence: `services/identity/src/services/schoolService.ts:268-375`.
- School read model parsing: `services/identity/src/services/schoolService.ts:85-101`.
- Route: `services/identity/src/routes/schoolRoutes.ts:57-90`.
- Route-level role gate: `src/App.tsx:1043-1049` allows `SCHOOL_ADMIN`, `IT_ADMIN`, `PRINCIPAL`, `VPI`, `REGISTRAR`, and `ACCOUNTANT`; in-page gating must further restrict the new tab. `src/App.tsx:1027-1034` is the academic calendar gate, not settings.

### 2.4 External practice research

Online research was performed on 2026-11-28. The sources are not prescriptive for this codebase, but they identify the common institutional pattern this plan follows:

| Source | Relevant finding | Implication for this project |
|---|---|---|
| [UT Health San Antonio — New Student Information](https://catalog.uthscsa.edu/generalinformation/institutionalpolicies/newstudentinformation) | Student IDs are system-generated when the student record is created, not user-selected, immutable, never reassigned, and deliberately not an SSN. | Generate at account creation; do not allow users to pick IDs; never rewrite or reuse IDs. |
| [University of Illinois — Best Practices for UIN Usage](https://www.pb.uillinois.edu/dr/UINBestPractices.pdf) | UINs are unique identifiers for students, faculty, and staff; they are not authentication secrets and should not replace SSNs or government IDs. | Treat student/staff IDs as record locators, not passwords or proof of identity. |
| [World Bank ID4D — Unique ID Numbers](https://id4d.worldbank.org/guide/unique-id-numbers) | ID formats are random, serial, or coded; uniqueness requires both a non-colliding generation process and deduplication; IDs should be stable/immutable. | Use a controlled counter, collision checks, and immutable issued values. Avoid encoding mutable attributes. |
| [New York State Education Department — Local ID best practice](https://datasupport.nysed.gov/hc/en-us/articles/27573216032909-Best-Practice-for-nonpublic-schools-who-do-not-have-Unique-Student-Local-Identification-numbers-Local-ID) | A local student ID can combine institution code, first-enrollment year, and chronological sequence; assigned IDs stay with the student and are never reassigned. | Prefixes and sequence numbers are normal student-ID patterns. This project will expose similar fields but will not encode year by default because it can create reuse pitfalls. |
| [Populi — Customizing ID Numbers for Staff, Faculty, and Students](https://support.populiweb.com/hc/en-us/articles/115000169134-Customizing-ID-Numbers-for-Staff-Faculty-and-Students) | SIS supports configurable templates with `{COUNTER}` or `{RANDOM}`, prefixes such as year/last name, a live preview, and generation when a role is assigned; staff/faculty generation is off until configured. | Configurable templates, preview, and role-assignment generation are established SIS patterns. This project will always generate for student/staff roles, with sensible defaults. |
| [Common Goals Systems — Unique Student and Employee Numbers](https://commongoalsystems.zendesk.com/hc/en-us/articles/360027787951-How-do-I-generate-unique-student-numbers) | Student and employee modes can auto-generate on creation, verify uniqueness, fill blanks/duplicates, support graduating-year/school-code prefixes, total digits, starting value, and migration of existing numbers. | Separate student/employee modes, prefix/digit/start settings, migration, and blank fill are all aligned with this plan. |
| [Merge — Uniquely Identifying Employees in HRIS Integrations](https://help.merge.dev/articles/5281293189-uniquely-identifying-employees-in-hris-integrations) | `employee_number` is a business-facing, usually stable and unique identifier such as `EMP0314`, but not always populated; SSNs/government IDs should be avoided. | Staff IDs should be internally assigned, human-readable, stable, and never based on government identifiers. |
| [ZeniaHR — How to Design Employee ID Codes](https://www.zeniahr.com/hrms/guides/how-to-design-employee-id-codes) / [Cleverence — Sage 100 Employee Numbering](https://www.cleverence.com/articles/sage-documentation/employee-numbering-methods-sage-100-help-4386) | Recommended pattern is a short prefix plus a fixed-width running number; omit department, designation, location, birth date, and government IDs; never reuse retired numbers; keep one rule document. | Default staff format `EMP0001` and configurable prefix/padding/start/step are appropriate. Do not encode mutable staff attributes. |

Conclusion: use neutral, system-assigned, immutable identifiers; generate them at the moment a student or staff account is created; keep them as record locators rather than authentication secrets; use a controlled sequence with collision checks; and never reuse or renumber them.

### 2.5 Account creation path inventory

Every path that can create a `STUDENT` or staff-role user must call the allocator or be explicitly documented as excluded. This table is the authoritative checklist.

| Path | Current behavior | Required change |
|---|---|---|
| `userService.createStudent()` — `services/identity/src/services/userService.ts:136-239`; route `POST /api/schools/:schoolId/students` at `userRoutes.ts:32-38` | Creates a student with no `studentIdNumber`. | Generate `studentIdNumber` before `prisma.user.create` and add it to the `select`. |
| `userService.findOrCreateUser()` — `services/identity/src/services/userService.ts:900-994` | Generates student IDs at `:967-970`; leaves staff `employeeId` null. | Keep student generation; add staff generation for school-assignable staff roles. |
| `bulkImportService.importStudents()` — `services/identity/src/services/bulkImportService.ts:633-663` | Generates only when the row's `studentIdNumber` is blank. | Call the generic allocator; supplied IDs must still win and skip counter consumption. |
| Lifecycle admission enrollment — `services/lifecycle/src/services/admissionService.ts:873-895` via `identityClient.findOrCreateIdentityUser()` at `services/lifecycle/src/lib/identityClient.ts:29-53` | student ID is not passed to Identity; Identity generates it. | No lifecycle format logic. Identity must guarantee generation on the internal find-or-create path. |
| `userService.changeUserRole()` — `services/identity/src/services/userService.ts:398-462` | Changes role only; does not assign missing student/staff IDs. | If next role is `STUDENT` or a school-assignable staff role and the ID is null, allocate one in the same role-change flow. |
| `userService.createStaff()` — `services/identity/src/services/userService.ts:565-640`; route `POST /api/schools/:schoolId/staff` at `userRoutes.ts:124-130` | Creates staff with no `employeeId`. | Generate `employeeId` before `prisma.user.create` and add it to the `select`. |
| `bulkImportService.importStaff()` — `services/identity/src/services/bulkImportService.ts:965-1004` | Uses supplied ID or leaves null. | Generate when supplied ID is blank; return generated ID. |
| `bulkImportService.importTeachers()` — `services/identity/src/services/bulkImportService.ts:1190-1231` | Uses supplied ID or leaves null. | Generate when supplied ID is blank; return generated ID. |
| Initial school admin provisioning — `services/identity/src/services/schoolProvisioning.ts:97-106` | Creates `SCHOOL_ADMIN` with no `employeeId`. | Generate staff ID for the new school, using the new school's staff rule. |
| Demo school provisioning — `services/identity/src/services/platformOpsService.ts:1970-2016` | Direct upserts create staff and students with no IDs. | After upserts, backfill missing IDs for that school; do not overwrite any IDs already present. |
| Prisma demo seed — `services/identity/prisma/seed.ts:138-160` | Direct upserts create demo staff and students with no IDs. | After upserts, backfill missing IDs for the demo school; do not overwrite any IDs already present. |
| Super Admin creation — `services/identity/src/services/platformOpsService.ts:1674-1684` and `prisma/seed.ts:86-95` | Creates platform users with `schoolId: null`. | Deliberately excluded: no school-scoped student/staff identity number. |
| Parent creation — `userService.findOrCreateUser()` and bulk import parent rows | Creates `PARENT` users. | Deliberately excluded: parents are not students or staff. |

## 3. Goals and non-goals

### 3.1 Goals

- Independent student and staff counters.
- Independent student and staff rule configuration.
- Safe concurrent allocation.
- Unique generated IDs.
- A guaranteed student ID on every student account creation path and a guaranteed staff ID on every staff account creation path listed in section 2.5.
- Future-only rule changes.
- Backward-compatible supplied/manual IDs.
- Settings UI for authorized school/tenant admins.
- Tests, docs, API inventory, and i18n updates.

### 3.2 Non-goals

- No rewriting of existing student or staff IDs.
- No reset button that rewinds counters or reuses numbers.
- No changing the user UUID primary key or any foreign-key relationships.
- No platform-wide Super Admin settings page in this phase; "Tenant admin" here means the school-scoped `SCHOOL_ADMIN` / `IT_ADMIN` roles already allowed on the school settings route.
- No requirement that all manually supplied IDs follow the current school rule; supplied IDs remain accepted if they pass the shared ID format validation and are unique.
- No checksum, barcode, QR, or external registry integration.

## 4. Core decisions

1. **Use one generic allocator with two kinds.** Introduce `IdNumberKind = "STUDENT" | "STAFF"` instead of duplicating two nearly identical services.
2. **Keep separate rules and counters per kind.** A school can use `STU-0001` for students and `EMP0001` for staff without interference.
3. **Store rules on `School` as JSON.** Follow the existing `securityPolicy` pattern: `schoolUpdateSchema` accepts an object or serialized string, `schoolService` parses/serializes it, and `getSchoolById` returns a parsed object.
4. **Store counters in a dedicated table.** Add `IdentityNumberCounter` keyed by `(schoolId, kind)`, with a monotonic numeric value and `lastIssued` audit field.
5. **Never reset counters.** Changing `start` only seeds a counter that does not yet exist. Existing counters keep advancing.
6. **Existing IDs are immutable.** Rule changes apply only to future generated IDs. Existing users are never bulk-renamed.
7. **Defaults preserve compatibility.**
   - Student default: no prefix, start `100000`, step `1`, padding `0`, no suffix → `100000`, `100001`, ...
   - Staff default: prefix `EMP`, start `1`, step `1`, padding `4`, no suffix → `EMP0001`, `EMP0002`, ...
8. **Use conditional counter updates.** Replace the current stale-update pattern with `updateMany({ where: { id, nextValue } })`, retrying when another transaction wins.
9. **Skip collisions.** If the formatted candidate is already taken, advance the counter and try again; do not issue duplicates.
10. **Keep supplied IDs authoritative.** If an import row supplies an ID, persist it and do not consume a counter.
11. **Normalize IDs to uppercase/trimmed strings.** Generated prefixes and suffixes are uppercase-only. Supplied IDs should be trimmed and uppercased before uniqueness checks so returning lookup is stable.
12. **Authorize the tab in-page.** The route already allows several roles; only `SCHOOL_ADMIN` and `IT_ADMIN` may see and save identity number rules.
13. **Audit rule changes and backfill.** Record actor, school, kind, and before/after rule values using the existing system-log/audit mechanism where available.
14. **Centralize the guarantee.** Every creation or role-change path in section 2.5 must use the same allocator; do not implement per-path format logic. If a path cannot call the allocator synchronously, it must call the idempotent backfill immediately afterward.
15. **Do not encode mutable or sensitive attributes.** IDs contain only admin-configured neutral prefix/suffix plus a controlled sequence. They never include names, DOB, gender, government IDs, department, role, or location.

## 5. Rule model

### 5.1 Shape

```ts
type IdentityNumberKind = "STUDENT" | "STAFF";

type IdentityNumberRule = {
  prefix: string;
  start: number;
  step: number;
  padding: number;
  suffix: string;
};

type IdentityNumberGeneration = {
  version: 1;
  student: IdentityNumberRule;
  staff: IdentityNumberRule;
};
```

### 5.2 Defaults

```ts
const DEFAULT_IDENTITY_NUMBER_GENERATION = {
  version: 1,
  student: {
    prefix: "",
    start: 100000,
    step: 1,
    padding: 0,
    suffix: "",
  },
  staff: {
    prefix: "EMP",
    start: 1,
    step: 1,
    padding: 4,
    suffix: "",
  },
};
```

### 5.3 Field constraints

| Field | Type | Constraint | Notes |
|---|---:|---|---|
| `prefix` | string | `^[A-Z0-9-]{0,8}$` | Empty string allowed. Hyphen is useful for `STU-`. |
| `start` | int | `1..2_000_000_000` | Only used when no counter exists for that school/kind. Upper bound leaves headroom below Prisma `Int` max `2_147_483_647`. |
| `step` | int | `1..100` | Applied when reserving each new number. |
| `padding` | int | `0..10` | Zero means no zero-padding. If the number already has more digits, keep the full number. |
| `suffix` | string | `^[A-Z0-9-]{0,8}$` | Empty string allowed. |
| first generated ID | string | `4..64` | Validate `formatIdentityNumber(rule, rule.start)` on save, not just the raw fields. |
| counter next value | int | `<= 2_147_483_647 - step` | Reject allocation with HTTP 503 before overflowing the Prisma `Int` column. |

Invalid examples:

- lowercase prefix `stu-`;
- spaces in prefix or suffix;
- `start: 0`;
- `step: 0`;
- `padding: -1`;
- `prefix: ""`, `start: 1`, `padding: 0`, `suffix: ""` because it produces the 1-character ID `1`;
- `start: 2_000_000_000`, `step: 100` because the next reservation can approach the Prisma `Int` limit too closely;
- a final generated value longer than 64 characters.

### 5.4 Formatting rule

```text
ID = prefix + padStart(nextValue, padding, "0") + suffix
```

Examples:

| Rule | nextValue | Generated ID |
|---|---:|---|
| `""`, start `100000`, step `1`, padding `0`, `""` | 100000 | `100000` |
| `"STU-"`, start `1`, step `1`, padding `4`, `""` | 1 | `STU-0001` |
| `"EMP"`, start `1`, step `1`, padding `4`, `""` | 1 | `EMP0001` |
| `"HR"`, start `10`, step `5`, padding `3`, `"-A"` | 10 | `HR010-A` |
| `"EMP"`, start `100000`, step `1`, padding `4`, `""` | 100000 | `EMP100000` |

## 6. Database changes

### 6.1 New `School` column

Add to `services/identity/prisma/schema.prisma` in the `School` model:

```prisma
identityNumberGeneration String?
```

Use a Prisma doc comment only in the schema if consistent with adjacent fields; no application-code comments are needed.

### 6.2 New counter table

Add to `services/identity/prisma/schema.prisma`:

```prisma
enum IdentityNumberKind {
  STUDENT
  STAFF

  @@schema("identity")
}

model IdentityNumberCounter {
  id         String              @id @default(uuid())
  schoolId   String
  kind       IdentityNumberKind
  nextValue  Int
  lastIssued String?
  updatedAt  DateTime            @updatedAt

  school School @relation(fields: [schoolId], references: [id])

  @@unique([schoolId, kind])
  @@index([schoolId])
  @@schema("identity")
}
```

Add the inverse relation to `School`:

```prisma
identityNumberCounters IdentityNumberCounter[]
```

### 6.3 Migration

Create `services/identity/prisma/migrations/<timestamp>_identity_number_generation/migration.sql` with Prisma migrate; do not hand-maintain the generated DDL by drifting from the schema. Because this repo uses multiSchema (`services/identity/prisma/schema.prisma:1-8`), verify that all new objects are schema-qualified as `"identity"."..."`, including the enum type. If a hand-written fallback is needed, it must include the full `CREATE TYPE`, `ALTER TABLE "identity"."School" ADD COLUMN IF NOT EXISTS "identityNumberGeneration" TEXT`, `CREATE TABLE IF NOT EXISTS "identity"."IdentityNumberCounter"`, primary key, unique index, ordinary index, and foreign key (`REFERENCES "identity"."School"("id")`) with the same CASCADE/RESTRICT behavior chosen in the Prisma schema. Existing migrations follow this pattern, e.g. `services/identity/prisma/migrations/20261125120000_add_parent_alternate_login/migration.sql:67-78` and `services/identity/prisma/migrations/20261126130000_add_bulk_import_profile_fields/migration.sql:1-7`. Cast enum literals as `'STUDENT'::"identity"."IdentityNumberKind"`.

The migration must:

1. Add `identityNumberGeneration` to `"identity"."School"`.
2. Create `"identity"."IdentityNumberKind"` enum with `STUDENT` and `STAFF`.
3. Create `"identity"."IdentityNumberCounter"` with unique `(schoolId, kind)`.
4. Seed student counters from `StudentIdCounter`, but start above that school's highest existing numeric student ID when possible so allocator retries do not churn through a large occupied range. Use deterministic text IDs because Prisma maps `String` to `text`; do not cast `md5()` to `uuid` and assign it to a `text` column:

```sql
WITH existing AS (
  SELECT
    u."schoolId",
    MAX(
      CASE
        WHEN length(regexp_replace(u."studentIdNumber", '\D', '', 'g')) <= 18
        THEN regexp_replace(u."studentIdNumber", '\D', '', 'g')::bigint
      END
    ) AS max_numeric
  FROM "identity"."User" u
  WHERE u."studentIdNumber" ~ '^\d+$'
  GROUP BY u."schoolId"
)
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT
  'student:' || s."schoolId",
  s."schoolId",
  'STUDENT'::"identity"."IdentityNumberKind",
  GREATEST(s."next", COALESCE(e.max_numeric, 99999) + 1),
  NOW()
FROM "identity"."StudentIdCounter" s
LEFT JOIN existing e ON e."schoolId" = s."schoolId"
ON CONFLICT DO NOTHING;
```

5. Seed student counters for schools with students but no counter, again starting above the school's highest existing numeric student ID:

```sql
WITH existing AS (
  SELECT
    u."schoolId",
    MAX(
      CASE
        WHEN length(regexp_replace(u."studentIdNumber", '\D', '', 'g')) <= 18
        THEN regexp_replace(u."studentIdNumber", '\D', '', 'g')::bigint
      END
    ) AS max_numeric
  FROM "identity"."User" u
  WHERE u."role" = 'STUDENT'
    AND u."schoolId" IS NOT NULL
    AND u."studentIdNumber" ~ '^\d+$'
  GROUP BY u."schoolId"
)
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT
  'student:' || e."schoolId",
  e."schoolId",
  'STUDENT'::"identity"."IdentityNumberKind",
  GREATEST(100000, COALESCE(e.max_numeric, 99999) + 1),
  NOW()
FROM existing e
ON CONFLICT DO NOTHING;
```

6. Seed staff counters for all schools:

```sql
INSERT INTO "identity"."IdentityNumberCounter" ("id", "schoolId", "kind", "nextValue", "updatedAt")
SELECT 'staff:' || s."id", s."id", 'STAFF'::"identity"."IdentityNumberKind", 1, NOW()
FROM "identity"."School" s
ON CONFLICT DO NOTHING;
```

7. Keep `StudentIdCounter` for one release. During rollout, the student allocator must dual-write to both tables so rollback to the old allocator remains safe. Drop `StudentIdCounter` only in a follow-up migration after verification.
8. Do not seed `lastIssued`; it means "last reserved candidate", not "last confirmed user". A failed user creation can leave a gap and that is intentional because issued numbers are never reused.

### 6.4 Backfill

Add an idempotent backfill script/service:

- `backfillIdentityNumbers(schoolId?, kind?)`.
- For `STUDENT`, replace/wrap the existing `backfillStudentIds()`.
- For `STAFF`, assign `employeeId` only where it is `NULL`, using the school's staff rule and excluding `STUDENT`, `PARENT`, and platform-only accounts.
- Support a dry-run mode that reports how many users would be assigned and sample IDs without writing.
- Never overwrite non-null IDs.
- Stop on allocation failure for a row but continue other rows, matching the existing student backfill behavior.

## 7. Backend implementation

### 7.1 New helper: `identityNumberGeneration.ts`

Create `services/identity/src/lib/identityNumberGeneration.ts`, mirroring `services/identity/src/lib/securityPolicy.ts:1-75`.

It must export:

- `DEFAULT_IDENTITY_NUMBER_GENERATION`;
- `parseIdentityNumberGeneration(raw)`;
- `serializeIdentityNumberGeneration(policy)`;
- `validateIdentityNumberRule(rule, kind)`;
- `formatIdentityNumber(rule, value)`;
- `parseIdentityNumberKind(raw)`;
- `normalizeSuppliedIdentityNumber(raw)`.

Behavior:

- parse invalid JSON into defaults rather than throwing on read;
- clamp/coerce carefully on parse but reject invalid values on save;
- uppercase/trim prefix and suffix;
- enforce final length `4..64` for `formatIdentityNumber(rule, rule.start)` on save;
- require `nextValue + step <= 2_147_483_647` before any counter update;
- reject any final format that cannot be generated from valid rule fields.

### 7.2 New service: `idNumberService.ts`

Create `services/identity/src/services/idNumberService.ts` with:

```ts
allocateIdentityNumber(schoolId: string, kind: IdentityNumberKind): Promise<string>
getIdentityNumberStatus(schoolId: string): Promise<IdentityNumberGenerationStatus>
```

Allocation algorithm:

1. Load the school's parsed `identityNumberGeneration` rule for `kind`.
2. Attempt allocation up to 10 times.
3. Upsert the counter row with `nextValue: rule.start` when absent.
4. Read `nextValue` and verify `nextValue + rule.step <= 2_147_483_647`; otherwise throw HTTP 503.
5. Format the candidate with `formatIdentityNumber(rule, nextValue)` before reserving.
6. Check uniqueness before reserving:
   - `STUDENT`: `prisma.user.findUnique({ where: { studentIdNumber: candidate } })` because the field is globally unique.
   - `STAFF`: `prisma.user.findFirst({ where: { schoolId, employeeId: candidate } })` because uniqueness is per school.
7. If taken, reserve the counter with a conditional update, set `lastIssued = candidate`, and retry from the new value:

```ts
prisma.identityNumberCounter.updateMany({
  where: { id: counter.id, nextValue },
  data: { nextValue: next, lastIssued: candidate },
})
```

8. If `count !== 1`, another allocator won; retry.
9. If free, reserve with the same conditional update, set `lastIssued = candidate`, mirror the new `nextValue` into legacy `StudentIdCounter` for `STUDENT` until that table is dropped, and return candidate.
10. A gap is acceptable: user creation can fail after reservation, and the reserved number is still considered issued. `lastIssued` therefore means `last reserved candidate`, not necessarily `last saved user`.
11. After 10 failed attempts, throw an error with status 503 and message `Could not allocate an identity number, try again`.

`getIdentityNumberStatus()` returns, per kind:

- parsed rule;
- current `nextValue`;
- preview of the next candidate without consuming it;
- a `previewOnly` note in the UI stating that a global student collision can make the actually assigned ID skip to a later value;
- `lastIssued` (last reserved candidate, not last saved user);
- `updatedAt`.

### 7.3 Replace/wrap `studentIdService.ts`

Keep the public function name `allocateStudentId(schoolId)` for compatibility, but implement it as:

```ts
return allocateIdentityNumber(schoolId, "STUDENT");
```

Similarly, `backfillStudentIds()` calls the generic backfill for `STUDENT`.

This minimizes churn in existing call sites while moving the real logic into the new service.

### 7.4 Integrate generation on every creation path

Export one shared predicate from `services/identity/src/lib/roleChange.ts` and use it everywhere:

```ts
export function isStaffIdentityRole(role: string): boolean {
  return isSchoolAssignableRole(role) && role !== "STUDENT" && role !== "PARENT";
}
```

This excludes `SUPER_ADMIN`, `STUDENT`, and `PARENT` from staff IDs. All creation, role-change, and backfill filters must use this predicate instead of duplicating role lists.

In `services/identity/src/services/userService.ts`:

- `createStudent()` at `:136-239`: normalize/validate any supplied `studentIdNumber` with the shared helper, check global uniqueness, and return 400/409 on invalid or conflicting input; before `prisma.user.create` at `:203`, set `studentIdNumber = supplied || (data.schoolId ? await allocateStudentId(data.schoolId) : null)`; add `studentIdNumber` to the `select` at `:222-238`;
- `createStaff()` at `:565-640`: normalize/validate any supplied `employeeId`, check per-school uniqueness, and return 400/409 on invalid or conflicting input; before `prisma.user.create` at `:605`, set `employeeId = supplied || (data.schoolId ? await allocateIdentityNumber(data.schoolId, "STAFF") : null)`; add `employeeId` to the `select` at `:622-636`;
- `findOrCreateUser()` at `:900-994`: keep the student allocation at `:967-970` and existing-student repair at `:920-947`; when creating a new user whose role satisfies `isStaffIdentityRole`, allocate `employeeId` before `prisma.user.create` at `:972`; when an existing user has a staff role and null `employeeId`, allocate and update it before returning; do not allocate for `SUPER_ADMIN`, `STUDENT`, or `PARENT`;
- `changeUserRole()` at `:398-462`: add `studentIdNumber` and `employeeId` to the initial `select` at `:403-406`; after `assertSchoolAdminRoleChange()` succeeds and before building the `prisma.$transaction([...])` at `:436`, if `nextRole === "STUDENT"` and `studentIdNumber` is null allocate one, or if `isStaffIdentityRole(nextRole)` and `employeeId` is null allocate one; include both fields in the user update `data` and `select`; also self-heal the unchanged-role early return at `:425-434` when the target already has the required role but a missing ID. Allocation before the transaction can leave a harmless gap if the transaction fails.

In `services/identity/src/services/bulkImportService.ts`:

- student import: `studentIdNumber: row.studentIdNumber || (await allocateStudentId(schoolId))`;
- staff import: `employeeId: row.employeeId || (await allocateIdentityNumber(schoolId, "STAFF"))`;
- teacher import: same behavior;
- allocate IDs before opening each long `prisma.$transaction` import block (`bulkImportService.ts:946-1010` and `:1162-1238`) rather than awaiting the allocator inside the transaction, so counter rows are not locked for the whole import; a failed import may leave gaps, which is acceptable;
- add `employeeId` to the staff import create/select/result shape at `bulkImportService.ts:998-1003` and keep `studentIdNumber`/`employeeId` in the other created result selects;
- preview rows must not consume counters; show `Will be generated` rather than a concrete candidate, because multiple blank rows would otherwise all display the same non-consuming preview value;
- keep explicit duplicate checks before allocation;
- import results must show the actually allocated value even if the import row supplied no ID.

For direct provisioning/seed paths that cannot easily call the allocator inline:

- `schoolProvisioning.ts:97-106`: call `allocateIdentityNumber(schoolId, "STAFF")` for the initial `SCHOOL_ADMIN`;
- `platformOpsService.ts:1970-2016` and `prisma/seed.ts:138-160`: after upserts, call `backfillIdentityNumbers(schoolId)` before returning/printing credentials; the backfill must be idempotent, scoped to that school, fill only null IDs, and skip platform-only accounts;
- `platformOpsService.ts:1674-1684` and `prisma/seed.ts:86-95` remain excluded because Super Admin has no school scope.

### 7.5 Keep student generation call sites

Existing call-site behavior should not change except that the formatter moves into the generic allocator; the previously uncovered paths listed below are additive:

- `userService.ts:967-970` continues to call `allocateStudentId()`;
- `userService.ts:136-239` now also calls `allocateStudentId()` for the previously uncovered direct student creation path;
- existing-student backfill at `userService.ts:920-947` continues to call `allocateStudentId()`;
- bulk import continues to call `allocateStudentId()` when the row ID is blank;
- lifecycle admission continues to rely on Identity's internal find-or-create path, with no format logic in `services/lifecycle`.

### 7.6 Settings persistence

Update `services/identity/src/validation/schemas.ts`:

- add `identityNumberGeneration: z.union([z.string(), identityNumberGenerationSchema]).optional()` to `schoolUpdateSchema` at the existing schema block around `:179-241`;
- make `identityNumberGenerationSchema` the authoritative semantic validator with `refine`/`superRefine` for `version: 1`, both rule objects, regexes, integer ranges, first generated ID length `4..64`, and overflow headroom for `start + step`; permissive `parseIdentityNumberGeneration()` on read must not mask invalid writes.

Add a field-level authorization guard in `services/identity/src/controllers/schoolController.ts` before calling `schoolService.updateSchool()`: if `identityNumberGeneration` is present and the actor role is not `SCHOOL_ADMIN` or `IT_ADMIN`, return HTTP 403. This is required because `router.patch("/api/schools/:schoolId")` uses `SCHOOL_ADMIN_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "IT_ADMIN"]` at `services/identity/src/routes/schoolRoutes.ts:14`. The guard must return 403 before the service call; the existing catch block at `schoolController.ts:138-151` currently collapses errors to 500, so validation/unauthorized errors must preserve 400/403 status.

Update `services/identity/src/services/schoolService.ts`:

- import the new lib helpers;
- in `getSchoolById()` around `:85-101`, add:

```ts
identityNumberGeneration: parseIdentityNumberGeneration(
  school.identityNumberGeneration
)
```

- in `updateSchool()` around `:268-375`, add:

```ts
...(data.identityNumberGeneration !== undefined
  ? {
      identityNumberGeneration: serializeIdentityNumberGeneration(
        typeof data.identityNumberGeneration === "string"
          ? parseIdentityNumberGeneration(data.identityNumberGeneration)
          : data.identityNumberGeneration
      ),
    }
  : {})
```

- include the parsed value in the update response.

### 7.7 Read endpoint for status/preview

Add one read-only endpoint so the settings tab can show current counter state:

```text
GET /api/schools/:schoolId/identity-number-rules
```

Route in `services/identity/src/routes/schoolRoutes.ts` using the existing `authenticate`, `requireTenant`, and `requireRoles(["SCHOOL_ADMIN", "IT_ADMIN"])` pattern.

Controller in `services/identity/src/controllers/schoolController.ts`:

- verify `req.user.schoolId === schoolId`;
- call `idNumberService.getIdentityNumberStatus(schoolId)`;
- return:

```json
{
  "rules": {
    "student": { "prefix": "", "start": 100000, "step": 1, "padding": 0, "suffix": "" },
    "staff": { "prefix": "EMP", "start": 1, "step": 1, "padding": 4, "suffix": "" }
  },
  "counters": {
    "STUDENT": {
      "nextValue": 100456,
      "preview": "100456",
      "previewOnly": true,
      "lastIssued": "100455",
      "updatedAt": "2026-11-28T12:00:00.000Z"
    },
    "STAFF": {
      "nextValue": 18,
      "preview": "EMP0018",
      "previewOnly": true,
      "lastIssued": "EMP0017",
      "updatedAt": "2026-11-28T12:00:00.000Z"
    }
  }
}
```

Regenerate `docs/generated/api-endpoint-inventory.json` with `npm.cmd run inventory:api` after adding the route.

### 7.8 Bulk import validation compatibility

Update `services/identity/src/domain/bulkImport.ts`:

- `parseStudentId()` at `:280-288` currently accepts only `^\d{4,20}$`. Change it to accept normalized uppercase IDs of `4..64` characters using the same general character class as employee IDs:

```text
^[A-Z0-9][A-Z0-9._/-]{3,63}$
```

- normalize both student and employee IDs with `cellStr(raw).trim().toUpperCase()` and make both parsers return the canonical normalized value so in-file dedup, existing-ID checks, and DB writes agree;
- delegate both `parseStudentId()` and `parseEmployeeId()` at `:290-298` to `normalizeSuppliedIdentityNumber()`, and align the employee minimum length from the current 2 characters to the shared 4–64 rule;
- update `normalizedImportStudentIds()` in `services/identity/src/services/bulkImportService.ts:73-83` to use the same canonical normalizer instead of trim-only whitespace removal;
- update error messages from digit-only wording to the new 4–64 character format.

Update tests, fixtures, and template examples that assert digit-only student IDs or the old error message.

### 7.9 Returning-student lookup

Update `services/identity/src/services/userService.ts` returning lookup:

- normalize `idNumber` with trim + uppercase before querying at `:1070-1083`;
- keep the existing DOB check;
- continue returning `user.studentIdNumber`.

Update public/manual admission hints only if needed so users understand that IDs may include a configured prefix; do not require a prefix in the input because legacy numeric IDs remain valid.

## 8. Frontend implementation

### 8.1 New tab registration

In `src/features/settings/Page.tsx`:

1. Import `IdentityNumberGenerationTab` plus the rule/status types and defaults from the new shared frontend helper.
2. Add `"IDENTITY_NUMBERS"` to `TAB_IDS` at `:107-116`.
3. Add a descriptor to `allTabs` at `:446-455` using the already-imported `Hash` icon from `:14`.
4. Update the role filters at `:457-459` and the deep-link allowlist at `:477-483` to include `IDENTITY_NUMBERS`.
5. Add a final authoritative filter to the computed `tabs` value after the `canManageCertificates ? [...allTabs] : ...` branches at `:457-469`:

```ts
const visibleTabs = canManageFullSettings
  ? tabs
  : tabs.filter((tab) => tab.id !== "IDENTITY_NUMBERS");
```

   This must hide the tab from `PRINCIPAL`, `VPI`, `REGISTRAR`, and `ACCOUNTANT`, including the `canManageCertificates` branch.
6. Extend the deep-link guard at `:471-483`: when `activeTab === "IDENTITY_NUMBERS"` and `!canManageFullSettings`, call `setActiveTab("GENERAL")`. The existing URL effect at `:171-176` deletes the `tab` parameter for `GENERAL`, so the final URL is `/settings` with no `tab` query, not `?tab=GENERAL`.
7. Add state:

```ts
const [identityNumberRules, setIdentityNumberRules] =
  React.useState<IdentityNumberRuleForm>(DEFAULT_IDENTITY_NUMBER_RULES);
const [identityNumberStatus, setIdentityNumberStatus] =
  React.useState<IdentityNumberRulesStatus | null>(null);
```

8. Add `refreshIdentityNumberStatus()` using `settingsApi.getIdentityNumberRules(school.id)` and set `identityNumberStatus`; call it when the tab becomes active or after a successful save.
9. Hydrate rules in `syncFromSchool()` at `:254-317` by defensively parsing `s.identityNumberGeneration` as an object or JSON string with defaults; the hook at `useSettingsQuery.ts:16-19` can fall back to `authSchool`, so do not assume the field exists.
10. Add `handleSaveIdentityNumbers()` mirroring `handleSaveSecurity()` at `:701-717`, including `setSaving(true)`, `try/catch/finally`, failure toast, and success toast:

```ts
setSaving(true);
try {
  const updatedSchool = await settingsApi.updateSchool(school.id, {
    identityNumberGeneration: identityNumberRules,
  });
  setSchool(updatedSchool);
  syncFromSchool(updatedSchool);
  await refetchSettings();
  await refreshIdentityNumberStatus();
  showToast(t("settings.identityNumberTab.saved"));
} catch (error) {
  showToast(t("settings.identityNumberTab.saveFailed"));
  throw error;
} finally {
  setSaving(false);
}
```

11. Render the tab near the security block at `:1030-1039`:

```tsx
{activeTab === "IDENTITY_NUMBERS" && canManageFullSettings && (
  <IdentityNumberGenerationTab
    rules={identityNumberRules}
    setRules={setIdentityNumberRules}
    status={identityNumberStatus}
    saving={saving}
    onSave={() => void handleSaveIdentityNumbers()}
    onRefresh={() => void refreshIdentityNumberStatus()}
  />
)}
```

12. Keep the global chrome Save button limited to `GENERAL` and `APPEARANCE`; the new tab owns its Save button.

### 8.2 New component

Create `src/features/settings/components/IdentityNumberGenerationTab.tsx`.

Layout:

- page heading and short explanation;
- warning callout: changes affect future IDs only, existing IDs are never rewritten, and counters cannot be reset;
- two cards:
  - **Student ID Numbers**
  - **Staff ID Numbers**
- each card has fields for:
  - prefix;
  - start;
  - step;
  - padding;
  - suffix;
  - read-only next preview;
  - read-only last issued value.
- Save button disabled while saving or when validation errors exist.

Validation in the component must mirror the server:

- prefix/suffix regex;
- numeric ranges;
- `formatIdentityNumber(rule, rule.start)` length `4..64`;
- overflow headroom for `start + step`;
- no lowercase input;
- start/step/padding parsed as integers.

Show a short note next to the preview stating it is a candidate and that a global student collision can cause the assigned ID to skip to a later value.

The component receives `status` and `onRefresh` from `Page.tsx`; rule values come from the school object via `syncFromSchool`. The component must not fetch counter status directly.

### 8.3 API client

Update `src/features/settings/api.ts`:

- define and export an `IdentityNumberRulesStatus` type matching the new GET response;
- add typed `getIdentityNumberRules(schoolId): Promise<IdentityNumberRulesStatus>` for `GET /api/schools/:schoolId/identity-number-rules`, casting the response like existing wrappers at `api.ts:45-52`;
- reuse `updateSchool()` for saving; no new PATCH endpoint is required.

### 8.4 Optional staff modal display

If generated staff IDs should be immediately visible after manual creation, widen `AddStaffModal.tsx:59` and `StaffManagement.tsx:322-343` to include `employeeId` in the create response, and render the success state when `employeeId` exists even if no `temporaryPassword` was returned (`AddStaffModal.tsx:138-145`, `:209-241`). This is optional for the first slice; backend generation is required, display is a follow-up UX improvement.

## 9. i18n

Add English keys under `pages:settings`:

- `settings.tabs.identityNumbers`: `"Identity Numbers"`;
- `settings.identityNumberTab.title`;
- `settings.identityNumberTab.description`;
- `settings.identityNumberTab.warning`;
- `settings.identityNumberTab.studentTitle`;
- `settings.identityNumberTab.staffTitle`;
- `settings.identityNumberTab.prefix`;
- `settings.identityNumberTab.start`;
- `settings.identityNumberTab.step`;
- `settings.identityNumberTab.padding`;
- `settings.identityNumberTab.suffix`;
- `settings.identityNumberTab.nextPreview`;
- `settings.identityNumberTab.previewOnlyNote`;
- `settings.identityNumberTab.lastIssued`;
- `settings.identityNumberTab.save`;
- `settings.identityNumberTab.saved`;
- `settings.identityNumberTab.saveFailed`;
- validation messages.

Primary English source: `src/i18n/catalogs/en.ts` in the actual settings block at `:4603-4958`, with tabs near `:4610-4619` and toast keys near `:4687-4703`. Use `settings.identityNumberTab.saved` and `settings.identityNumberTab.saveFailed`, not `settings.toast.identityNumbersSaved`.

For translations, add English keys to `en.ts`, add translation rows under `scripts/i18n-data/pages-*.json`, then regenerate generated locale/fill files with `npm.cmd exec -- tsx scripts/i18n-build-full-locales.ts` and `npm.cmd exec -- tsx scripts/i18n-fill-leaves.ts`. Do not hand-edit generated locale files such as `src/i18n/catalogs/locales/es.ts:1-4`. Add only intentional overrides to `src/i18n/catalogs/translations.ts`. `scripts/i18n-check.ts:54` treats `pages.settings.` as critical, so every new key must resolve in every locale.

## 10. Tests

### 10.1 New backend tests

Create `tests/identity-number-generation.test.ts` covering:

- default student format remains digit-only from `100000`;
- default staff format is `EMP0001`;
- prefix, suffix, padding, and step produce expected IDs;
- `start` seeds only when no counter exists;
- changing rule after counter creation does not rewind the counter;
- invalid prefix/suffix/start/step/padding rejected;
- a rule whose first generated ID is shorter than 4 rejected;
- final length over 64 rejected;
- overflow near Prisma `Int` max rejected with HTTP 503;
- student global collision skips to next value;
- staff per-school collision skips to next value;
- conditional update retry when a stale counter read occurs;
- 503 after repeated exhaustion;
- `getIdentityNumberStatus()` previews without incrementing and marks the preview as candidate-only;
- migration seeds student counters above existing numeric IDs when possible;
- student dual-write to legacy `StudentIdCounter` during rollout;
- staff backfill assigns only null `employeeId`;
- student/staff backfill never overwrites existing values.

The repo has no Jest/Vitest/DB test harness, so tests must be pure helper tests plus source-contract assertions using `readFileSync`/regex, matching `tests/school-settings.test.ts` and `tests/ux-wiring.test.ts`. Assert the creation paths in section 2.5 by checking that the allocator/backfill is called in each code path rather than by persisting users:

- `createStudent()` calls `allocateStudentId()` and selects `studentIdNumber`;
- `createStaff()` calls `allocateIdentityNumber(..., "STAFF")` and selects `employeeId`;
- `findOrCreateUser()` generates for both new students and staff roles but not for `PARENT` or `SUPER_ADMIN`, and repairs existing staff with null `employeeId`;
- `changeUserRole()` fills a missing ID when changing to `STUDENT` or a staff role and in the unchanged-role self-heal;
- bulk import student/staff/teacher rows without IDs get generated values, and preview rows do not allocate;
- provisioning/seed backfill fills missing IDs without overwriting existing ones.

### 10.2 Existing tests to update

- `tests/bulk-import.test.ts`: student ID normalization/format error message and generated-ID behavior.
- `tests/teacher-import.test.ts`: generated staff ID when the row omits `employeeId`.
- `tests/import-template-dropdowns.test.ts`: any template example or source-string assertions affected by the new error text.
- `tests/school-settings.test.ts`: accepts and rejects `identityNumberGeneration` payloads, including first-ID length and overflow headroom; keep it pure schema/unit style.
- Add a pure exported role guard test for `PRINCIPAL` rejection; if an HTTP assertion is needed, put it in the gateway-backed `tests/contracts/http-smoke.test.ts` flow that skips when the gateway is unavailable.
- `tests/student-import-template-bundle.test.ts` and any fixture asserting `studentIdNumber must contain 4 to 20 digits`.
- Add `tests/settings-identity-numbers-tab.test.ts` as source-contract assertions for the new tab ID, role filters at `Page.tsx:457-469`, deep-link allowlist at `:477-483`, hiding from `PRINCIPAL`, `VPI`, `REGISTRAR`, and `ACCOUNTANT` including the certificate branch, and redirecting to `GENERAL` with no `tab` query.

### 10.3 Verification commands

Run:

```powershell
npm.cmd --prefix services/identity run prisma:generate
npm.cmd run lint
npm.cmd run test:identity-numbers
npm.cmd run test:bulk-import
npm.cmd run test:teacher-import
npm.cmd run test:settings
npm.cmd run test:import-templates
npm.cmd run test:student-template
npm.cmd run test:i18n
npm.cmd run inventory:api
npm.cmd run inventory:spa
npm.cmd run inventory:check
npm.cmd exec -- tsx scripts/i18n-build-full-locales.ts
npm.cmd exec -- tsx scripts/i18n-fill-leaves.ts
npm.cmd exec -- tsx scripts/i18n-check.ts
$env:NODE_OPTIONS="--max-old-space-size=4096"; npm.cmd run build
```

Regenerate the identity Prisma client before tests that import identity services; the root client does not contain service-only models. `inventory:check` currently has pre-existing SPA route drift, so regenerate both inventories or use `npm.cmd exec -- tsx scripts/inventory-api-routes.ts --check` for API-only verification.

Known baseline failures that are not caused by this work:

- `npm.cmd run test:ui-drift` currently reports `shadow-sm 40 > 28` and `text-[10px] 20 > 19`;
- `npm.cmd run i18n:check` currently reports critical-path English leftovers;
- `npm.cmd --prefix services/identity run lint` currently reports pre-existing Prisma generated-client TypeScript errors unless the identity client has been regenerated.

## 11. Security and audit

- Use `authenticate`, `requireTenant`, and role checks on the new GET route.
- Controller must verify the authenticated user's `schoolId` matches the URL school.
- Only `SCHOOL_ADMIN` and `IT_ADMIN` can view or save rules in the UI.
- Backend must not rely on the UI gate; role checks are authoritative, including the field-level `PRINCIPAL` rejection on `PATCH /api/schools/:schoolId`.
- Backend must not rely on the route gate alone because `SCHOOL_ADMIN_ROLES` also includes `PRINCIPAL`.
- Do not expose other schools' counters or generated ID lists.
- Audit rule saves with before/after values and actor identity.
- Audit backfill runs with school, kind, dry-run flag, and assigned count.
- Do not log full user ID lists unless required by an existing audit contract.

## 12. Rollout and rollback

### 12.1 Rollout phases

1. **Additive schema migration:** add the new column/table and seed counters; keep legacy table.
2. **Backend rollout:** deploy new helpers/services with student dual-write and staff generation.
3. **Settings rollout:** deploy read endpoint and settings tab.
4. **Verification:** run unit tests, API inventory check, build, and a staging smoke test.
5. **Optional backfill:** run staff ID backfill in dry-run, then real mode.
6. **Cleanup migration:** only after stable production verification, drop `StudentIdCounter`.

### 12.2 Rollback

- The migration is additive until `StudentIdCounter` is dropped.
- Student dual-write keeps the legacy counter aligned, so the old `allocateStudentId()` implementation can be restored safely before cleanup.
- Staff IDs already issued remain stored; rollback only stops new automatic staff IDs.
- Rule JSON can be ignored by old code.
- Do not attempt to restore old generated IDs after cleanup without a fresh migration.

## 13. Acceptance criteria

- A new student created through `POST /api/schools/:schoolId/students` receives the configured student ID when no ID is supplied.
- A new staff member created through `POST /api/schools/:schoolId/staff` receives the configured staff ID when no ID is supplied.
- Every student/staff creation and role-change path in section 2.5 either generates the required ID or is explicitly excluded.
- A bulk-imported student/staff row with a blank ID receives a generated ID.
- A bulk-imported row with a supplied ID keeps that ID and does not consume the counter.
- Provisioning/demo/seed backfill fills missing student/staff IDs without overwriting supplied values.
- Two concurrent allocations for the same school/kind never return the same ID.
- Generated student IDs remain globally unique; generated staff IDs remain unique per school.
- Default student behavior remains numeric from `100000` for schools with no custom rule.
- Existing IDs are unchanged after deployment and after rule edits.
- `SCHOOL_ADMIN` and `IT_ADMIN` see the new settings tab; `PRINCIPAL`, `VPI`, `REGISTRAR`, and `ACCOUNTANT` do not, including through the `canManageCertificates` branch or a direct `?tab=IDENTITY_NUMBERS` URL.
- Rule changes persist through `PATCH /api/schools/:schoolId` for `SCHOOL_ADMIN`/`IT_ADMIN` and reload after refresh; `PRINCIPAL` receives HTTP 403 even though the generic route allows PATCH.
- The tab shows a non-consuming candidate preview, the preview-only caveat, and the last issued ID.
- Invalid rules are rejected on both client and server.
- All targeted tests, lint, typecheck, API inventory, and build pass with only known baseline failures.

## 14. Implementation order

1. Prisma schema and migration.
2. `identityNumberGeneration.ts` helper and unit tests.
3. `idNumberService.ts` allocator/status and unit tests.
4. Add `test:identity-numbers` to `package.json` (runs both `tests/identity-number-generation.test.ts` and `tests/settings-identity-numbers-tab.test.ts`) and include it in `test:unit`.
5. Wrap `studentIdService.ts`; add student dual-write.
6. Integrate generation in `userService.ts` (`createStudent`, `createStaff`, `findOrCreateUser`, `changeUserRole`) and `bulkImportService.ts`.
7. Add backfill calls to provisioning/demo/seed paths listed in section 2.5.
8. Add settings JSON validation/parse/serialize in Identity.
9. Add `GET /api/schools/:schoolId/identity-number-rules`.
10. Update bulk import ID parsing and returning lookup normalization.
11. Add the frontend settings tab, API client method, role/deep-link guards, and i18n keys.
12. Update docs and API inventory.
13. Run full verification and staging smoke test.

## 15. Files expected to change

### Backend

- `services/identity/prisma/schema.prisma`
- `services/identity/prisma/migrations/<timestamp>_identity_number_generation/migration.sql`
- `services/identity/src/lib/identityNumberGeneration.ts`
- `services/identity/src/lib/roleChange.ts`
- `services/identity/src/services/idNumberService.ts`
- `services/identity/src/services/studentIdService.ts`
- `services/identity/src/services/userService.ts`
- `services/identity/src/services/bulkImportService.ts`
- `services/identity/src/services/schoolProvisioning.ts`
- `services/identity/src/services/platformOpsService.ts`
- `services/identity/prisma/seed.ts`
- `services/identity/src/domain/bulkImport.ts`
- `services/identity/src/validation/schemas.ts`
- `services/identity/src/services/schoolService.ts`
- `services/identity/src/controllers/schoolController.ts`
- `services/identity/src/routes/schoolRoutes.ts`
- `docs/generated/api-endpoint-inventory.json`

### Frontend

- `src/features/settings/Page.tsx`
- `src/features/settings/api.ts`
- `src/features/settings/components/IdentityNumberGenerationTab.tsx`
- `src/features/staff-management/components/AddStaffModal.tsx` (optional display)
- `src/i18n/catalogs/en.ts`
- `src/i18n/catalogs/translations.ts`
- `src/i18n/catalogs/locales/ar.ts`
- `src/i18n/catalogs/locales/de.ts`
- `src/i18n/catalogs/locales/es.ts`
- `src/i18n/catalogs/locales/fr.ts`
- `src/i18n/catalogs/locales/hi.ts`
- `src/i18n/catalogs/locales/zh-Hans.ts`

### Tests and docs

- `package.json`
- `tests/identity-number-generation.test.ts`
- `tests/settings-identity-numbers-tab.test.ts`
- `tests/school-settings.test.ts`
- `tests/bulk-import.test.ts`
- `tests/teacher-import.test.ts`
- `tests/import-template-dropdowns.test.ts`
- `docs/ID_NUMBER_GENERATION_PLAN.md`
- `docs/SCHOOL_SETTINGS_PLAN.md`
- `docs/STAFF_WORKFORCE_PLAN.md`
- `docs/BULK_IMPORT_PLAN.md`

## 16. Product decisions (resolved)

These were confirmed during implementation:

1. Default staff prefix is `EMP`; schools can override it (and use a school-code prefix) through the Identity Numbers tab.
2. Existing staff with a null `employeeId` are not bulk-backfilled at deploy. Provisioning/demo/seed paths backfill their own school, and admins can run `backfillIdentityNumbers(schoolId?, kind?, dryRun?)` explicitly (dry-run first).
3. Supplied bulk-import IDs may be any well-formed unique value (`^[A-Z0-9][A-Z0-9._/-]{3,63}$` after trim + uppercase); they are not required to match the configured prefix.
4. Generated staff IDs appear immediately in the Staff Management success dialog, even when no temporary password is returned.
5. Namespaces follow the schema: student IDs are globally unique; staff IDs are unique per school.
