# Grades Import — Implementation Plan

> **Status:** Implemented — lint and unit tests passing; live HTTP role test skipped without gateway  
> **Scope:** Class → subject → term → assessment grade import for onboarding schools with existing grades  
> **Primary user story:** Staff selects a class card → chooses a subject → downloads a Grades import template pre-filled with that class's students and the school's configured Gradebook Structure → fills scores offline → uploads the completed template for that class/subject  
> **Owning service:** `academic` (owns `GradeEntry`) · **SPA:** `src/features/grade-import/`  
> **Related:** `docs/TEACHER_GRADEBOOK_PLAN.md`, `docs/gradebook-architecture.md`, `docs/GRADE_REVIEW_PLAN.md`, `docs/grade-level-vs-class-group.md`, `FRONTEND_GUIDELINES.md`

---

## 0. Product intent & the onboarding case

A newly onboarded school already has grades in legacy registers/spreadsheets. Re-keying them one cell at a time in the Gradebook is impractical. This feature lets staff bring those grades in **in bulk, for one class and one subject at a time**, using a spreadsheet they already know how to edit, while preserving the platform's grading rules.

The template must **follow configuration, not hardcode columns**: a subject may have Homework, Quizzes, Assignments, Behavior, Notebook, Midterm Grade, Final Exam, or any other column the school defined in **Gradebook Structure** (Settings → Academic Calendar / Gradebook config), including per-assessment custom overrides. Letters/remarks come from the school's **Grade Legend** and are derived — they are not imported as data.

| Rule | Behavior |
| :--- | :--- |
| Entry point | Staff opens a class card (or the class's **MARKS** tab) and chooses **Import grades** |
| Scope | **Class → Subject → Year → Term → Assessment(s)**. A class group exposes its subject rooms; a subject room infers its single subject |
| Template | Generated for the selected class + subject; every student on that grading roster is already present as rows |
| Columns | Derived from the **resolved Gradebook Structure** for each selected assessment — active columns only, in configured order, with configured codes, labels, weights and max scores |
| What is imported | Atomic points scores for those structure columns — the same cells the Gradebook edits |
| Status on import | Always `DRAFT`. Never auto-submit; normal Grade Review still applies |
| Legend | Letters/GPA/remarks are computed from the school's Grade Legend after import; the template documents the bands and can show a preview letter that is ignored on upload |
| Existing grades | Re-upload is idempotent: same student + subject + class + assessment + column updates the same `GradeEntry` |
| Safety | Server re-validates roster, subject, assessment, column, score range, locks, deadlines and edit grants. Template IDs are not trusted |

### Format decision (recommended)

Use a **long-format** `Grades` sheet: one row per **student × assessment × structure column**, with identity/codes pre-filled and only the `Score` column meant to be filled.

Core columns: `Student ID`, `Student Name`, `Student Number`, `Subject ID`, `Subject`, `Grading Class ID`, `Assessment ID`, `Assessment`, `Column ID`, `Column Code`, `Column`, `Max Score`, `Score`, `Incomplete`, `Note`.

Derived, **ignored on upload** columns: `Letter (CLASS legend)`, `Weight %`, `Legend category`.

Rationale: it maps 1:1 to `GradeEntry`'s unique key, supports multiple assessments and arbitrarily named/custom columns in one upload, needs no hidden mapping sheet, and survives column reordering because every row carries its own IDs. A wide "one column per assessment" layout can be added later (§10, Open question 1).

---

## 1. How Gradebook Structure and Grade Legend work today

| Concept | Current implementation | Implication for import |
| :--- | :--- | :--- |
| School structure template | `School.gradebookConfig` JSON array of categories (`shortCode`/`code`, `label`/`name`, `weightPct`, `componentType`, `maxScore`, `isActive`, `id`) — `src/lib/gradebookConfig.ts:4-69`; defaults at `:28-36` | Template columns come from this list, filtered to `isActive !== false`; never hardcode HW/QZ/CW/EXAM |
| Per-assessment override | `ExamComponent.gradebookStructure` + `gradebookStructureCustom` — `services/academic/prisma/schema.prisma:61-86` | If custom = true, that assessment's columns win; include `structureSource` in the descriptor so the UI can explain why columns differ |
| Resolver | `resolveEffectiveAssessmentStructure()` — `services/academic/src/lib/assessmentStructure.ts:231-280`; used by `getAssessmentGrades()` at `services/academic/src/services/examService.ts:1305-1310` | Import **must call the same resolver** so the sheet matches what the teacher sees |
| Column identity | `ensureUniqueStructureColumnIds()` at `assessmentStructure.ts:219-229`; `id` falls back to short code then `col-N` | `Column ID` in the sheet is the stabilized ID; validate against resolver output, not raw JSON |
| Max score | `defaultMaxScoreForColumn()` at `assessmentStructure.ts:141-152` (FIN/MID 25, EXAM 50, default 10); points are normalized to % by `scoreToPercent()` at `:154-160` | Validate `0 ≤ Score ≤ effective maxScore`; store points, not percentages |
| Weighting | `computeAssessmentTotal()` at `assessmentStructure.ts:162-180` uses only active columns with `weightPct > 0` | Inactive columns are excluded from the template; zero-weight columns may still be imported but do not affect totals |
| Legend categories | `legendCategoryForColumn()` at `assessmentStructure.ts:134-139`: QUIZ→`QUIZ`, assignment/homework/HW→`ASSIGNMENT`, everything else (including Behavior, Notebook, Midterm)→`CLASS` | Include category in the sheet so staff understand which legend band produces the letter |
| Grade Legend | `GradeLegend` (`category` default `CLASS`) + `GradeScale` bands — `services/academic/prisma/schema.prisma:599-622`; lookup helpers `pickLegendScales()` / `letterFromScore()` in `src/lib/gradeLegend.ts:26-57` | Letters are derived from the chosen category band; the template documents bands but does not write letters |
| Subject source | `Classroom.subjectId` and `parentClassroomId` — class groups have subject child rooms (`services/classroom/src/services/classroomService.ts:920-949`); Gradebook reads `room.subjectId` at `src/features/gradebook/Page.tsx:371-384` | One class card can mean many subjects; the modal must pick the **grading classroom** (usually the child subject room) |
| Assessments | `ExamComponent` has **no** `subjectId` (`schema.prisma:61-86`); assessments are school/period-wide | Subject scope comes from `GradeEntry.subjectId` + `classId`, not from the assessment. Filter assessments by school/year/period, not by subject |

---

## 2. Existing code this builds on

| Concern | Current implementation |
| :--- | :--- |
| Grade storage | `GradeEntry` in `services/academic/prisma/schema.prisma:450-500`; unique key `[examId, studentId, subjectId, classId, examComponentId, structureColumnId]`; already has `source`, `sourceRef`, `status`, `isLocked`, `isIncomplete`, `notes` |
| Grade history | `GradeHistory` in `services/academic/prisma/schema.prisma:552-562`; written with manual upserts in `services/academic/src/services/examService.ts:1565-1594` |
| Grade reads/writes | `bulkUpsertComponentGrades()` / `upsertComponentGradeEntry()` in `services/academic/src/services/examService.ts:1483-1704`; read helpers `getAssessmentGrades()` at `:1290` and `getComponentGrades()` at `:1410` |
| Access checks | `assertTeacherClassAccess()`, `assertStudentInClass()`, deadline checks in `services/academic/src/lib/gradeAccess.ts:15-70`; grants in `services/academic/src/domain/gradeEditGrant.ts` and `gradeEditGrantService.ts` |
| Validation schemas | `gradeEntryBulkSchema` / `componentGradeBulkSchema` in `services/academic/src/validation/schemas.ts:14-47` (row caps 500 / 2000) |
| Routes | `services/academic/src/routes/examRoutes.ts:163-194` (`component-grades`, `assessment-grades`, `component-grades/bulk`); mounted in `services/academic/src/app.ts:37-45` |
| Gateway | `services/gateway/src/server.ts:59-103` already sends `/api/schools/:schoolId/gradebook/*` and `grades*` to `academic` — **no gateway change needed** |
| Roster from Classroom | `services/academic/src/lib/classroomClient.ts:29-55` (`getClassroomById`, `getClassroomMembers`); internal endpoints in `services/classroom/src/routes/classroomRoutes.ts:321-338`. Extend `ClassroomRef` with `parentClassroomId` for subject discovery |
| Spreadsheet parsing | `src/features/bulk-import/parseSpreadsheet.ts:1-132` (`parseRosterFile`, `__sourceRow`) |
| XLSX template precedent | `src/features/online-exam/parseQuestionSheet.ts:62-89` (dynamic `xlsx` import, data + `Instructions` sheets, `XLSX.writeFile`) |
| Import modal precedent | `src/features/bulk-import/ImportRosterModal.tsx` (steps `upload → preview → done`, `confirmAction`, `FeatureModalShell`, error translation) |
| Class card | `src/features/classroom-workspace/ClassRoomCard.tsx:21-35,159-167` (props + single "Open class" link) |
| Class list | `src/features/classroom-workspace/Page.tsx:124-127,190-197` (card rendering) |
| Class MARKS tab | `src/features/classroom-workspace/RoomPage.tsx:1261-1278` (section header with one action slot) |
| Gradebook deep links | `src/features/gradebook/Page.tsx:99-104,371-397,655-674` (subject + class + period + assessment URL params) |
| UI tokens | `src/components/ui/tokens.ts:35-74` (`buttonClass`, `typeClass`); `FRONTEND_GUIDELINES.md:107-177` |
| i18n | `src/i18n/index.ts:16`, English strings in `src/i18n/catalogs/en.ts`, complete locales in `src/i18n/locales.ts:3-35`; check with `npm run i18n:check` |

**Deliberate non-goals for MVP:** no multer/multipart pipeline (none exists today), no server-side XLSX generation (`xlsx` is a root dependency only, not declared in `services/academic/package.json:16-32`), no new Prisma model, no auto-submit, no wide-format template, no letter→score conversion, no per-subject structure overrides (the platform resolves structure per assessment).

---

## 3. Architecture & data flow

```text
Class card / MARKS tab
  → ImportGradesModal
      1. pick Subject (subject room inferred, or child subject room of the class group)
      2. pick Year → Term → Assessment(s)
      3. server resolves structure per assessment + school Grade Legend bands
  → GET .../gradebook/import/template  [JSON descriptor: roster + subjects + columns + cells + legend]
  → build Grades.xlsx in browser (xlsx, dynamic import)
       Grades sheet         → one row per student × assessment × active structure column
       Structure sheet      → column code/label/weight/max/legend category/source
       Grade Legend sheet   → bands per category (CLASS / ASSIGNMENT / QUIZ)
       Instructions sheet   → how to fill, ID columns locked, scores are points
  → user fills Score offline
  → upload → client parseRosterFile() → POST .../import/preview (no writes)
  → confirm → POST .../gradebook/import
  → gradesImportService → existing upsertComponentGradeEntry() per row
  → GradeEntry (source = "IMPORT", sourceRef = file#row) + GradeHistory
  → letters/letters-in-gradebook derived from Grade Legend; toast + Gradebook deep link
```

**Trust boundary:** the workbook is a convenience only. The server re-builds roster, subject scope, assessment list, structure columns and legend bands for preview and commit; uploaded display names, max scores, weights, preview letters and legend text are ignored.

---

## 4. API contracts (all in `services/academic/src/routes/examRoutes.ts`)

All three routes use `authenticate`, `requireTenant`, `requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"])`, plus `assertTeacherClassAccess(userId, gradingClassroomId, role)` inside the service.

### 4.1 `GET /api/schools/:schoolId/gradebook/import/template`

Query: `classId` (required class card id), `subjectId` (required for class groups; optional/inferred for subject rooms), `academicYearId` (optional, defaults to active year), `periodId` (optional; `all` allowed), `assessmentIds` (optional comma-separated; defaults to all in scope).

```ts
type GradeImportTemplatePayload = {
  class: { id: string; name: string; schoolYearId: string | null };
  subject: { id: string; name: string; code?: string | null };
  gradingClassroom: { id: string; name: string; subjectId: string | null; parentClassroomId: string | null };
  availableSubjects: Array<{ id: string; name: string; gradingClassroomId: string }>;
  scope: {
    academicYearId: string;
    periodId: string | null;
    assessments: Array<{
      id: string; label: string; shortCode: string;
      periodId: string; periodLabel: string;
      structureSource: "school" | "assessment" | "default";
      gradeSubmissionDeadline: string | null;
    }>;
  };
  columns: Array<{
    key: string;                       // `${assessmentId}::${structureColumnId}`
    assessmentId: string;
    assessmentLabel: string;
    structureColumnId: string;
    code: string;                      // shortCode || code
    label: string;
    componentType: string | null;
    legendCategory: "CLASS" | "ASSIGNMENT" | "QUIZ";
    weightPct: number;
    maxScore: number;
    isActive: true;                    // inactive columns are never emitted
  }>;
  students: Array<{ studentId: string; name: string; studentNumber: string | null; email?: string }>;
  cells: Record<string, {
    grade: number | null;
    status: string;
    isLocked: boolean;
    isIncomplete: boolean;
    incompleteNote: string | null;
  }>;
  legend: Array<{ category: string; minScore: number; maxScore: number; gradeLetter: string; gpaPoints?: number | null; remark?: string | null }>;
  limits: { maxRows: number; maxFileBytes: number; estimatedRows: number };
};
```

Implementation notes:
- Verify `getClassroomById(classId)?.schoolId === schoolId`; reject with `404` otherwise.
- **Subject/grading classroom resolution:**
  - If the selected room has `subjectId`, use it as `gradingClassroom` and infer `subjectId`.
  - If it is a class group, list child subject rooms (`parentClassroomId === classId`, `subjectId != null`) via the classroom internal API; require the caller to pick one (`subjectId` query param). Do **not** blindly use the class group id as `GradeEntry.classId` — Gradebook scores are stored against the grading room.
  - Check access on the **grading classroom**, not only the class card.
  - Only include subjects the caller is assigned to (teachers) or all child rooms (admins).
- Roster via `getClassroomMembers(gradingClassroomId, "STUDENT")` + `getIdentityUsersByIds()`; sort by name then student number. If child room rosters are out of sync with the class group, show a warning in setup ("N students on class group vs M on subject room") and use the grading room roster (the authoritative source for scores).
- Assessments via `prisma.examComponent.findMany({ where: { schoolId, periodId?, isGraded: true } })`. `ExamComponent` has no subject field, so filtering is by school/year/period only; subject is carried by rows.
- For each assessment call `resolveEffectiveAssessmentStructure({ componentStructureRaw, schoolGradebookConfigRaw, structureCustom })`, keep only `isActive !== false`, and apply `ensureUniqueStructureColumnIds()`/`legendCategoryForColumn()`. Never reuse column IDs across assessments without the `${assessmentId}::` prefix because custom overrides can collide.
- Existing cells keyed by `${studentId}:${subjectId}:${column.key}`; pre-fill current points so re-download acts as an export/refresh.
- Legend bands from `prisma.gradeLegend.findMany({ where: { schoolId }, include: { scales: true } })`, flattened with category (fall back to `src/lib/gradeLegend.ts` defaults only when empty).
- Reject a scope whose `estimatedRows` exceeds 2000 with `413` (`TOO_MANY_IMPORT_ROWS`) and suggest narrowing the term or picking one assessment.

### 4.2 `POST /api/schools/:schoolId/gradebook/import/preview`

Body: `{ classId, gradingClassroomId, subjectId, sourceFileName, rows }`.

```ts
type GradeImportRow = {
  studentId: string;
  studentName?: string;
  studentNumber?: string;
  subjectId: string;
  subjectName?: string;
  gradingClassroomId: string;
  assessmentId: string;
  assessmentLabel?: string;
  structureColumnId: string;
  columnCode?: string;
  columnLabel?: string;
  grade: number | null;         // may arrive as string from spreadsheet
  isIncomplete?: boolean;
  incompleteNote?: string | null;
  __sourceRow?: number;
};

type GradeImportPreview = {
  ok: boolean;
  canImport: boolean;
  rowCount: number;
  validCount: number;
  errorCount: number;
  skippedBlankCount: number;
  warnings: string[];            // e.g. roster mismatch, inactive column ignored
  rows: Array<{ index: number; rowNumber?: number; ok: boolean; errors: string[]; normalized?: GradeImportRow }>;
};
```

### 4.3 `POST /api/schools/:schoolId/gradebook/import`

Same body; returns:

```ts
type GradeImportResult = {
  ok: boolean;
  rowCount: number;
  savedCount: number;
  failedCount: number;
  saved: Array<{ rowNumber?: number; studentId: string; subjectId: string; gradingClassroomId: string; assessmentId: string; structureColumnId: string }>;
  failed: Array<{ rowNumber?: number; studentId?: string; errors: string[] }>;
  warnings: string[];
};
```

Validation errors are returned **per row** (HTTP 200 with `failed[]`) so one bad student does not block the rest; fatal errors (wrong school/class/subject, unauthorized, too many rows, malformed body) use normal non-2xx envelopes.

---

## 5. Backend changes

| File | Change |
| :--- | :--- |
| `services/academic/src/validation/schemas.ts` | Add `gradeImportRowsSchema`: `classId`, `gradingClassroomId`, `subjectId`, `sourceFileName` (max 200 chars), `rows` array max 2000 with coerced `grade`, optional booleans/notes, `__sourceRow` |
| `services/academic/src/domain/gradeImport.ts` **(new)** | Pure normalizer/validator: header→field mapping, `resolveSheetColumns()`, `normalizeGradeImportRows()`, `validateImportRow()`; no DB access so it is unit-testable |
| `services/academic/src/services/gradesImportService.ts` **(new)** | `resolveSubjectScope()`, `buildTemplate()`, `previewImport()`, `commitImport()`. Loads class/roster/structure/legend, checks scope, delegates writes to the existing grade service, returns counts/failures |
| `services/academic/src/lib/classroomClient.ts` | Add `parentClassroomId` to `ClassroomRef` and a `listSubjectRooms(classGroupId)` helper (backed by classroom internal routes) |
| `services/academic/src/services/examService.ts` | Small extension to expose an import-aware upsert wrapper that passes `source: "IMPORT"`, `sourceRef: \`${sourceFileName}#${rowNumber}\`` and preserves `GradeHistory`. Do not duplicate lock/grant logic |
| `services/academic/src/controllers/examController.ts` | Thin handlers for the three routes; translate service errors via existing controller conventions |
| `services/academic/src/routes/examRoutes.ts` | Register the three routes next to existing gradebook routes (`examRoutes.ts:163-194`) |
| `services/academic/src/app.ts` | Only if the 2000-row JSON body exceeds the current `2mb` limit (`app.ts:19-20`): raise to `5mb`. Gateway/nginx already allow `20m` |
| `prisma/**` | **No schema change** — reuse `GradeEntry.source/sourceRef/notes` and `GradeHistory` |

### 5.1 Validation rules (server-authoritative)

1. Class and grading classroom exist and belong to `schoolId` (`getClassroomById`).
2. Caller is admin/principal/VPI **or** a teacher/co-teacher of the **grading classroom** (`assertTeacherClassAccess`). Admins may import for any child subject room.
3. `subjectId` matches the grading classroom's `subjectId` (or a valid subject child room of the selected class group). Rows with a mismatched subject are rejected.
4. `studentId` is on the active `STUDENT` roster of the **grading classroom** (`assertStudentInClass`); unknown/duplicate students are row errors.
5. `assessmentId` is a graded `ExamComponent` in the same school and within the selected year/term scope.
6. `structureColumnId` exists in that assessment's **effective** structure from `resolveEffectiveAssessmentStructure()`, is active, and its code/id matches the resolved column (custom Behavior/Notebook/etc. columns are valid; hardcoded codes are not).
7. `grade` blank/`""`/`null` → `null` (clear); numeric must be finite and `0 ≤ grade ≤ maxScore` from the **server-resolved column** (`maxScore` or `defaultMaxScoreForColumn`). Non-numeric → row error. Never trust the sheet's `Max Score`, `Weight %` or `Letter`.
8. Duplicate `(studentId, subjectId, gradingClassroomId, assessmentId, structureColumnId)` within one upload → row error on the duplicate (prevents ambiguous last-write-wins).
9. Locked / `SUBMITTED` / `ACCEPTED` cells are rejected unless an active matching `GradeEditGrant` exists (`resolveMatchingGrant`).
10. Submission deadlines apply for `SUBMITTED`; imports themselves write `DRAFT`, so they do not bypass deadlines.
11. Row cap 2000; file name and note length caps; cap total JSON bytes.
12. Re-import updates the same unique `GradeEntry` row (idempotent retry). Every successful change writes `GradeHistory` with `changedBy` = importer.

### 5.2 Provenance and audit

- `source = "IMPORT"`, `sourceRef = "<fileName>#<rowNumber>"`, `notes` keep any uploaded note (prefix nothing).
- `GradeHistory` records old/new score and status, consistent with manual gradebook writes.
- No separate system-event table needed; filterable `source` makes imported grades auditable in reporting later.

---

## 6. Grade Legend handling

The school's Grade Legend is **not an import target**. Imported values are points; letters, GPA and remarks are computed downstream (`letterFromScore`/`scaleFromScore`, report cards, grade sheets).

- The template's `Grade Legend` sheet mirrors the descriptor's `legend` bands, grouped by category, so staff filling from a legacy letter-based register can see which numeric band maps to each letter.
- The optional `Letter (CLASS legend)` column is computed from `Score` with `letterFromScore(score, legend, "CLASS")` and is explicitly ignored by preview/commit. It gives immediate visual verification.
- Columns map to legend categories via `legendCategoryForColumn()` — QUIZ → `QUIZ`, homework/assignment → `ASSIGNMENT`, Behavior/Notebook/Midterm/Final/unknown → `CLASS`. Show this in the `Structure` sheet.
- **Do not silently convert legacy letters to numbers** (a "B" could mean 80–89 or a band midpoint). If onboarding needs letter input, add a phase-5 explicit mapping UI with a school-approved `letter → numeric score` table and `sourceRef` marking those rows as letter-mapped. MVP accepts numeric points only.

---

## 7. Frontend changes

### 7.1 New feature folder `src/features/grade-import/`

| File | Responsibility |
| :--- | :--- |
| `types.ts` | Share `GradeImportRow`, `GradeImportPreview`, `GradeImportResult`, `GradeImportTemplatePayload` types with the SPA (mirrors §4) |
| `api.ts` | `gradeImportApi.fetchTemplate()`, `preview()`, `import()` — use `api` from `src/services/api.ts`; download helper mirrors `src/features/bulk-import/api.ts:35-58` only if server-rendered CSV is added later |
| `gradeImportTemplate.ts` | Pure `buildGradeImportRows(payload)` + `buildGradeImportWorkbook(rows, payload)`; dynamic `import("xlsx")`; emits `Grades`, `Structure`, `Grade Legend`, `Instructions` sheets; DOM wrapper calls `XLSX.writeFile(wb, \`grades-import-${className}-${subjectName}-${date}.xlsx\`)` |
| `parseGradeTemplate.ts` | Thin wrapper over `parseRosterFile()` that maps display headers to canonical `GradeImportRow` fields and rejects missing key columns; keep pure functions separate from `File` I/O for Node tests |
| `ImportGradesModal.tsx` | Step machine `setup → upload → preview → done`, modeled on `ImportRosterModal.tsx` |
| `index.ts` | Public exports |

`buildGradeImportRows()` must iterate `students × assessments × columns` using the descriptor, so any configured column (Behavior, Notebook, Midterm Grade, custom codes) appears automatically. Reordering/re-labelling the school structure changes the template on the next download without code changes.

### 7.2 Modal behavior

| Step | UI |
| :--- | :--- |
| **Setup** | Class name summary; **subject selector** (skipped for subject rooms; lists child subject rooms for class groups); academic year + term selector (`academicCalendarApi.fetchCalendar`, already used in Gradebook); multi-select assessments (default all in term); live list of resolved structure columns grouped by legend category with weights/max scores; estimated row count and "split by term" hint when over the cap; warning if class-group and subject-room roster counts differ. Button **Download template** |
| **Upload** | Note: "Upload the file you downloaded; do not change ID columns"; dashed drop zone accepting `.xlsx`/`.xls`/`.csv`; hidden `<input ref>` like `ImportRosterModal.tsx:320-344`; calls `preview()` immediately after parse; ignores derived letter/weight columns |
| **Preview** | Table of row number, student, subject, assessment/column, parsed score, derived letter, status; valid/error badges; commit disabled when `errorCount > 0`; `confirmAction()` before write with "Import N grades?" |
| **Done** | Saved/failed counts, expandable failure list, **Open in Gradebook** link (`/${slug}/gradebook?classId=<gradingClassroomId>&periodId=...&assessmentId=...`), **Download again**, **Close** |

Use `FeatureModalShell`, `buttonClass` tokens, `PageToast` or the page toast already on the class page, `translateApiError()`, and never `window.alert`/`confirm` (`FRONTEND_GUIDELINES.md:154-159`).

### 7.3 Entry points and wiring

- `src/features/classroom-workspace/ClassRoomCard.tsx:21-35,159-167`: add optional `onImportGrades?: (room: ClassroomSummary) => void` and `canImportGrades?: boolean`. Render a compact secondary **Import grades** button above/next to "Open class" only when allowed; keep the existing primary link intact. Prefer `buttonClass` tokens where practical; if migrating the legacy card shell at `:73`, keep it a separate cleanup commit to avoid visual drift.
- `src/features/classroom-workspace/Page.tsx:124-127,190-197`: compute `canImportGrades` from role/capability (hide for `isStudent`/`isParent`), hold `importRoom` state, pass handler to cards, render `<ImportGradesModal open={Boolean(importRoom)} ... />` with `onImported` closing the modal and showing a toast.
- `src/features/classroom-workspace/RoomPage.tsx:1261-1278`: add a second action button in the MARKS section header (`buttonClass.secondary`) that opens the same modal with the current classroom (which may already be a subject room); on success refresh marks via the existing `workspaceApi.fetchMarks()` path.
- `src/features/gradebook/Page.tsx:371-397,655-674`: no structural change — existing URL deep-link params accept the grading classroom + period + assessment.

### 7.4 Permissions & capabilities

- MVP gate: roles `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`, `TEACHER` on both server (`EXAM_WRITE_ROLES`) and client (`hasCapabilityOrRole(..., ["SCHOOL_ADMIN","PRINCIPAL","VPI","TEACHER"], role)` from `src/lib/capabilities.ts:837-846`).
- Teachers only see subjects/subject rooms they are assigned to; admins see all child subject rooms of the class group.
- If registrars must onboard grades, add capability `action.bulk_import.grades` in **both** catalogs (`src/lib/capabilities.ts` and `services/identity/src/lib/capabilities.ts`, plus role defaults near lines 441/513/574/624) and use `requireCapability(...)` on routes. This is optional phase 5 work; do not half-wire it.

### 7.5 i18n

Add a `pages.gradesImport.*` block to `src/i18n/catalogs/en.ts` (near `pages.gradebook`, line ~4068) and to every complete locale (`fr`, `ar`, `es`, `de`, `zh-Hans`, `hi` in `src/i18n/locales.ts:3-35`). Keys: `title`, `setupHint`, `subject`, `gradingClass`, `downloadTemplate`, `chooseFile`, `preview`, `confirmTitle`, `confirmText`, `import`, `saved`, `failed`, `openGradebook`, `structure.*`, `legend.*`, `errors.*`, `instructions.*`. Verify with `npm run i18n:check`.

---

## 8. Phases & deliverables

| Phase | Deliverable | Exit criteria |
| :--- | :--- | :--- |
| **1** | Domain types + schemas + subject/grading-room resolution + template descriptor endpoint | Descriptor returns the correct roster, subjects, resolved columns and legend bands for a class group and a subject room; scoping tests pass |
| **2** | Preview + commit endpoints with provenance, history, lock/grant checks | Per-row validation, idempotent re-import, no writes on preview, custom columns accepted |
| **3** | Client template generator (4 sheets), parser wrapper and modal | Download → fill → upload round-trip works with `.xlsx` and `.csv`; structure/legend sheets reflect school config |
| **4** | Class card + MARKS tab wiring, i18n, toasts, deep link | Staff can complete the full story for a multi-subject class; students/parents never see it |
| **5 (optional)** | Registrar capability, wide-format template, letter→score mapping table, async batch job for very large schools | Only after MVP acceptance |
| **6** | Tests, docs, rollout | All commands in §9 pass; docs linked from `docs/README.md` and `docs/features-guide.md` |

---

## 9. Tests & verification

| Test file | Coverage |
| :--- | :--- |
| `tests/grades-import-template.test.ts` **(new)** | Pure row generation `students × assessments × columns`; dynamic columns (Behavior, Notebook, Midterm) appear when configured; inactive columns excluded; per-assessment custom override changes columns; legend bands and categories emitted; stable header set; parse→normalize round-trip; malformed/missing key columns. Keep workbook building free of `document`/`File` so it runs under `tsx` |
| `tests/grades-import.test.ts` **(new)** | API via `tests/helpers/http.ts:11-56` + `loginAs()` from `tests/helpers/auth.ts:13-40`: authz and wrong-school class → 404; class group requires subject/grading classroom; preview no writes; valid commit creates `GradeEntry` with `source=IMPORT`/`sourceRef` + `GradeHistory`; wrong subject; out-of-range score; student not on roster; unknown/custom-invalid column; locked/submitted cell; duplicate rows; blank score clears; re-import idempotent; 2000-row cap |
| `tests/gradebook-local.test.ts` | Add cases confirming imported cells for two subjects and a custom column render in the existing assessment-grade read path |
| `tests/i18n-resolve.test.ts` / `npm run i18n:check` | New keys resolve in all complete locales |
| `e2e/personas/smoke.spec.ts` (tier 2, optional) | Teacher: multi-subject class card → pick subject → download → upload fixture → gradebook shows imported score for both a standard and a custom column |

Add `test:grades-import` to `package.json:49` area and include it in the `test:unit` chain at `package.json:120`.

```bash
npm run test:grades-import
npm run test:gradebook
npm run test:classroom
npm run test:bulk-import
npm run i18n:check
npm run lint          # tsc --noEmit
npm run build
npm run inventory:check
```

Manual smoke:
1. Sign in as `SCHOOL_ADMIN` and as a `TEACHER` assigned to one subject room.
2. Open a **class group** card → **Import grades** → pick Mathematics → Term 1 → download. Confirm only Math students appear and columns match the school structure.
3. In Settings, add a custom column (e.g. `Behavior`, max 10) and/or customize one assessment → re-download → confirm the new column appears with the right max and legend category.
4. Repeat for English; confirm importing Math does not touch English `GradeEntry` rows.
5. Fill scores (including one blank, one out-of-range, one letter in `Score`) → upload → preview flags the bad rows.
6. Fix, re-upload, confirm → open Gradebook for each subject → scores visible as `DRAFT` with source `IMPORT`; letters match the Grade Legend band for the column category.
7. Re-download template → current scores are pre-filled; re-upload unchanged file → no duplicate `GradeEntry` rows.

---

## 10. Risks, mitigations & open questions

| Risk / question | Recommendation |
| :--- | :--- |
| 1. Long vs wide template | Ship long format for MVP; add wide format as an alternate download in phase 5 if onboarding teams prefer one row per student |
| 2. Class groups with several subjects | Require a subject choice; use the child subject room as `GradeEntry.classId`. Never write grades against the parent class group |
| 3. Subject-room roster drift | Show a setup warning; use the grading room roster as authoritative and offer the existing roster propagation/refresh path in Classroom settings |
| 4. Structure is per assessment, not per subject | Be explicit in UI copy: columns come from the school template unless that assessment has a custom override. Do not fake per-subject structures in MVP |
| 5. Arbitrary custom columns (Behavior, Notebook, …) | Drive everything from resolver output + column IDs; no hardcoded code list. Unknown `componentType` maps to `CLASS` legend category |
| 6. Legacy letter-based grades | MVP requires numeric points and shows legend bands. Add an explicit, school-approved letter→score mapping later; never silently guess a midpoint |
| 7. Row explosion (`students × subjects × assessments × columns`) | Default to one subject at a time; estimate rows before download; require term narrowing above 2000 rows; raise body limit only if measured |
| 8. Users editing ID columns | Server ignores display columns and validates IDs against live roster/scope/structure; preview gives exact row errors |
| 9. Locked/submitted grades | Reuse existing grant logic; never write `SUBMITTED` from import |
| 10. Totals/letters imported from legacy systems | Do not import computed totals; they are derived from school `gradebookConfig`, structure weights and grade legends |
| 11. Partial failure semantics | Per-row failures with successful rows committed, matching `bulkUpsertComponentGrades()` behavior |
| 12. Accidental re-import overwriting newer manual edits | Template pre-fills current scores; Done screen shows overwritten count; consider `Overwrite existing scores?` checkbox in setup |

---

## 11. Acceptance criteria

- [ ] Staff can reach **Import grades** from a class card and from the class MARKS tab.
- [ ] Students, parents and unassigned teachers cannot see or call the feature; teachers only see subjects they teach.
- [ ] For a class group, the user picks a subject and the import writes `GradeEntry.classId` = that subject room's id.
- [ ] Downloaded template contains every student on the grading roster and **exactly the active structure columns resolved for the selected assessments** — including school-configured and custom columns such as Behavior, Notebook and Midterm Grade.
- [ ] Template includes `Structure` and `Grade Legend` sheets reflecting current school configuration; derived letters are ignored on upload.
- [ ] Importing one subject does not touch grades of another subject in the same class.
- [ ] Uploading an untouched template is a no-op; filling scores creates/updates `GradeEntry` rows with `source = "IMPORT"` and `GradeHistory`.
- [ ] Preview blocks commit when any row has errors and never writes data.
- [ ] Locked/submitted grades, non-roster students, wrong subjects, unknown columns and out-of-range scores are rejected with row-level messages.
- [ ] Imported grades appear in the existing Gradebook view as `DRAFT`, with letters derived from the school's Grade Legend, and flow through Grade Review unchanged.
- [ ] All §9 commands pass; docs are linked from `docs/README.md`.
