# Grade Sheet Integration Plan

**Status:** Draft for review
**Scope:** Grade sheet templates (student/parent copies), assessment totals, QR verification, settings for single/multiple assessment periods.

---

## 1. Goal

When grades are released, the grade sheet given to students and parents should:

1. **G1 - Totals only:** show one total per subject per assessment (e.g. "Term 1 Midterm", "2nd Period"), never the raw Gradebook Structure headers (CA / EXAM / etc.).
2. **G2 - QR verification:** carry a QR code that resolves to a public verification page so a printed sheet can be checked for authenticity.
3. **G3 - Configurable assessments:** a school setting chooses whether the sheet shows **one** assessment or **multiple**, and which assessments to show.

---

## 2. Current state (verified in code)

| Area | Where | Behaviour today |
|---|---|---|
| Template registry | `src/features/gradesheets/registry.ts` | 4 templates: `TEMPLATE_1` (Classic), `TEMPLATE_2` (Modern), `INTL_STANDARD_TERM` (Term), `INTL_EXECUTIVE` (Executive) |
| Template dispatch | `src/features/gradesheets/components/GradeSheetView.tsx` | `INTL_*` → `AcademicSummaryGradeSheet`; `TEMPLATE_2` → `MasteryBarsReport`; default → `LedgerReport` |
| Data assembly | `src/features/gradesheets/assembleGradeSheet.ts` | Builds `columns` from `school.gradebookConfig` categories (CA/EXAM…) and renders them as table headers |
| Header rendering | `src/features/gradesheets/components/LedgerReport.tsx:56` | `<th>` per structure column - the headers the user does not want |
| Grade sheet page | `src/pages/School/GradeSheet.tsx`; routes `src/App.tsx:425-436` | Fetches `/api/students/:studentId/grades`, filters to the current `examId`, renders template, PDF via `html2canvas` + `jspdf` (`src/lib/pdf-download.ts`) |
| Release gate | `services/academic/src/services/examService.ts` `getStudentGrades()` | Returns only `ACCEPTED` entries or entries whose exam has `isGradesReleased = true` |
| Server PDFs | `services/academic/src/controllers/pdfController.ts` + `routes/pdfRoutes.ts` | Puppeteer HTML→PDF (`lib/pdfService.ts`); own simplified assembly in `getGradeSheetData()` |
| Template setting | `School.gradeSheetTemplate` (`services/identity/prisma/schema.prisma:52`) | Picked in `src/features/settings/components/AppearanceSettingsTab.tsx:107`; saved via `services/identity/src/services/schoolService.ts:304`; validated in `services/identity/src/validation/schemas.ts:237`; typed in `src/store/authStore.ts:35` |
| Template previews | `GradeReleasePreviewModal.tsx`, `TemplatePreviewRenderer.tsx` | Use `sampleGradeSheetData(...)` |
| Existing QR/verify pattern | Receipts: `services/finance/src/routes/financeRoutes.ts:395` `GET /api/public/receipts/verify/:code` → `src/pages/PublicReceiptVerifyPage` at route `/verify/receipt/:code` (`src/App.tsx:291`) | Reusable blueprint |
| QR library | Root `package.json`: `qrcode ^1.5.4` | Available in the frontend; **not** in `services/academic` |
| Gateway | `services/gateway/src/server.ts` | `/api/public/receipts` → finance (line 189); other `/api/public/*` defaults to identity (line 202) |

---

## 3. Design decisions

### 3.1 What is an "assessment"?

An assessment = one **ExamComponent** (e.g. *Term 1 · Midterm*). It belongs to a calendar **period**. This maps exactly to the user's examples ("Term one Midterm", "2nd Period").

- The settings picker lists assessments **grouped by period**.
- Stored value is a list of **assessment (ExamComponent) ids**, not bare period ids, because a period can contain several assessments and "the total for that assessment" must be unambiguous.

### 3.2 How is a subject total computed for one assessment?

For each released grade entry of the student in that assessment:

1. Group by subject.
2. For each subject, collect entries per `structureColumnId` and average scores across classrooms.
3. Resolve the effective structure for the component (`resolveEffectiveAssessmentStructure` in `src/lib/assessmentStructure.ts`) and compute the total with `computeAssessmentTotal`.
4. If the component has no structure, fall back to the existing weighted/average logic.
5. Round to 1 decimal, derive letter/remark from the grade legend.

Only released grades are used (the API already enforces this).

**Legacy entries (critical):** `GradeEntry.structureColumnId` can be `null` (entries created by the old exam sheet; verified in `upsertGradeEntry`). Their `score` is already a percentage, while `computeAssessmentTotal` treats input as raw points and divides by the column `maxScore`. Rule: map null-structure entries onto the component's exam column (same as `getAssessmentGrades` does) and treat the score as a percentage - never feed it through `computeAssessmentTotal` as points, or a 85% score on a 50-point column becomes 100%.

### 3.3 Sheet layout

`Subject | <assessment 1> | <assessment 2> | … | Total/Average | Grade | Remark`

- **SINGLE mode:** exactly one assessment column - the exam currently being viewed.
- **MULTIPLE mode:** one column per configured assessment (cap at 6 columns for print legibility), plus an average column.
- `columns` (CA/EXAM) stay in `GradeSheetData` for backward compatibility but templates stop rendering them.

### 3.4 QR verification

Two options were considered:

| Option | How | Verdict |
|---|---|---|
| A. Signed URL (HMAC payload in the QR) | No DB write | Cannot revoke, breaks on secret rotation |
| **B. Opaque code stored in DB (recommended)** | Random code → `GradeSheetVerification` row | Revocable, auditable, mirrors the receipt pattern |

QR payload: `${APP_URL}/verify/gradesheet/${code}` (e.g. `https://gnetsms.com/verify/gradesheet/GS-8f3k2m...`).

**Code stability (critical):** a code is stable for `(studentId, examId, assessmentIds)`. Rows are append-only and old codes stay valid forever; a grade change must never rotate or revoke a code silently, or every previously printed sheet's QR becomes invalid. `payloadHash` is stored for audit only. The issue endpoint must build the snapshot from server-side data, never trust client-supplied totals.

The verification page shows **only**: school name/logo, student name, exam title, assessment labels + period labels, issue date, and `VALID` / `REVOKED`. **No DOB, guardian, or full marks** (privacy). A subject-total table can be enabled later behind a product decision (see §11).

### 3.5 Backward compatibility

- Default setting is `SINGLE` → same scope as today's page (one exam), only the presentation changes (totals instead of structure headers).
- Existing `School.gradeSheetTemplate` values keep working.
- Existing PDFs are unaffected; new ones include the QR.

---

## 4. Data model changes

### 4.1 Identity service (`services/identity/prisma/schema.prisma`)

```prisma
model School {
  // ...existing fields
  /// JSON: { mode: "SINGLE" | "MULTIPLE", assessmentIds: string[] }
  gradeSheetPeriodSettings String?
}
```

- `services/identity/src/validation/schemas.ts` - accept `gradeSheetPeriodSettings: z.string().optional()`.
- `services/identity/src/services/schoolService.ts` - include in the update data.
- `src/store/authStore.ts` - add to the `School` type.

### 4.2 Academic service (`services/academic/prisma/schema.prisma`)

```prisma
model GradeSheetVerification {
  id            String    @id @default(uuid())
  code          String    @unique
  schoolId      String
  studentId     String
  examId        String?
  /// JSON array of ExamComponent ids shown on the sheet
  assessmentIds String
  /// sha256 of the canonical snapshot used to detect post-issue edits
  payloadHash   String
  issuedBy      String?
  issuedAt      DateTime  @default(now())
  revokedAt     DateTime?

  @@index([schoolId])
  @@index([studentId])
  @@schema("academic")
}
```

---

## 5. Implementation phases

### Phase 1 - Totals-only assembly (core)

**Files**
- `src/features/gradesheets/types.ts` - add:
  ```ts
  export type GradeSheetAssessment = {
    id: string;
    label: string;        // "Term 1 · Midterm"
    shortLabel: string;   // "T1 Mid"
    periodLabel?: string;
  };
  // GradeSheetData:
  assessments: GradeSheetAssessment[];
  // GradeSheetSubject:
  assessmentTotals: Record<string, number | null>;
  ```
- `src/features/gradesheets/assembleGradeSheet.ts`
  - Accept `assessments` (resolved ids) in the input.
  - Group entries per assessment (`examComponentId`, falling back to `examId`).
  - Compute per-subject totals (§3.2).
  - Keep `columns` populated for compatibility.
- `src/features/gradesheets/sampleData.ts` - sample assessments for previews; add `assessmentTotals` to sample subjects and an assessments override to `SampleGradeSheetOverrides`.
- **Tests:** `tests/gradesheet-assessment-totals.test.ts` (pure function) covering: single assessment, multiple assessments, legacy null `structureColumnId` entry, missing structure fallback, multiple classrooms averaged, unreleased entries excluded.

### Phase 1b - Grade sheet page selects the assessments

**File:** `src/pages/School/GradeSheet.tsx`

- Stop filtering grades to the route `examId`. Keep all released grades and filter by the resolved assessment ids (single = the current exam's component; multiple = the configured list).
- Fetch exam metadata from `GET /api/exams/:examId` instead of `grades[0].exam`, so the page renders when the current exam has no grades but other assessments do.
- Adjust the "No Grades Found" empty state to key off the final filtered set.
- Map `examComponentId → period` from the academic calendar (already loaded via `useAcademicCalendarQuery`) for column labels.

### Phase 2 - Templates render totals

**Files**
- `LedgerReport.tsx` (columns used at lines 15, 56, 71, 79, 84), `MasteryBarsReport.tsx` (columns used at lines 22, 71, 77), `AcademicSummaryGradeSheet.tsx` (does **not** use `columns` today - needs an explicit layout decision for multiple assessments, not a mechanical swap).
  - Replace `columns.map(...)` headers/cells with `assessments.map(...)`.
  - Keep Total/Average, Grade, Remark, Position.
  - Overflow: existing horizontal scroll wrappers handle >4 columns; add condensed header text for narrow columns.
- **Crash guard:** templates must tolerate missing `assessments`/`assessmentTotals` (old sample data, cached props): fall back to `columns` when `assessments` is absent, and `s.assessmentTotals?.[id] ?? null`.
- `GradeReleasePreviewModal.tsx` / `TemplatePreviewRenderer.tsx` - previews pick up the new layout automatically via sample data (must be updated in Phase 1 or they crash).

### Phase 3 - Settings (single vs multiple)

**Files**
- `src/features/settings/components/AppearanceSettingsTab.tsx`
  - New block under the grade sheet template picker:
    - Toggle: **Single assessment** / **Multiple assessments**
    - When *Multiple*: checkbox list of assessments grouped by period (from the academic calendar, already available via `useSettingsQuery` → `calendar`), with selected count and a "clear" action.
  - Show stale saved ids that no longer exist in the calendar as removable "unavailable" chips.
- `src/features/settings/Page.tsx` - state load/save of `gradeSheetPeriodSettings` (JSON parse/stringify next to `gradeSheetTemplate`, lines ~220, 284, 661, 1037). Prune ids not in the calendar before saving.
- Identity service: schema migration, validation (`z.string().optional()` is not enough - parse the JSON and validate `{ mode: "SINGLE"|"MULTIPLE", assessmentIds: string[] }`, cap at 20 ids), `schoolService.updateSchool`.
- i18n: new keys under `settings.*` in `en.ts` (other locales fall back to English; `fallbackLng` is configured in `src/i18n/index.ts:77`).
- Permission: reuse the existing settings-edit permission; read-only display for non-editors.

### Phase 4 - QR backend

**Files**
- `services/academic/package.json` - add `qrcode` **and** `@types/qrcode` (the root devDependency does not cover the service build).
- `services/academic/src/services/gradesheetVerificationService.ts` (new)
  - `issueFor({schoolId, studentId, examId, assessmentIds, issuedBy})` → get-or-create by `(studentId, examId, assessmentIds)`; **never rotate an existing code** (§3.4). The snapshot is built from server-side grade data.
  - `verify(code)` → minimal public payload.
- `services/academic/src/controllers/gradesheetVerificationController.ts` (new)
- Routes:
  - `POST /api/exams/:examId/gradesheet/verification` (authenticated; `PDF_READ_ROLES`; parent-link and student-self checks identical to `generateGradeSheetPDF`)
  - `GET /api/public/gradesheets/verify/:code` (**public**, rate-limited with the existing `examRateLimit` Redis limiter - `services/academic/src/middleware/examRateLimit.ts` - or the in-memory pattern used by the receipt verify controller)
- `services/gateway/src/server.ts` - route `/api/public/gradesheets` → academic **before** the generic `/api/public` → identity rule (line 202).

### Phase 5 - QR in UI and PDFs

**Files**
- `src/services/gradesheetsApi.ts` (new) - issue + verify calls.
- `src/pages/School/GradeSheet.tsx` - after grades load, request the verification code once, build the QR data URL (`qrcode.toDataURL`), pass into the template.
- `src/features/gradesheets/types.ts` - `verification?: { code: string; url: string; qrDataUrl: string }`.
- Templates - render the QR in the footer/header next to signatures. **Readiness gate:** `toDataURL` is async - disable Print/Download until the QR image is resolved, otherwise `window.print()`/`html2canvas` can capture a blank QR.
- `services/academic/src/controllers/pdfController.ts` - server PDFs also issue a code and inline a QR (server-side `qrcode` data URL in the rendered HTML). Note: `getGradeSheetData()` currently selects only `subject/classroom/score/status` - it must be extended with `structureColumnId`, `examComponent` structure, and the school grade sheet settings to compute the same totals as the browser (see §8).

### Phase 6 - Public verification page

**Files**
- `src/pages/PublicGradeSheetVerifyPage.tsx` (new; mirrors `PublicReceiptVerifyPage`)
- `src/App.tsx` - `<Route path="/verify/gradesheet/:code" element={<PublicGradeSheetVerifyPage />} />` (public area, line ~291)
- States: loading, valid, revoked, not found; school logo/name, student name, assessment labels, issue date.

---

## 6. API summary

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/exams/:examId/gradesheet/verification` | Student (self) / Parent (linked) / Staff | Issue or fetch the verification code for one sheet |
| GET | `/api/public/gradesheets/verify/:code` | Public | Verification lookup for the QR page |
| PUT | school update (existing) | Admin | Persist `gradeSheetPeriodSettings` |

---

## 7. Testing plan

**Unit**
- Assessment-total assembly: single, multiple, no structure, multiple classrooms, unreleased excluded, missing subject names.
- Settings JSON parsing (invalid/legacy values → SINGLE).
- Verification code get-or-create idempotency + rotation on payload change.

**TypeScript / build**
- `tsc --noEmit` (frontend + academic service), `vite build`.

**Manual matrix**
| Role | Scenario | Expected |
|---|---|---|
| Student | View released exam sheet | One total column, QR present |
| Parent | Linked child, multiple mode | Columns for configured assessments only |
| Parent | Unlinked child | 403 (unchanged) |
| Admin | Bulk class PDF | Each PDF has its own QR |
| Public | Scan QR | Valid page with minimal info |
| Public | Revoked/unknown code | Clear invalid message |
| Admin | Toggle single ↔ multiple | Sheet and preview update |

---

## 8. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Two assemblies drift (frontend `assembleGradeSheet.ts` vs server `getGradeSheetData`) | The server version currently lacks `structureColumnId`/`examComponent`/gradebook config, so it cannot compute structure totals at all (verified in `pdfController.ts:214-224`). Extend it first, then share identical unit-test fixtures on both sides. Optional follow-up: extract a shared pure package. |
| Printed QR becomes invalid after a grade edit | Codes are append-only and stable per (student, exam, assessments); never rotate or revoke silently (§3.4). |
| Template crash on missing `assessments` | Optional fields with a `columns` fallback + updated sample data (§Phase 2). |
| Stale assessment ids in settings after a calendar change | Prune on save; render removable "unavailable" chips; assembly ignores unknown ids. |
| PII exposure on the public verify page | Show only name/school/assessment labels/date; no guardian, DOB, or marks. |
| QR points at an unreleased sheet | Do not reveal marks; verification only confirms issuance. |
| Exam without a calendar component | Fall back to exam id as the assessment key; label from exam title. |
| Too many columns | Cap at 6 selected assessments; condensed labels. |
| Old settings JSON | Parse defensively, default to `SINGLE`. |
| Server PDF and browser PDF differ | Both use the same template key and verification service; add a manual comparison step before release. |

---

## 9. Rollout order

1. Phase 1 + 2 (totals-only) - ship behind the default `SINGLE` mode.
2. Phase 3 (settings).
3. Phase 4 + 5 (QR backend, UI, PDFs).
4. Phase 6 (public page).
5. Deploy order: identity migration → academic migration → gateway → academic → frontend.

---

## 10. Files to touch (checklist)

**Frontend**
- `src/features/gradesheets/types.ts`
- `src/features/gradesheets/assembleGradeSheet.ts`
- `src/features/gradesheets/sampleData.ts`
- `src/features/gradesheets/components/{LedgerReport,MasteryBarsReport,AcademicSummaryGradeSheet,GradeSheetView}.tsx`
- `src/pages/School/GradeSheet.tsx`
- `src/pages/PublicGradeSheetVerifyPage.tsx` (new)
- `src/services/gradesheetsApi.ts` (new)
- `src/features/settings/Page.tsx`
- `src/features/settings/components/AppearanceSettingsTab.tsx`
- `src/store/authStore.ts`
- `src/App.tsx`
- `src/i18n/catalogs/en.ts`
- `tests/gradesheet-assessment-totals.test.ts` (new)

**Identity service**
- `prisma/schema.prisma`
- `src/validation/schemas.ts`
- `src/services/schoolService.ts`

**Academic service**
- `prisma/schema.prisma`
- `src/services/gradesheetVerificationService.ts` (new)
- `src/controllers/gradesheetVerificationController.ts` (new)
- `src/controllers/pdfController.ts`
- `src/routes/pdfRoutes.ts` (or a new `gradesheetVerificationRoutes.ts`)
- `src/lib/pdfService.ts` (QR injection)
- `package.json` (`qrcode`)

**Gateway**
- `services/gateway/src/server.ts`

---

## 11. Open questions (need product answers before Phase 3)

1. In **SINGLE** mode, should the sheet always show the exam being viewed, or a period chosen in settings?
2. In **MULTIPLE** mode, should the average column be shown, and should the current exam be auto-included even if not selected?
3. Should subject totals be visible on the public verification page, or only authenticity?
4. Who may edit the setting: all school admins, or principal/VPI too?
5. Should the same assessment-totals layout apply to **report cards** (`reportCardTemplate`) as well, or grade sheets only?
6. Maximum number of assessment columns to allow (proposed: 6).

---

## 12. Revision 2 - post-review findings

Every item below was verified against the code and is already folded into the sections above.

| # | Finding | Where verified | Severity | Resolution |
|---|---|---|---|---|
| 1 | Legacy grade entries have `structureColumnId = null` and a **percent** score; `computeAssessmentTotal` expects raw points divided by `maxScore`, so a naive merge would double-normalize and clamp to 100. | `examService.upsertGradeEntry` (structureColumnId may be null), `getAssessmentGrades:1484-1501` maps legacy to the exam column | **High** | Explicit legacy rule in §3.2 |
| 2 | The Grade Sheet page filters grades to the route `examId` before rendering - multiple-assessment mode would never see the other assessments, and an exam with no grades blocks the page. | `src/pages/School/GradeSheet.tsx:77-83,149` | **High** | New Phase 1b |
| 3 | Rotating the verification code when the payload changes silently invalidates every previously printed sheet. | Design flaw in this plan | **High** | Codes are append-only and stable (§3.4) |
| 4 | Templates would crash on sample data / missing `assessments`; `MasteryBarsReport` uses `columns` in two more places than the plan listed; `AcademicSummaryGradeSheet` uses none. | `MasteryBarsReport.tsx:71,77`, `LedgerReport.tsx:15,56,71,79,84` | Medium | Phase 2 crash guard + per-template notes |
| 5 | Server-side gradesheet PDF cannot compute structure totals today - it selects only `subject/classroom/score/status`. | `pdfController.ts:214-224` | Medium | Phase 5 note + risk row |
| 6 | `qrcode` types are missing in the academic service build. | `services/academic/package.json` has no `qrcode`; root has `@types/qrcode` only | Medium | Phase 4 |
| 7 | The public verify route must be registered before the generic `/api/public` → identity rule. | `services/gateway/src/server.ts:189-212` | Medium | Phase 4 |
| 8 | "Rate-limited" needs a concrete mechanism. | `examRateLimit.ts` (Redis) and receipt in-memory limiter exist | Low | Phase 4 |
| 9 | Settings JSON must be validated structurally, not just as a string; stale ids must be pruned. | `identity/validation/schemas.ts:237` pattern | Medium | Phase 3 |
| 10 | QR generation is async - print/PDF capture could race a blank QR. | `qrcode.toDataURL` | Low | Phase 5 readiness gate |

**Verified as sound in the original plan:** released-grades gating (`getStudentGrades` only returns `ACCEPTED` or released-exam entries), parent-link checks on the grades endpoint, grade sheet templates are not shared with report cards, `fallbackLng` makes English-only i18n keys safe, and the settings calendar data is already loaded in `useSettingsQuery`.
