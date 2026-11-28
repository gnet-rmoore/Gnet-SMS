# Teacher Import — Implementation Plan

> **Status:** Draft — not implemented
> **Scope:** Downloadable teacher-only template, spreadsheet upload, server-authoritative preview, atomic creation of individual teacher accounts, and immediate credential delivery
> **Primary user story:** A school administrator opens Staff Management, chooses **Import teachers**, downloads the teacher template, fills one row per teacher, uploads the file, reviews row-level validation, confirms the import, and downloads the credentials CSV immediately
> **Owning service:** `identity` owns `User` creation and teacher import validation · **SPA:** extend `src/features/bulk-import/` · **Gateway:** add a `teachers` route mapping to Identity
> **Related:** `docs/BULK_IMPORT_PLAN.md`, `docs/STAFF_WORKFORCE_PLAN.md`, `docs/GRADES_IMPORT_PLAN.md`, `FRONTEND_GUIDELINES.md`, `IMPLEMENTATION_STATUS.md`

---

## 0. Product intent and key decisions

Schools onboarding in bulk often have a teacher roster in a spreadsheet already. Re-keying each teacher through **Add staff** is slow and error-prone. This feature gives them a controlled spreadsheet path that still respects the platform's tenant, plan, password, and audit rules.

The feature must be **teacher-only by server authority**. It must not be implemented as a UI-only restriction on the existing staff import, because that would still allow privileged roles to be imported by a crafted request.

| Rule | Behavior |
| :--- | :--- |
| Entry point | `Staff Management` → **Import teachers** button beside the existing **Import staff** button |
| Template | Server-generated CSV with a fixed teacher-friendly header and one example row |
| Upload formats | `.csv`, `.xlsx`, `.xls` parsed in the browser by the existing `parseRosterFile()` helper |
| Scope | One school (`schoolId` route param); every created `User` has `role = "TEACHER"` |
| Authority | Server ignores any uploaded `role` or `password` column and warns that they were ignored |
| Validation | Server-authoritative preview returns row-level valid/error results; no writes during preview |
| Commit | Atomic: all valid rows are created or none are created |
| Credentials | Server generates temporary passwords, stores encrypted fields, sets `mustChangePassword: true`, and returns plaintext passwords in the import response for CSV download; the encrypted value remains revealable by authorized staff until changed/reset or the 30-day TTL expires |
| Quota | Staff seat headroom is checked in preview and again during commit; the second check requires extending `staffQuotaHeadroom()` to accept a transaction client |
| Duplicate handling | Duplicate emails in the file or existing global `User.email` are row errors; duplicate `employeeId` within the school is a row error |
| Audit | Success and failure events are written to `SystemLog` with a sanitized file name and no passwords |
| Compatibility | Existing student and staff imports remain unchanged |

### Recommended approach

Add a dedicated teacher import flow that **reuses** the existing pure roster helpers, service patterns, modal shell, spreadsheet parser, and credential CSV helper, but adds teacher-specific validation and routes.

Rejected alternative: reuse `/staff/import` with the UI forcing `role = "TEACHER"`. This is unsafe because `validateStaffRows()` accepts all assignable staff roles by default (`services/identity/src/domain/bulkImport.ts:16-23`, `:92-98`, `:705-708`), the route gate does not require the bulk-import capability, and the individual staff-create path allows privileged roles for some actors.

---

## 1. Current implementation map

| Concern | Current implementation | Implication for teacher import |
| :--- | :--- | :--- |
| Staff/teacher account model | `User` has `email @unique`, `employeeId`, `passwordHash`, temp-password fields, `role String`, `schoolId`, `mustChangePassword` — `services/identity/prisma/schema.prisma:167-228` | No new Prisma model is needed for MVP; a teacher account is a `User` with `role = "TEACHER"` |
| school membership | `User.schoolId` + `School.users` — `services/identity/prisma/schema.prisma:19-116`, `:183`, `:214` | `requireTenant` plus controller `schoolId` checks remain the tenancy boundary |
| Existing individual teacher create | `POST /api/schools/:schoolId/staff` — `services/identity/src/routes/userRoutes.ts:114-120`, controller `services/identity/src/controllers/userController.ts:188-220`, service `services/identity/src/services/userService.ts:565-640` | Do not reuse for bulk role authority; it allows privileged roles for some actors |
| Existing staff import routes | Template/preview/import — `services/identity/src/routes/userRoutes.ts:122-144` | Add parallel teacher-only routes |
| Existing staff import validation | `PreparedStaffRow`, aliases, normalization, password policy, `validateStaffRows()` — `services/identity/src/domain/bulkImport.ts:75-90`, `:171-241`, `:643-787` | Reuse these helpers with an explicit teacher allowlist and stripped `role`/`password` |
| Row cap | `BULK_IMPORT_MAX_ROWS = 1500` — `services/identity/src/domain/bulkImport.ts:14` | Keep the same cap for consistency unless product chooses a lower teacher cap |
| Staff template | `staffImportTemplateCsv()` — `services/identity/src/domain/bulkImport.ts:819-824` | Add `teacherImportTemplateCsv()` with a leaner header |
| Staff import service | `previewStaff()` / `importStaff()` — `services/identity/src/services/bulkImportService.ts:743-942` | Add thin teacher wrappers rather than duplicating the whole transaction |
| Password generation/encryption | `generateTemporaryPassword()` — `services/identity/src/lib/tempPassword.ts:8-16`; policy-checking generator is private `generatedTempPassword()` — `services/identity/src/domain/bulkImport.ts:394-400`; encryption — `services/identity/src/lib/credentialCrypto.ts:11-55`; reveal TTL — `services/identity/src/services/temporaryPasswordService.ts:8-66` | Reuse `validateStaffRows()` for policy-compliant generation; never call the exported `generateTempPassword()` wrapper because it skips policy validation |
| Password policy | `validatePasswordAgainstPolicy()` — `services/identity/src/lib/securityPolicy.ts:78-91`; defaults `:15-23` | Generated and any supplied passwords must satisfy school policy |
| Audit | `bulk_staff_imported` / `bulk_staff_import_failed` — `services/identity/src/controllers/userController.ts:775-834` | Add teacher-specific events with sanitized file names and no secrets |
| Gateway school routing | `staff`, `students`, `users` map to Identity — `services/gateway/src/server.ts:59-78`; import timeout regex `:482` | Add `teachers` to the Identity suffix map and to `IMPORT_PATH`; no existing `/teachers` route conflicts were found |
| Entitlements | Student import requires `bulk_import`; staff routes require `staff` — `services/identity/src/lib/entitlementRules.ts:5-8` | Add `/teachers/import` → `bulk_import`, plus explicit route capability middleware |
| Shared auth middleware | `requireTenant` `:97-108`, `requireRoles` `:141-156`, `requireCapability(capabilityKey, legacyRoles)` `:158-175` — `services/shared/src/middleware/auth.ts` | Use all three; pass the legacy role fallback because `requireCapability` takes two arguments and super admin auto-passes at `:163` |
| Frontend import modal | `ImportRosterModal.tsx` steps `upload → preview → done`, credentials CSV, confirm, error translation — `src/features/bulk-import/ImportRosterModal.tsx:16-204`, `:223-455` | Extend the union and add explicit teacher branches at every student/staff ternary; `kind="teacher"` alone silently uses staff copy |
| Frontend parser/download helpers | `parseRosterFile()` `:117-132`, `credentialsToCsv()` `:134-215`, `downloadTextFile()` `:217-225` — `src/features/bulk-import/parseSpreadsheet.ts` | Reuse directly; extend `credentialsToCsv()` if `employeeId` stays in the result |
| Frontend API wrappers | `bulkImportApi.previewStaff/importStaff/downloadStaffTemplate` — `src/features/bulk-import/api.ts:76-89`; auth/blob handling `:5-58` | Add three teacher methods in the same module |
| UI entry point | Staff import button and modal wiring — `src/pages/School/StaffManagement.tsx:106-110`, `:448-500` | Add a teacher import button and separate modal state |
| i18n | Existing import copy — `src/i18n/catalogs/en.ts:7443-7476`; locale files under `src/i18n/catalogs/locales/` are deep-merged in `src/i18n/catalogs/translations.ts:18-27` | Add teacher-specific keys to all seven catalogs and validate through `localeResources` / `i18n:check` |
| Tests | Source/domain import tests — `tests/bulk-import.test.ts`, `tests/student-import-template-bundle.test.ts`; helpers — `tests/helpers/http.ts`, `tests/helpers/auth.ts`, `tests/helpers/fixtures.ts` | Add `tests/teacher-import.test.ts` and wire it into `test:unit`; `loginAs()` is in `auth.ts`, not `http.ts` |

**Deliberate non-goals for MVP:** no server-side multipart upload, no server-side XLSX generation, no new Prisma model, no role or password editing through the spreadsheet, no partial import, no upsert/skip-existing mode, no welcome email with credentials, no staff-service operational records beyond the Identity `User`, and no change to existing student/staff import behavior.

---

## 2. Architecture and data flow

```text
Staff Management
  → Import teachers button (role + capability gated)
  → ImportRosterModal kind="teacher"
      1. Download teacher-import-template.csv
      2. Fill one row per teacher offline
      3. Upload .csv/.xlsx/.xls
      4. parseRosterFile() → rows with __sourceRow
      5. POST /api/schools/:schoolId/teachers/import/preview
      6. Review row-level validation, warnings, and seat headroom
      7. confirmAction()
      8. POST /api/schools/:schoolId/teachers/import
  → Identity validates again, forces role=TEACHER, ignores supplied passwords
  → Transaction creates Users with mustChangePassword=true and encrypted temp-password fields
  → Response returns plaintext temporary passwords for immediate CSV download (reveal remains possible until change/reset/TTL)
  → Modal offers Download credentials CSV
  → Page refetches staff list and shows success toast
  → SystemLog records sanitized success/failure audit event
```

**Trust boundary:** the spreadsheet is a convenience only. The browser parser is not trusted. Preview and commit must both rebuild normalized fields, enforce the teacher-only allowlist, re-check duplicate emails/employee IDs, re-check quota, and generate a temporary password that satisfies the school policy.

---

## 3. Template contract

### 3.1 Downloaded file

- Route: `GET /api/schools/:schoolId/teachers/import/template.csv`
- Content type: `text/csv; charset=utf-8`
- Download name: `teacher-import-template.csv`
- Generated by a pure `teacherImportTemplateCsv()` helper for testability.

### 3.2 Header

```csv
name,email,employeeId,department,designation,phone,dob,gender,address,joiningDate
Jane Doe,jane.doe@example.com,EMP-2001,SCIENCE,TEACHER,+2315550001,1990-04-12,FEMALE,,2026-01-15
```

### 3.3 Column rules

| Column | Required | Validation / normalization |
| :--- | :--- | :--- |
| `name` | Yes | Trimmed; non-empty |
| `email` | Yes | Trimmed, lowercased, email format; duplicate in file and global existing email are errors |
| `employeeId` | No | Trimmed; if present, unique within the school; duplicate in file or existing school record is an error |
| `department` | No | Trimmed; stored as-is |
| `designation` | No | Trimmed; stored as-is |
| `phone` | No | Trimmed; stored as-is |
| `dob` | No | Server accepts strict `YYYY-MM-DD` only (`bulkImport.ts:375-392`); the client parser converts XLSX serial dates to ISO before upload, so CSV files must use `YYYY-MM-DD` |
| `gender` | No | Trimmed; stored as-is |
| `address` | No | Trimmed; stored as-is |
| `joiningDate` | No | Strict `YYYY-MM-DD` or client-normalized XLSX serial date; defaults to today when blank |
| `role` | Never | Ignored with a warning; server always sets `TEACHER` |
| `password` | Never | Ignored with a warning; server generates a compliant temporary password |
| `documents`, `customFields` | No | Ignored in MVP with a warning; kept out of the teacher template |
| `__sourceRow` | Internal | Added by `parseRosterFile()` for row numbers; never stored |

### 3.4 Upload rules

- Accept `.csv`, `.xlsx`, `.xls`.
- `parseRosterFile()` converts Excel serial dates to ISO strings before upload; the server validator itself does not accept serial numbers.
- `extractRows()` already applies `filterNonEmptyRows()` (`services/identity/src/services/bulkImportService.ts:28-31`), but the route guard should still reject non-array bodies before the service turns them into “No data rows found”.
- Maximum 1500 data rows, matching `BULK_IMPORT_MAX_ROWS`; enforce in the route guard and again in the validator.
- Unknown columns produce warnings, not hard failures.
- Any row error makes the whole import uncommittable, consistent with staff import.

---

## 4. API contracts

All routes are mounted under `services/identity/src/routes/userRoutes.ts`.

### 4.1 Shared middleware

```ts
authenticate,
requireTenant,
requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"]),
requireCapability("action.bulk_import.roster", ["SCHOOL_ADMIN", "PRINCIPAL", "VPA"])
```

`requireCapability` takes two arguments and auto-passes `SUPER_ADMIN` (`services/shared/src/middleware/auth.ts:159-175`), matching the student import call sites at `services/identity/src/routes/userRoutes.ts:38-68`.

The controller must also verify `req.user.schoolId === schoolId` unless `req.user.role === "SUPER_ADMIN"`, matching existing controller checks at `services/identity/src/controllers/userController.ts:751-781`.

### 4.2 `GET /api/schools/:schoolId/teachers/import/template.csv`

No body. Returns the CSV template as an attachment.

### 4.3 `POST /api/schools/:schoolId/teachers/import/preview`

Request:

```ts
type TeacherImportPreviewRequest = {
  sourceFileName: string;
  rows: Array<Record<string, unknown>>;
};
```

Response:

```ts
type TeacherImportPreview = {
  ok: boolean;
  canImport: boolean;
  importableCount?: number;
  rowCount: number;
  validCount: number;
  errorCount: number;
  warnings: string[];
  rows: Array<{
    index: number;
    rowNumber?: number;
    ok: boolean;
    errors: string[];
    normalized?: {
      name: string;
      email: string;
      employeeId: string | null;
      department: string | null;
      designation: string | null;
      phone: string | null;
      dob: string | null;
      gender: string | null;
      address: string | null;
      joiningDate: string;
    };
  }>;
};
```

Preview must not create users, send emails, or mutate audit state.

### 4.4 `POST /api/schools/:schoolId/teachers/import`

Request is identical to preview.

Success response:

```ts
type TeacherImportResult = {
  ok: true;
  rowCount: number;
  validCount: number;
  createdCount: number;
  failedCount: 0;
  created: Array<{
    id: string;
    name: string;
    email: string;
    employeeId: string | null;
    role: "TEACHER";
    temporaryPassword: string;
  }>;
  warnings: string[];
};
```

Error response:

```ts
type TeacherImportError = {
  error: string;
  code?: "VALIDATION_FAILED" | "QUOTA_EXCEEDED" | "TENANT_FORBIDDEN" | "IMPORT_FAILED";
  preview?: TeacherImportPreview;
};
```

`preview` is returned for validation and quota failures so the modal can show the same row-level report as the preview step.

The SPA's `postImport()` currently returns `Promise<BulkImportImportResult>`, whose `created` items have no `employeeId` (`src/features/bulk-import/ImportRosterModal.tsx:33-64`). Either widen `BulkImportCreated` with `employeeId?: string | null` and make `postImport()` generic, or remove `employeeId` from the response contract. Do not assume the stricter `TeacherImportResult` type is preserved by the existing wrapper.

### 4.5 Gateway and entitlement changes

| File | Change |
| :--- | :--- |
| `services/gateway/src/server.ts:59-78` | Add `teachers` to the Identity school-suffix map |
| `services/gateway/src/server.ts:482` | Extend `IMPORT_PATH` to `(?:students\|staff\|teachers)` so `/teachers/import` uses the 300-second proxy |
| `services/identity/src/lib/entitlementRules.ts:5-8` | Add `{ pattern: /^\/api\/schools\/[^/]+\/teachers\/import/, feature: "bulk_import" }` |

Do not rely only on the plan-entitlement middleware: it currently skips on `x-internal-token` and fails open when no user is decoded (`services/shared/src/middleware/entitlements.ts:113-124`). The explicit `requireCapability` route middleware is the authoritative UI capability gate.

---

## 5. Backend implementation

### 5.1 Pure domain helpers

Add `teacherImportTemplateCsv()` and `validateTeacherRows()` either in `services/identity/src/domain/bulkImport.ts` beside the staff helpers, or in a new `services/identity/src/domain/teacherImport.ts` that imports the staff helpers. Prefer a new file if the staff module is already near its cohesion limit.

`validateTeacherRows(opts)` should:

1. Call `filterNonEmptyRows()` and enforce `BULK_IMPORT_MAX_ROWS`.
2. Normalize keys with `normalizeRowKeys(row, "staff")`, then delete the canonical keys `role`, `password`, `documents`, and `customFields` from the normalized row. Stripping raw headers is not enough because aliases such as `staffRole`/`staff role` → `role`, `documents` → `documents`, and `customFields`/`custom fields` → `customFields` collapse into those keys (`bulkImport.ts:171-208`).
3. Add one warning per ignored concept, not one per row.
4. Force `role = "TEACHER"`.
5. Do not pre-generate a password in the wrapper. Delegate to `validateStaffRows()`, which generates the policy-compliant temporary password internally when no password is supplied (`bulkImport.ts:721-731`).
6. Call `validateStaffRows()` with:
   - `allowedRoles: ["TEACHER"]`
   - the school password policy
   - existing email and employee-ID sets from the service layer
7. Keep `prepared` (which contains `temporaryPassword`) internal to commit. Build the public preview with `previewPayload()` so passwords never enter preview rows.

Preview should say that credentials will be generated on commit.

### 5.2 Service layer

Add `previewTeachers(schoolId, body)` and `importTeachers(schoolId, body)` to `bulkImportService`.

`previewTeachers()`:

- Extract rows with `extractRows(body)`.
- Build the existing email set and school employee-ID set using the same helpers as `previewStaff()` at `services/identity/src/services/bulkImportService.ts:756-776`.
- Load the school password policy.
- Run `validateTeacherRows()`.
- Check `staffQuotaHeadroom()` and set `importableCount`, `canImport`, and the quota warning exactly as staff preview does at `:778-789`.
- Return the preview without writes.

`importTeachers()`:

- Re-run validation; never trust a successful preview token alone.
- Reject empty files and invalid files with `err.status = 400`, `err.code = "VALIDATION_FAILED"`, and `err.preview`.
- Check quota before the transaction and again under the transaction client. The current `staffQuotaHeadroom()` hardcodes module-level `prisma` (`services/identity/src/lib/quotaEnforcement.ts:4`, `:42-67`), so either extend it to accept a client or perform an inline transaction-scoped count; otherwise the second check is only a best-effort re-read and the race remains.
- Precompute password hashes **outside** the transaction with asynchronous bcrypt where available, or at minimum before opening the transaction, to avoid holding DB locks during expensive hashing.
- Inside one `prisma.$transaction` with a 300-second timeout:
  - re-check global email uniqueness;
  - re-check `employeeId` uniqueness within the school;
  - create each `User` with `role: "TEACHER"`, `schoolId`, temp-password fields, `isActive: true`, and `mustChangePassword: true`;
  - select only non-secret fields plus the temporary password in memory for the response.
- After commit, send verification emails when `emailAuthService.isEmailVerificationRequired()` is true (a platform setting, not a school policy) and add failures as warnings, matching `services/identity/src/services/bulkImportService.ts:856`, `:923-930`.
- Return the success result with `failedCount: 0`.

### 5.3 Request validation

Add a small route/schema guard for both POST bodies:

```ts
{
  sourceFileName: string (max 255, sanitized before audit),
  rows: Array<Record<string, unknown>> (1..1500)
}
```

Use the existing `validateBody` middleware (`services/identity/src/middleware/validate.ts:5`) with a schema in `services/identity/src/validation/schemas.ts`. Existing staff import routes do not use it (`services/identity/src/routes/userRoutes.ts:114-144`); the teacher flow should not copy that gap. Run the guard **before** `extractRows()`, because non-array bodies currently collapse to “No data rows found” (`services/identity/src/services/bulkImportService.ts:28-31`, `:794-807`). Cap the filtered rows at 1500 and let the validator re-enforce the cap.

### 5.4 Controllers and audit

Add controller methods beside the staff import methods in `services/identity/src/controllers/userController.ts`:

- `teacherImportTemplate`
- `previewTeacherImport`
- `importTeacherImport`

Success audit event:

- `bulk_teachers_imported`
- category `USER_MGMT`, entity `User`, outcome `SUCCESS`, sensitivity `PII`
- data: sanitized `sourceFileName`, `rowCount`, `createdCount`, `createdIds`, tags `["user", "teacher", "bulk-import"]`
- never include `temporaryPassword` or raw rows

Failure audit event:

- `bulk_teachers_import_failed`
- outcome `FAILURE`, sanitized `sourceFileName`, reason code/message
- never include uploaded password values or full PII rows

Sanitize `sourceFileName` with a basename operation, strip control characters, and cap length. Existing staff audit stores the raw body value (`services/identity/src/controllers/userController.ts:777`, `:787`, `:797`, `:814`, `:823`); do not repeat that.

`logSystemEvent()` swallows its own failures internally (`services/identity/src/lib/logger.ts:158`, `:237-239`), so controller `try/catch` blocks never observe them. Do not promise a caller-facing warning unless the logger is first changed to report failure. For MVP, log audit failures clearly server-side and leave the import result unchanged.

### 5.5 Routes

Add to `services/identity/src/routes/userRoutes.ts` near the staff import routes:

```ts
router.get("/api/schools/:schoolId/teachers/import/template.csv", ...);
router.post("/api/schools/:schoolId/teachers/import/preview", ...);
router.post("/api/schools/:schoolId/teachers/import", ...);
```

Role gate: `SCHOOL_ADMIN`, `PRINCIPAL`, `VPA`, `SUPER_ADMIN`. Keep `IT_ADMIN` excluded from this flow for MVP, matching existing staff import.

### 5.6 Security guardrails

| Existing pitfall | Teacher-import guardrail |
| :--- | :--- |
| Staff import allows all non-privileged staff roles by default (`bulkImport.ts:92-98`, `:705-708`) | Explicit `allowedRoles: ["TEACHER"]`; uploaded role ignored |
| Individual staff create allows privileged roles for some actors (`userRoutes.ts:114-120`, `userService.ts:585-588`) | Teacher import never calls `createStaff` |
| Staff import lacks `action.bulk_import.roster` gate (`userRoutes.ts:126/134/142`) | Add `requireCapability` to all teacher routes |
| Plan entitlement can be skipped internally (`entitlements.ts:113-124`) | Keep route-level capability check; do not treat entitlement as sufficient |
| Plaintext credentials are returned (`bulkImportService.ts:916`) | Return in the import response only, never log or audit, immediately offer CSV download; state that reveal remains possible until change/reset/TTL |
| Global unique email blocks reuse across tenants (`schema.prisma:169`) | Return a generic row error; do not reveal which tenant owns the email |
| Commit errors interpolate PII (`bulkImportService.ts:872`, `:882`) and audit free text reuses raw errors (`userController.ts:814`, `:823`) | Use generic teacher commit errors and sanitize audit `details`/`reason`; `redactSensitive` only redacts object keys (`logger.ts:48-49`, `:70-85`) |
| Quota checked outside transaction (`bulkImportService.ts:838-921`, `quotaEnforcement.ts:4`) | Extend `staffQuotaHeadroom()` for a transaction client or inline a transaction-scoped count |
| bcrypt inside transaction (`bulkImportService.ts:887`, `:920`) | Precompute hashes before the transaction |
| Unsanitized `sourceFileName` in audit (`userController.ts:777`) | Sanitize before audit and error messages |
| Audit failures swallowed inside `logSystemEvent()` (`logger.ts:158`, `:237-239`) | Log server-side clearly; do not promise caller warnings without changing the logger |

---

## 6. Frontend implementation

### 6.1 API wrappers

Add to `src/features/bulk-import/api.ts`:

```ts
previewTeachers: (schoolId, rows, sourceFileName) =>
  api.post(`/api/schools/${schoolId}/teachers/import/preview`, {
    rows,
    sourceFileName,
  }) as Promise<BulkImportPreview>,

importTeachers: (schoolId, rows, sourceFileName) =>
  postImport(`/api/schools/${schoolId}/teachers/import`, rows, sourceFileName),

downloadTeacherTemplate: (schoolId) =>
  downloadTemplate(
    `/api/schools/${schoolId}/teachers/import/template.csv`,
    "teacher-import-template.csv"
  ),
```

Reuse `authHeaders()`, `postImport()`, and `downloadTemplate()` at `src/features/bulk-import/api.ts:5-58`; do not add another ad-hoc fetch helper. The preview cast matches the existing staff wrapper at `:76-80`. If `employeeId` stays in the commit response, widen `BulkImportCreated` and `credentialsToCsv()` (header currently has no employee column at `src/features/bulk-import/parseSpreadsheet.ts:134-154`) or make `postImport()` generic.

### 6.2 Modal

Extend `ImportRosterModal` from `kind: "student" | "staff"` to `kind: "student" | "staff" | "teacher"` at `src/features/bulk-import/ImportRosterModal.tsx:66-77`, but do not stop there: the modal has eight copy sites that would silently route `teacher` to staff copy at `:124-125`, `:128-133`, `:165-173`, `:208-212`, `:227-231`, `:314-318`, `:413-416`, and `:451-452`. Add explicit `kind === "teacher"` branches at every one of those sites.

Teacher-specific behavior:

- title/subtitle from `bulkImport.titleTeachers` / `bulkImport.subtitleTeachers`;
- template hint from `bulkImport.downloadTeacherTemplateHint`;
- confirm title from `bulkImport.confirmTitleTeacher` and confirm text from `bulkImport.confirmTextTeachers`;
- row-copy and confirm text make clear that all rows become `TEACHER`;
- warnings from the server are displayed verbatim; do not add duplicate client-side keys for ignored columns;
- success copy uses `bulkImport.importedTeachers`;
- credential CSV follows the existing `${kind}-credentials-${date}.csv` pattern at `:210`, producing `teacher-credentials-YYYY-MM-DD.csv`;
- credential hint explains immediate CSV delivery and that reveal remains possible until change/reset/TTL;
- no password or role column appears in the UI instructions.

Keep the existing `upload → preview → done` state machine, `confirmAction()` before commit, `FeatureModalShell`, dropzone, row table, and error banner. Do not introduce a second modal implementation.

### 6.3 Entry point

In `src/pages/School/StaffManagement.tsx`:

- add `showTeacherImportModal` state;
- add `canImportTeachers` derived from `hasCapabilityOrRole(capabilities, "action.bulk_import.roster", ["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"], user?.role)`; this is intentionally stricter than the existing role-only `canImportStaff` at `:106-110`, and the difference should be called out in the UI copy;
- `hasCapabilityOrRole` is already imported at `:25` and its signature matches `src/lib/capabilities.ts:837-846`;
- render an **Import teachers** button near the existing **Import staff** button at `:448-459`;
- render a second `ImportRosterModal kind="teacher"` with the three teacher API callbacks;
- on success, refetch the staff list and show `t("pages:bulkImport.importedTeachers", { count: result.createdCount ?? result.created.length })`, matching `:489-491`.

The existing staff import button and modal must remain intact.

### 6.4 i18n

Add teacher keys to the `pages.bulkImport` namespace in all seven catalogs:

- `titleTeachers`, `subtitleTeachers`
- `downloadTeacherTemplateHint`
- `importedTeachers`
- `confirmTitleTeacher`, `confirmTextTeachers`
- `credentialsHintTeachers`

Do not add `ignoredRoleColumn`, `ignoredPasswordColumn`, or `teacherOnlyNote`: the modal already renders server warnings verbatim at `ImportRosterModal.tsx:354-359`, so those keys would duplicate or contradict the server response.

English source lives in `src/i18n/catalogs/en.ts:7443-7476`; locale files under `src/i18n/catalogs/locales/` are deep-merged into runtime catalogs at `src/i18n/catalogs/translations.ts:18-27`. Do not add hard-coded user-facing strings in components, and validate through `localeResources` / `i18n:check`.

### 6.5 UX acceptance details

- Template download works before any file is selected.
- Upload accepts the same formats as staff import and shows the file name and row count.
- Parse errors are readable and do not expose stack traces.
- Preview shows row number, valid/error state, normalized teacher summary, and warnings.
- Import button is disabled when `preview.canImport !== true`.
- Confirmation states that the import is atomic and that all rows will become teacher accounts.
- On success, credentials CSV is available and the immediate-delivery/reveal-window warning is shown.
- On validation failure from commit, the modal returns to preview with the server's row report.
- Closing and reopening the modal resets all state, matching `ImportRosterModal.tsx:105-120`.

---

## 7. Phased delivery

| Phase | Deliverables | Exit condition |
| :--- | :--- | :--- |
| 0 — Contract | Finalize template header, API names, role/capability gates, credential policy | Product and engineering sign off on §3 and §4 |
| 1 — Backend | Domain helper, service wrappers, controllers, routes, gateway mapping, entitlement rule, request schema, audit | `tests/teacher-import.test.ts` passes; API preview/commit works in dev |
| 2 — Frontend | API wrappers, modal `kind="teacher"`, Staff Management entry, i18n in seven catalogs | UI flow works end to end with the dev gateway |
| 3 — Hardening | Atomicity, quota recheck, hash precompute, filename sanitization, credential redaction, error-report follow-ups | Security checklist in §5.6 verified |
| 4 — Optional | XLSX template, failed-row CSV, skip-existing/upsert mode, welcome email, async jobs, audit UI | Scheduled separately; not required for MVP |

---

## 8. Tests and verification

### 8.1 New test files

| File | Coverage |
| :--- | :--- |
| `tests/teacher-import.test.ts` | Pure domain tests using the `tests/bulk-import.test.ts` assert-counter style: teacher-only role enforcement, ignored role/password columns, duplicate emails, duplicate employee IDs, date parsing, row cap, generated password policy, preview shape, atomic result shape |
| `tests/teacher-import-template.test.ts` | Template header order, example row parses through `parseRosterFile()`, no `role`/`password` columns, file name contract |
| `tests/teacher-import-api.test.ts` | Optional integration tests using `tests/helpers/http.ts` + `loginAs()` from `tests/helpers/auth.ts`: preview no writes, commit creates only `TEACHER`, bad row rejects whole batch, tenant isolation, quota 403, duplicate email, credential response shape, audit event |

Add source-contract assertions inside the same tsx tests, following `tests/bulk-import.test.ts:548-657`:

- route file contains all three teacher routes, `requireTenant`, role gate, and `requireCapability`;
- gateway maps `teachers` to Identity and includes the import timeout;
- entitlement rule matches `/teachers/import`;
- `StaffManagement.tsx` renders the teacher import button and modal;
- `ImportRosterModal.tsx` supports `kind: "teacher"` **and** has explicit teacher branches at every student/staff ternary;
- all seven catalogs contain the new `bulkImport` teacher keys.

### 8.2 Commands

Add to `package.json`:

```json
"test:teacher-import": "tsx tests/teacher-import.test.ts && tsx tests/teacher-import-template.test.ts"
```

Include `test:teacher-import` in the `test:unit` chain.

Verification sequence:

```powershell
npm run lint
npm run test:bulk-import
npm run test:teacher-import
npm run test:unit
npm run test:ux-wiring
npm run test:i18n
npm run build
npm run i18n:check
npm run test:ui-drift
```

On Windows PowerShell, set extra memory with `$env:NODE_OPTIONS="--max-old-space-size=8192"; npm run build` if Vite reports `insufficient memory`. Use the explicit `npm.cmd` path if script execution is disabled.

Known baselines to compare, not fix in this feature:

- `i18n:check`: 33 critical-path English leftovers per locale, plus `de`, `hi`, and `zh-Hans` pages missing 31 leaf keys for `gradesImport`;
- `test:ui-drift`: `shadow-sm 40 > 28`, `text-[10px] 20 > 19`.

If integration tests run against a live gateway, use `tests/helpers/fixtures.ts` seeded users and verify with a school-admin login. Use `loginAs()` from `tests/helpers/auth.ts`; do not commit credentials or generated CSVs.

---

## 9. Risks and open questions

| Risk / question | Recommendation |
| :--- | :--- |
| Is `employeeId` mandatory? | Keep optional for MVP, matching staff import. Make it required only if the school's identity policy mandates it. |
| Should partial import be supported? | No for MVP. Atomic import keeps credential delivery and seat accounting simple. Add `skip-existing` as an explicit Phase 4 mode. |
| Should a supplied password be honored? | No. Ignore `password` in the teacher template and upload to avoid weak passwords and plaintext spreadsheet secrets. |
| Should teachers receive credentials by email/SMS? | No in MVP. Return plaintext credentials in the import response, immediately offer CSV download, and describe them as one-time delivery; the underlying encrypted hash remains revealable until changed/reset/TTL. Add a secure welcome-link flow later. |
| Should the template be XLSX instead of CSV? | CSV matches the existing staff template and keeps server dependencies unchanged. XLSX can be generated in the browser or added to Identity later. |
| Should teacher import create staff-service records? | Not for MVP. The platform currently treats staff as Identity `User` rows; add a follow-up if operational staff modules require mirrored records. |
| Should existing staff import be replaced? | No. Keep it for non-teacher roles. Teacher import is a narrower, safer entry point. |
| What happens if audit logging fails? | `logSystemEvent()` swallows its own errors, so MVP logs server-side only; changing that is a prerequisite for returning a caller warning. Never include secrets in fallback logs. |
| What if two admins import concurrently? | Re-check quota under the transaction client (extend `staffQuotaHeadroom()` or inline the count) and re-check uniqueness inside the transaction; one batch may fail cleanly with `QUOTA_EXCEEDED` or a duplicate error. |
| What if a file contains a `role` column? | Delete the normalized `role` key after `normalizeRowKeys()` and add one warning; do not fail the row. Raw header stripping is insufficient because aliases normalize into canonical keys. |

---

## 10. Acceptance criteria

- [ ] A school admin, principal, VPA, or super admin sees **Import teachers** in Staff Management only when the capability/role gate passes.
- [ ] The admin can download `teacher-import-template.csv` before uploading anything.
- [ ] The template has the exact §3.2 header, an example row, and no `role` or `password` column.
- [ ] CSV, XLSX, and XLS uploads are parsed with the shared parser and show row numbers; CSV date cells must use `YYYY-MM-DD`.
- [ ] Preview reports every row as valid or error, shows warnings, and makes no writes.
- [ ] All rows become `role = "TEACHER"` even if the file contains a different `role`.
- [ ] A supplied `password` column is ignored and the server generates a policy-compliant temporary password.
- [ ] Any invalid row prevents the entire commit; no partial teacher accounts are created.
- [ ] Duplicate emails, duplicate employee IDs, invalid dates, empty required fields, and row-cap violations are reported.
- [ ] Seat headroom is enforced in preview and again under the transaction client at commit.
- [ ] Created users have `schoolId` set to the route school, `isActive: true`, encrypted temp-password fields, and `mustChangePassword: true`.
- [ ] The response returns temporary passwords for immediate CSV download, and the disclosure explains that reveal remains possible until change/reset/TTL.
- [ ] No plaintext password appears in audit logs, SystemLog data, error messages, or test fixtures.
- [ ] Success and failure audit events use a sanitized file name and correct outcome.
- [ ] Existing student and staff import flows continue to pass their tests unchanged.
- [ ] All new user-facing strings are translated in all seven catalogs.
- [ ] `npm run lint`, `npm run test:teacher-import`, `npm run test:unit`, `npm run test:ux-wiring`, `npm run test:i18n`, and `npm run build` pass.
