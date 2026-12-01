# Bulk roster import (CSV / Excel) — Plan

> **Status:** Phases 1–2 done (2026-07-30); registrar student import with optional parent accounts, partial success, quota/ID allocation, and audit implemented (2026-11-18)
> **Scope:** School Admin, Registrar (and allowed roles) import **students** or **staff** from a CSV or Excel spreadsheet into an **existing school**; students import valid rows independently, staff remains one atomic batch
> **Companion:** `ONBOARDING_AND_ADMISSION_PLAN.md`, `docs/STAFF_WORKFORCE_PLAN.md`, `IMPLEMENTATION_STATUS.md`  
> **UI:** `/{slug}/students` (Import students); `/{slug}/staff` (Import staff); `/{slug}/registrar` Directory tab (Import students)

---

## 0. Product intent (plain English)

Schools that already have a paper or spreadsheet roster should not re-type every person. An authorized staff member uploads a **CSV** or **Excel (.xlsx)** file. The system:

1. Parses and **previews** every row (errors highlighted before anything is saved).
2. On confirm, **student imports create every valid row and skip/report failures**; staff imports remain atomic (if any row fails, no staff accounts are created).
3. Returns a **credentials download** (email + temporary password) so the school can distribute logins; when `parentEmail` is supplied, created parent credentials are included.
4. Supports the same for **students** and **staff** (separate templates and endpoints).

**Out of scope for this plan (later):** admission-pipeline import (applications + fee/docs gates), update/upsert of existing users, photo/document bulk upload, import history/async jobs.

---

## 1. Current gaps (audit)

| Area | Today | Gap |
| :--- | :--- | :--- |
| Student create | One-at-a-time `POST …/students` (`createStudent`) | No batch / file import |
| Staff create | One-at-a-time `POST …/staff` (`createStaff`) | No batch / file import |
| CSV | Export only (admissions, payroll, reports) | No import parser |
| Excel | MIME allowlist in classroom storage only | No `xlsx` / `exceljs` dependency for roster import |
| Atomicity | Single-row Identity commits | No all-or-nothing multi-row transaction |
| Classroom | Optional after single create (soft-fail) | No column-driven class assign in batch |
| Credentials | Shown once in modal for one user | No batch credentials export |

---

## 2. Target behavior

### 2.1 Mental model

| Concept | Meaning |
| :--- | :--- |
| **Template** | Downloadable CSV/XLSX with required headers + example row |
| **Parse** | Client reads file → normalized row objects (server re-validates) |
| **Preview / dry-run** | Server validates every row against school data; returns row errors; **writes nothing** |
| **Commit** | Same payload; Identity runs one DB transaction; all creates or none |
| **Credentials file** | One-time download of `email,temporaryPassword,name,role` for the batch |
| **Atomic** | All Identity `User` inserts for the batch succeed together, or the transaction rolls back |

**Product rule for “atomic”:** Guaranteed for **Identity account creation** (the source of truth for students and staff logins). Optional classroom membership is **not** part of the atomic boundary (same honesty as today’s single enroll: user can exist without a class seat). Phase B may soft-assign classrooms after a successful commit.

### 2.2 Which create path?

| Import type | Path | Why |
| :--- | :--- | :--- |
| Students | **Direct Identity create** (same rules as Students → Enroll new student) | Existing-school roster migration; no admission fee/docs gates |
| Staff | **Direct Identity create** (same rules as Add staff member) | Staff microservice is leave/payroll, not hiring |

Do **not** create `AdmissionApplication` rows or run the Lifecycle enroll saga for bulk import. Registrar / public apply remain the path when fee/docs policy matters.

### 2.3 Who can import

| Import | Roles (match create APIs) |
| :--- | :--- |
| Students | `SCHOOL_ADMIN`, `REGISTRAR` |
| Staff | `SCHOOL_ADMIN`, `PRINCIPAL`, `VPA` |

School-scoped: actor’s `schoolId` must match the target school (same guards as existing create routes).

### 2.4 File formats & size

| Format | Extension | Notes |
| :--- | :--- | :--- |
| CSV | `.csv` | UTF-8; comma-separated; header row required |
| Excel | `.xlsx` | First worksheet only; header row = row 1 |

| Limit | Value |
| :--- | :--- |
| Max rows per commit | **1500** (configurable constant; reject above with clear error) |
| Max file size (if server upload later) | 5 MB |
| Empty rows | Ignored |
| Duplicate email **within file** | Fail dry-run / fail commit (treat as row errors) |
| Email already in DB | Fail that row (and thus fail whole atomic commit) |

### 2.5 Column schemas

Headers are **case-insensitive**; aliases allowed (listed). Unknown columns ignored with a preview warning.

#### Students template

| Column | Required | Maps to | Notes |
| :--- | :--- | :--- | :--- |
| `name` | Yes | `User.name` | Trimmed |
| `email` | Yes | `User.email` | Lower-cased; globally unique |
| `classGroup` | Yes (XLSX) | resolve → `gradeLevelId` + classroom membership | Prefer homeroom **name**; class code also accepted; unknown/ambiguous group fails the row |
| `gradeLevel` | Alt (legacy CSV) | resolve → `gradeLevelId` | Prefer grade **code** or **name** at this school (*or `gradeLevelId` UUID) |
| `gradeLevelId` | Alt | `User.gradeLevelId` | If both present, Id wins |
| `dob` | No | `dob` | ISO `YYYY-MM-DD` preferred |
| `gender` | No | `gender` | As today (free text / school convention) |
| `phone` | No | `phone` | |
| `address` | No | `address` | |
| `parentName` | No | `parentName` | Contact field; also names a created parent account when `parentEmail` is present |
| `parentPhone` | No | `parentPhone` | Contact field; copied to created parent account |
| `parentEmail` | No | `Parent User` + `ParentStudent` link | Optional single parent/guardian login; existing PARENT accounts are linked, non-parent/other-school emails and emails used by students in the same file fail that row |
| `feeCohort` | No | `feeCohort` | `NEW` \| `RETURNING` (default `NEW`) |
| `classroomCode` | Alt (legacy CSV) | resolve → classroom id | Soft-assign after commit; prefer `classGroup` in XLSX |
| `password` | No | custom password | Else auto temp (≥8); `mustChangePassword: true` |

#### Staff template

| Column | Required | Maps to | Notes |
| :--- | :--- | :--- | :--- |
| `name` | Yes | `User.name` | |
| `email` | Yes | `User.email` | |
| `role` | No | `role` | Default `TEACHER`; must be school-assignable; **not** `STUDENT` / `PARENT` / `SUPER_ADMIN` |
| `phone` | No | `phone` | |
| `address` | No | `address` | |
| `dob` | No | `dob` | |
| `gender` | No | `gender` | |
| `joiningDate` | No | `joiningDate` | Default = import day |
| `password` | No | custom | Else auto; school `securityPolicy.passwordMinLength` applies |

### 2.6 Resolution rules (server)

1. **Class groups:** Load homeroom classrooms (`subjectId` null) for `schoolId`. `classGroup` matches name or class code case-insensitively; resolve `gradeLevelId` from the homeroom and add student membership after commit. Unknown or ambiguous match → row error.
2. **Grade levels:** Legacy CSV still resolves `gradeLevel` against Academic grade levels by code/name. The XLSX template derives grade from `classGroup`.
3. **Roles:** Normalize (`teacher` → `TEACHER`); reject invalid via existing `isSchoolAssignableRole`.
4. **Emails:** Trim + lower-case; reject if exists in Identity **or** duplicate in batch.
5. **Passwords:** Reuse `createStudent` / `createStaff` generation + `assertPasswordForSchool` for staff.
6. **Classroom fallback:** Legacy CSV `classroomCode` resolves to a homeroom id after validation; failed assignment warns but still creates the student.

### 2.7 Atomic commit algorithm (Identity)

```
1. Authenticate + authorize + assert school scope
2. Normalize + validate all rows (same as dry-run)
3. If any row has errors → 400 with { ok: false, rows: [...] }; write nothing
4. prisma.$transaction(async (tx) => {
     for each row:
       assert email still free (race)
       create User (same fields as createStudent / createStaff)
       collect { user, temporaryPassword }
   })
5. Return { ok: true, created: [...], credentialsDownloadHint }
6. (Phase B) Best-effort classroom member POSTs; report classAssignFailed[] separately
```

On any throw inside the transaction → full rollback → client sees failure and **zero** new users.

### 2.8 Credentials handling

- Response includes `temporaryPassword` per created user (same as single create).
- UI offers **Download credentials CSV** immediately (and warn: passwords shown once).
- Do **not** email passwords in MVP (align with current Add Staff / Enroll Student).
- Optional later: welcome email toggle (reuse admission `sendWelcomeEmail` path).

### 2.9 UI surfaces

| Surface | Behavior |
| :--- | :--- |
| Students page header | **Import students** → `FeatureModalShell` wizard |
| Staff Management header | **Import staff** → same wizard pattern |
| Wizard steps | (1) Download template (2) Upload file (3) Preview table + errors (4) Confirm import (5) Success + credentials download |
| Empty / errors | Honest copy; no fake progress percentages |
| Confirm | `confirmAction` before commit when preview is clean |
| Toasts | Success count; never `window.alert` |

Follow Executive Slate + `sms-ui-consistency` (PageShell patterns on host pages; modal uses existing FeatureModalShell).

---

## 3. Owning services

| Concern | Service |
| :--- | :--- |
| Parse helpers (shared pure) | Prefer `packages/` or Identity `src/domain/bulkImport.ts` + mirrored SPA validators |
| Dry-run + atomic create | **Identity** |
| Gateway routes | `api-gateway` school suffixes (reuse `students` / `staff` or add `student-imports` / `staff-imports`) |
| Grade level list for resolve | **Academic** (Identity already has patterns / client, or SPA passes resolved ids after preview) |
| Classroom assign (Phase B) | **Classroom** |
| Admission / Lifecycle | **Not used** for this feature |
| Staff leave/payroll | **Not written** on hire |

### Recommended APIs

```
POST /api/schools/:schoolId/students/import/preview
POST /api/schools/:schoolId/students/import
POST /api/schools/:schoolId/staff/import/preview
POST /api/schools/:schoolId/staff/import

GET  /api/schools/:schoolId/students/import/template.csv
GET  /api/schools/:schoolId/staff/import/template.csv
```

**Body (preview & import):**

```json
{
  "rows": [
    { "name": "…", "email": "…", "gradeLevel": "Grade 7", "feeCohort": "NEW" }
  ],
  "sourceFileName": "roster.xlsx"
}
```

**Preview response:**

```json
{
  "ok": true,
  "rowCount": 42,
  "validCount": 40,
  "errorCount": 2,
  "rows": [
    { "index": 0, "ok": true, "normalized": { "…": "…" } },
    { "index": 1, "ok": false, "errors": ["email already exists", "gradeLevel not found"] }
  ]
}
```

**Import response (success):**

```json
{
  "ok": true,
  "createdCount": 40,
  "created": [
    { "id": "…", "name": "…", "email": "…", "role": "STUDENT", "temporaryPassword": "…" }
  ]
}
```

**Import response (reject):** same shape as preview with `ok: false` and HTTP 400 — no partial creates.

Client may parse CSV/XLSX locally and POST JSON (MVP — no multipart on Identity). Server remains authoritative for validation and atomicity.

---

## 4. Implementation phases

### Phase 0 — Spec lock (this doc)

- [x] Product rules: direct create, atomic Identity batch, CSV + XLSX, separate student/staff
- [x] Confirm max rows (1500) and column aliases with product owner if needed

### Phase 1 — Backend (Identity) MVP

- [x] Shared row normalize/validate for students & staff
- [x] `preview` endpoints (no writes)
- [x] `import` endpoints with `prisma.$transaction` all-or-nothing
- [x] Template CSV download routes
- [x] Gateway wiring + RBAC parity with create (school suffix `students` / `staff` → identity)
- [x] Unit tests: valid batch, duplicate email in file, existing email, missing grade, rollback on mid-batch failure, staff invalid role, password policy

### Phase 2 — Frontend

- [x] `xlsx` (SheetJS) in SPA for `.xlsx` + simple CSV parser
- [x] Import wizard modal (students + staff)
- [x] Template download buttons
- [x] Preview table (error rows rose / valid emerald muted)
- [x] Commit + credentials CSV download
- [x] Wire Students + Staff Management headers

### Phase 3 — Classroom column (optional)

- [ ] Optional `classroom` on student rows
- [ ] After successful Identity commit, assign members; return `classAssignFailed[]`
- [ ] Document that class assign is best-effort (not atomic with Identity)

### Phase 4 — Hardening (later)

- [ ] Server-side multipart upload (large files / untrusted clients)
- [x] Audit log row: who imported N users, filename, timestamp
- [x] Welcome emails for created parent accounts (via `findOrCreateUser`)
- [ ] Upsert / “skip existing” mode (explicit, non-default — breaks strict atomic create semantics; document carefully)
- [x] Parent User + link columns (`parentEmail` plus optional `parent2Email`, up to two guardians per student; generated XLSX template includes all guardian fields)

---

## 5. Acceptance / verify

### Students

- [ ] Download student template; fill 3 rows; preview shows 3 valid
- [ ] Introduce bad email + unknown grade → preview errors; valid rows still import and the done step lists skipped rows
- [ ] Fix file; Import → 3 students appear on Students list with correct grade / fee cohort
- [ ] Credentials CSV downloads and passwords allow login with must-change (including created parent rows)
- [ ] Duplicate email vs existing user → that row is skipped and reported; other valid rows import
- [ ] Seat limit shown in preview; valid rows beyond remaining seats are skipped and reported
- [ ] Registrar can import; Teacher cannot (403)

### Staff

- [ ] Staff template; roles TEACHER / ACCOUNTANT etc.; invalid `STUDENT` role rejected
- [ ] Atomic fail on one bad row leaves staff count unchanged
- [ ] Successful import appears on Staff Management; credentials download works
- [ ] Rows with a blank Employee ID receive a generated ID; supplied IDs are kept and do not consume the counter
- [ ] Principal/VPA/Admin can import; Registrar cannot (403)

### Regression

- [ ] Single Enroll student / Add staff still work
- [ ] Admission apply / enroll unchanged
- [ ] `npm run test` (scoped identity + new bulk-import tests) green; rebuild `identity` + `api-gateway` + `frontend-spa`

---

## 6. Engineering notes

| Topic | Decision |
| :--- | :--- |
| Parser location | SPA parses file → JSON; Identity validates (keeps Identity free of Excel deps in MVP) |
| Excel library | `xlsx` (SheetJS) in frontend `package.json` only for Phase 2 |
| Transaction timeout | Size batch for 1500 bcrypt hashes — staff import uses a 300s interactive transaction timeout; student import hashes before each create outside a transaction |
| Idempotency | No silent skip; re-import same emails fails (emails exist). Client should not double-submit (disable button) |
| Events | Optional later `user.bulk_imported`; not required for MVP |
| Docs on ship | Flip this banner to Done; update APP_FEATURES_OVERVIEW Students/Staff rows; changelog below |

### Why not Lifecycle / admission bulk?

Admission enroll enforces fee/docs policy, creates applications, and may create parent users. Roster migration for an **already operating school** matches **direct enroll**, not public apply. Mixing them would surprise admins (“why didn’t my 200 students import?” because entrance fee unpaid).

### Honest atomicity boundary

```
[ CSV / XLSX ]
      │
      ▼
[ SPA parse + preview UI ]
      │  POST rows JSON
      ▼
[ Identity preview / import ]
      │  prisma.$transaction  ← ATOMIC boundary
      ▼
[ User rows committed or none ]
      │
      ▼ (Phase B, optional, best-effort)
[ Classroom membership ]
```

---

## 7. Change log

### 2026-11-29 — Generated student & staff IDs on import

- **Change:** Student and staff/teacher import rows with a blank ID now receive a generated ID from the school's configurable Identity Number rules; supplied IDs remain authoritative and do not consume a counter. Student IDs accept normalized uppercase IDs of 4–64 characters (previously digits-only 4–20). Preview rows show that an ID will be generated without consuming a counter.
- **Services:** identity (`bulkImportService`, `domain/bulkImport`, `allocateStudentId`, `allocateIdentityNumber`)
- **UI / API:** `POST …/students|staff|teachers/import(/preview)`
- **Status:** done
- **Verify:**
  - [ ] Import a student row with no ID → generated numeric ID (default `100000+`)
  - [ ] Import a staff row with no ID → generated `EMP…` ID
  - [ ] Import a row with a supplied ID → ID preserved and counter not advanced
  - [ ] `npm run test:bulk-import`, `npm run test:teacher-import`, `npm run test:identity-numbers`

### 2026-07-30 — Phases 1–2 shipped

- **Change:** Schools can import students and staff from CSV/Excel via preview + atomic Identity batch create; credentials CSV download; templates on Students and Staff Management.
- **Services:** identity, frontend-spa
- **UI / API:** `/{slug}/students`, `/{slug}/staff`; `POST …/students|staff/import(/preview)`; `GET …/import/template.csv`
- **Status:** done (Phases 1–2); Phase 3 classroom column open
- **Verify:**
  - [ ] Download template → fill → preview → import; credentials download works
  - [ ] One bad row rejects whole batch (zero creates)
  - [ ] `npm run test:bulk-import`

### 2026-07-30 — Plan authored

- **Change:** Defined CSV/Excel bulk import for students and staff with atomic Identity batch create, preview/dry-run, templates, and credentials download; classroom assign deferred as best-effort Phase B.
- **Services:** identity, api-gateway, frontend-spa (planned)
- **UI / API:** `/{slug}/students`, `/{slug}/staff`; `…/students/import*`, `…/staff/import*`
- **Status:** superseded — Phases 1–2 shipped 2026-07-30 (see header status)
- **Verify:** n/a until Phase 1–2 land
