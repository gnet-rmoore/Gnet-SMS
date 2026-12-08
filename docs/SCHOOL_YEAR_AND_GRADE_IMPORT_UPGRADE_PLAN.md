# School Year Settings + School-Wide Grade Import Upgrade

> **Status:** Proposed (plan only) · **Date:** 2026-12-08 · **Owner:** Academic service + SPA
> **Scope:** School Year settings, year-aware School-Wide Grade Import, bulk template ZIP download,
> multi-file/folder upload, upload validation hardening, and an **editable Review stage**.
>
> **Revision 3:** Deep-check pass. Added failure-mode hardening for year creation races, calendar-pattern ownership,
> empty templates, row-level vs fatal upload errors, draft preservation during revalidation, CSV encodings,
> and year-scoped edit grants (§17).

---

## 0. Summary

The School-Wide Grade Import page currently assumes an active `AcademicYear` already exists, shows
the year as a read-only field, and imports into whichever year is `ACTIVE` at write time. There is no
Settings UI for creating school years, even though the academic service already has an
`AcademicYear` lifecycle API. This plan closes that gap and upgrades the import workflow:

1. **School Year settings** – add/select years like `2026-2027`, mark one as current/active, never
   delete old years.
2. **Year-aware grade import** – the School-Wide page selects the school year from a dropdown and
   every template/preview/import call is scoped to it.
3. **Bulk template download** – one ZIP containing every subject's grade template for a class.
4. **Flexible upload** – one file, a ZIP, multiple files, or a whole folder.
5. **Editable Review stage** – fix scores, exclude bad rows, and revalidate before importing.
6. **Validation hardening** – every dropped row is explained; client preflight + server authority.

---

## 1. Goals and non-goals

### Goals

- School Admin (and Principal, matching `YEAR_START_ROLES`) can create a school year without
  deleting or mutating previous years, and can choose which year is current.
- Grade import always operates on an **explicitly selected** school year; no silent `ACTIVE` fallback
  when a year was chosen.
- One click downloads all subject templates for a class group as a ZIP.
- One upload control accepts a single template, a ZIP, multiple templates, or a folder of templates.
- All files are parsed and validated before anything is written; errors identify file, row, student,
  column, and reason.
- The Review stage is editable: score can be corrected, rows can be reverted or excluded, and the
  import button only enables after the edited rows pass server preview.

### Non-goals

- No year deletion, no destructive year rollover changes.
- No replacement of the Year Transition / promotion workflow.
- No server-side XLSX generation (template builds stay in the SPA, as today).
- No letter-grade → numeric conversion; scores remain numeric points.
- No change to the Gradebook editing UX outside this import flow.
- No new per-student import API; existing per class/subject preview/import endpoints are reused.

---

## 2. Current state (verified in code)

| Area | Current behavior | Where |
| :--- | :--- | :--- |
| Academic year model | `AcademicYear` already exists with `yearKey`, `label`, `startsAt`, `endsAt`, `status` (`DRAFT`/`ACTIVE`/`CLOSED`), `calendarPatternId` | `services/academic/prisma/schema.prisma` (`model AcademicYear`) |
| Year API | list / getActive / getByKey / start / close / activate already exist | `services/academic/src/routes/academicRoutes.ts` (Academic Year lifecycle block), `academicYearsController.ts`, `academicYearsService.ts` |
| Year roles | `YEAR_START_ROLES = SCHOOL_ADMIN, PRINCIPAL`; `YEAR_TRANSITION_ROLES` adds VPI, VPA, Registrar | `services/shared/src/constants/yearTransition.ts` |
| Settings UI | No school-year tab or form; Settings tabs are `GENERAL, APPEARANCE, CERTIFICATES, GRADING, SECURITY, API_KEYS, IDENTITY_NUMBERS, NOTIFICATIONS, PLAN` | `src/features/settings/Page.tsx` |
| SPA year client | No SPA wrapper for `/academic-years`; only Year Transition promotion endpoints exist | `src/features/year-transition/api.ts` |
| Grade import year | Page shows a **read-only** "Academic year" input; initial template calls omit `academicYearId` | `src/features/grade-import/SchoolGradeImportPage.tsx` |
| Template year resolution | `buildTemplate()` uses `query.academicYearId || ACTIVE || "CURRENT_YEAR"` | `services/academic/src/services/gradesImportService.ts` |
| Period fallback bug | If the selected year has patterns but **no periods**, `loadComponents()` is called with `null` and loads **all** school components | `gradesImportService.ts` (`buildTemplate`) |
| Import period fallback bug | If a real year has **no patterns**, `allowedPeriodIds` becomes `null` and every component is accepted | `gradesImportService.ts` (`validateImport`) |
| Grade year attribution | `upsertComponentGradeEntry()` writes `schoolYearId` from the **ACTIVE** year, ignoring the import's selected year; updates do not change it | `services/academic/src/services/examService.ts` (`resolveSchoolYearId`, upsert) |
| Existing-grade lookups | Template and validation queries do not filter `schoolYearId` | `gradesImportService.ts` |
| DB uniqueness | `GradeEntry` unique key is `[examId, studentId, subjectId, classId, examComponentId, structureColumnId]` — no `schoolYearId`; nullable `examId` also weakens the constraint in Postgres | `services/academic/prisma/schema.prisma` |
| ZIP support | `fflate` is already a root dependency and used for XLSX zip surgery | `package.json`, `src/features/import-templates/injectDataValidations.ts` |
| Binary download | `downloadBinary(fileName, bytes, mimeType)` helper exists | `src/features/import-templates/download.ts` |
| Upload parser | `parseSimpleGradeTemplateFile(file: File)` only accepts a browser `File` | `src/features/grade-import/simpleSchoolGradeImport.ts` |
| Classroom modal preview | `previewRows` is computed but **never rendered**; the Review step shows only counts/footer | `src/features/grade-import/ImportGradesModal.tsx` |
| Tests | Pure-Node test files run with `tsx`; no React component test library | `tests/grades-import.test.ts`, `tests/helpers/assert.ts` |

---

## 3. Findings that must be fixed (double-check results)

1. **Year is never passed from the School-Wide page.** The page reads `scope.academicYearId`
   from the first response and displays it, but source fetches omit it. The user cannot change it.
2. **Selected-year period fallback leaks other years.** `buildTemplate()` passes `null` when the
   year has no periods, so every assessment in the school is listed under that year.
3. **Validation accepts assessments from other years when no calendar pattern exists.**
   `validateImport()` sets `allowedPeriodIds = null` when `patterns.length === 0`.
4. **Grades are attributed to the ACTIVE year, not the imported year.** `resolveSchoolYearId()` is
   used on create; existing rows keep their old `schoolYearId`.
5. **Cross-year overwrite risk.** Existing-grade lookups (`buildTemplate`, `validateImport`) and the
   service-level upsert key ignore `schoolYearId`.
6. **`AcademicYear` has no Settings UI**, even though the backend lifecycle exists.
7. **No bulk download / multi-file upload.** Templates are one subject at a time, one file at a time.
8. **Review is read-only (and missing entirely in the classroom modal).**
9. **Client validation gaps:** score range/numeric checks are server-only; row-width mismatches,
   cross-file duplicates/conflicts, corrupt ZIP/XLSX, and mixed scopes are not reported up front.
10. **`reactivate()` calendar re-link is unsafe for multiple years.** It moves the currently-active
    calendar pattern to the target year instead of using the target year's own pattern.

---

## 4. Design decisions

| # | Decision | Rationale |
| :--- | :--- | :--- |
| D1 | One `ACTIVE` year per school; other years stay `DRAFT`/`CLOSED` | Matches existing service invariant and `resolveSchoolYearId()` |
| D2 | Adding a year never deletes or rewrites another year's row | Explicit user requirement |
| D3 | Grade import requires an explicit year (never silently "active" in the page) | Prevents importing into the wrong year |
| D4 | Reuse `AcademicYear`; do not add a second "school year" model | Already the source of truth for periods, exams, and `GradeEntry.schoolYearId` |
| D5 | Bundle manifest is a **hint**; file content remains authoritative | Templates can be renamed/reassembled |
| D6 | Review edits are a client draft; server preview is authoritative and must be re-run after edits | Server owns roster/structure/lock/grant validation |
| D7 | Only score (and later incomplete/notes) is editable; identity columns are immutable | Prevents scope/roster bypass |
| D8 | Import only when every group is clean and the preview matches the current edit revision | Avoid stale-preview imports |
| D9 | ZIPs are handled in-browser with `fflate`; no new server upload pipeline | XLSX generation already lives in the SPA |
| D10 | Every skipped/ignored row or file is counted and explained | "No silent drops" |

---

## 5. Part A — School Year settings

### A1. Backend

**`services/academic/src/services/academicYearsService.ts`**

- Add `create(schoolId, actorUserId, input)`:
  - Input: `yearKey` (required, ≤32), `label?`, `startsAt?`, `endsAt?`.
  - Run inside a transaction with the same `pg_advisory_xact_lock` used by `start()` so two
    concurrent creates cannot both pass the duplicate/overlap checks.
  - Normalize and validate key; reject duplicates (`schoolId_yearKey`) with `409 YEAR_EXISTS`.
  - Dates: accept both or neither; reject an invalid date string, and reject `startsAt >= endsAt`.
  - If both dates are supplied, reject overlap with any existing year (same rule as `start`)
    with `409 YEAR_OVERLAP`.
  - Create with `status: "DRAFT"`, no calendar changes, no activation, no census.
  - Return the created year.
- Keep `start()` for "create + activate + calendar clone" (existing behavior).
- **Fix `reactivate()` calendar handling:**
  - If the target year already has `calendarPatternId`, validate that the pattern belongs to the
    target year (or is unassigned), then activate it and deactivate the others; never reparent
    another year's pattern.
  - If two years share one pattern (legacy data), clone it for the target instead of mutating the
    shared row.
  - If the target has no pattern, clone the currently-active pattern into a **new** pattern tied to
    the target year (same semantics as `start`), or leave it null and surface "set up Academic
    Calendar" when no pattern exists.
  - Close **every** other `ACTIVE` year (`id != target.id`; legacy data may contain more than one),
    not just the first one found; rows are preserved with `status = CLOSED`.
  - Keep the existing promotion-run guard and single-ACTIVE invariant.
  - If the target is already `ACTIVE` but other `ACTIVE` rows exist (legacy), reconcile by closing
    the others instead of throwing immediately.
- Apply the same "close every other ACTIVE year" rule to `start()`.
- Keep `close()` unchanged (status only; never deletes).

**`services/academic/src/controllers/academicYearsController.ts` + routes**

- Add `POST /api/schools/:schoolId/academic-years` behind `YEAR_START` → `create`.
- Keep `GET /academic-years`, `GET /academic-years/active`, `GET /academic-years/:yearKey`,
  `POST /year-transition/start`, `POST /academic-years/:yearKey/close`,
  `POST /academic-years/:yearKey/activate`.
- Error envelope: `{ error, code }` with codes `YEAR_EXISTS`, `YEAR_OVERLAP`, `YEAR_NOT_FOUND`,
  `YEAR_ALREADY_ACTIVE`, `YEAR_HAS_DRAFT_RUN`.

**Validation**

- Backend keeps accepting any non-empty key ≤32 chars for legacy compatibility.
- The SPA enforces the `YYYY-YYYY` shape for newly created years and canonicalizes it
  (`2026 - 2027` → `2026-2027`, trim). The backend duplicate check is exact, so the UI must send the
  canonical form.
- "Add and set current" is two requests (`create` → `activate`). If activation fails, the year
  remains `DRAFT`; show the error and keep the row in the table.

### A2. SPA API

New `src/features/school-year/api.ts`:

```ts
export type AcademicYear = {
  id: string; yearKey: string; label: string | null;
  startsAt: string | null; endsAt: string | null;
  status: "DRAFT" | "ACTIVE" | "CLOSED";
  calendarPatternId: string | null;
  activatedAt: string | null; closedAt: string | null;
};

schoolYearApi = {
  list(schoolId), getActive(schoolId), get(schoolId, yearKey),
  create(schoolId, input), activate(schoolId, yearKey), close(schoolId, yearKey),
  start(schoolId, input),  // create + activate + calendar clone
}
```

Use a single React Query key `["school-years", schoolId]`, invalidated after any mutation.

### A3. Settings tab

- Add `SCHOOL_YEAR` to `TAB_IDS` in `src/features/settings/Page.tsx` and to `allTabs`
  (`src/features/settings/components/SchoolYearSettingsTab.tsx`).
- Visibility: `SCHOOL_ADMIN`, `PRINCIPAL` can manage (mirrors `YEAR_START_ROLES`). `VPI` does not get a
  Settings tab in this phase: VPI already uses the year in Grade Import, and VPI's default
  capabilities do not include `nav.settings` (pre-existing gap; see §14). `IT_ADMIN` is filtered out
  by the existing IT-admin tab rule. Also exclude `SCHOOL_YEAR` from the generic tab filter for any
  role that is not `canManageSchoolYear`.
- Tab layout:
  1. **Current year hero** – year key, label, date range, `ACTIVE` badge, and "used by Grade
     Import".
  2. **Add school year** – start-year select (e.g. 2024–2035) + auto end year
     (`2026` → `2026-2027`), optional label, optional start/end dates (defaults: Aug 1 → Jul 31),
     buttons **Add year** (DRAFT) and **Add and set current** (create → activate).
  3. **All school years** – table with key, label, dates, status, calendar link; actions
     **Set as current** (when not active) and **Close** (when active). **No delete action.**
  4. **Empty state** – explains that Grade Import needs a school year and offers the form.
  5. Link to `/{slug}/settings/academic-calendar` for terms/assessments.
- Confirmation dialogs for activation and close; the activation dialog names the year that will be
  closed. Show service errors (overlap, draft run) verbatim.
- Do not hide years because of status; list `DRAFT`, `ACTIVE`, `CLOSED`.

### A4. Grade Import year dropdown

In `SchoolGradeImportPage.tsx`:

- Add `academicYearId` state and a year query (`schoolYearApi.list`).
- Replace the read-only Academic year `<input>` with a `<select>`:
  - Default: `ACTIVE` year; otherwise the newest year; otherwise empty.
  - Each option: `2026-2027 · 2026-2027 Academic Year · ACTIVE`.
  - If the selected year is not active, show a warning banner ("Importing into a non-current
    year") and require confirmation before commit.
- Pass `academicYearId` to **every** `gradeImportApi.fetchTemplate()` call (source discovery and
  scoped fetch) and include it in `GradeImportRequest` (already supported by the schema).
- On year change: clear sources, class/subject/period/assessment selection, uploaded file and
  preview; reload.
- If no years exist: show a setup callout with a link to Settings → School Year, and disable
  download/upload.
- If the selected year has no terms/periods: show "No terms for this year" with a link to the
  Academic Calendar instead of silently showing an empty assessment list.
- The classroom `ImportGradesModal` must **not** call the year list endpoint (teachers are not in
  `YEAR_TRANSITION_ROLES`); it keeps using `payload.scope.academicYearId` and sends it back in the
  request.
- Show the year in the scope summary and in generated file names.
- Backend: validate `academicYearId` belongs to the school (`404 YEAR_NOT_FOUND`), and never fall
  back to all components when a year is selected but has no periods.

---

## 6. Part B — Download all subject templates as one ZIP

### Entry point

In the setup card, next to **Download template**: **Download all subjects (.zip)**.

Preconditions: school year, class group, assessment period, assessment, and at least one subject
room. Otherwise the button is disabled with a hint.

### Build algorithm

```
for each subject room in selected class group (concurrency 3):
  payload = GET gradebook/import/template
            ?classId=<room.id>&subjectId=<room.subjectId>
            &gradingClassroomId=<room.id>&academicYearId=<year>&periodId=<period>&assessmentIds=<assessment>
  if payload.students empty or columns empty -> record "skipped", continue
  bytes = buildSimpleSchoolGradeImportWorkbook(payload, assessmentId)
  path = "<ClassGroup>/<Period>/<Assessment>/<Subject>.xlsx"   // sanitized, unique
  files[path] = bytes
files["manifest.json"] = manifest
files["README.txt"] = instructions
zip = zipSync(files, { level: 0 })   // XLSX entries are already compressed
downloadBinary(`grade-import-<class>-<year>.zip`, zip, "application/zip")
```

- Reuse `mapWithConcurrency` (already in the page) to avoid a request storm; extract it to a small
  shared utility so the bundle builder and tests can reuse it.
- Sanitize path segments: strip `\/:*?"<>|`, normalize `\` to `/`, trim dots/spaces, avoid Windows
  reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…), cap length, and de-duplicate with ` (2)`.
- `classGroupId` in the manifest comes from `payload.gradingClassroom.parentClassroomId` (or the
  first source's parent); omit it when unknown rather than writing the subject-room id.
- Cap the total uncompressed bytes held in memory (e.g. 100 MB) and abort with a clear error.
- If one subject fails, continue; record the error in the manifest. If zero subjects succeed,
  surface an error instead of downloading an empty ZIP.
- Show progress text (`Building 4 of 12 subject templates…`) and a final summary
  (`11 templates · 1 subject failed`) with the failures listed in the manifest.

### Bundle layout and manifest

```text
Grade 10A/
  Term 1/
    Midterm/
      Mathematics.xlsx
      English.xlsx
      ...
manifest.json
README.txt
```

```json
{
  "kind": "gnet-grade-import-bundle",
  "version": 1,
  "schoolId": "…",
  "academicYearId": "…",
  "academicYearKey": "2026-2027",
  "classGroupId": "…",
  "classGroupName": "Grade 10A",
  "periodId": "…",
  "periodLabel": "Term 1",
  "assessmentId": "…",
  "assessmentLabel": "Midterm",
  "generatedAt": "2026-12-08T…",
  "files": [
    {
      "path": "Grade 10A/Term 1/Midterm/Mathematics.xlsx",
      "subjectId": "…", "subjectName": "Mathematics",
      "gradingClassroomId": "…",
      "students": 32, "columns": 4, "status": "ok"
    },
    { "path": "Grade 10A/Term 1/Midterm/Physics.xlsx", "status": "error", "error": "…" }
  ]
}
```

`README.txt`: do not rename headers, enter points only, blanks are skipped, import back through the
School-Wide page, edits are allowed in Review.

---

## 7. Part C — Upload one file, many files, ZIP, or folder

### Input modes

The upload card gets three controls:

1. **Choose file** – existing single-file input (`.xlsx`, `.xls`, `.csv`).
2. **Choose files** – `multiple` input accepting templates and `.zip`.
3. **Choose folder** – `webkitdirectory` input (React: spread `{ webkitdirectory: "" }`), filtered to
   `.xlsx/.xls/.csv/.zip`.

`webkitRelativePath` is displayed in the file list.

### Expansion pipeline

```ts
type VirtualGradeFile = { name: string; relativePath: string; bytes: Uint8Array };

expandGradeFiles(files: File[]): Promise<{ files: VirtualGradeFile[]; warnings: string[]; errors: string[] }>
```

- Read each `File` as bytes.
- If `.zip`: `unzipSync` with guards:
  - max entries 500, max total uncompressed 50 MB, max single entry 5 MB, reject encrypted/corrupt.
  - Skip directories, `__MACOSX/`, `.DS_Store`, `Thumbs.db`, files starting with `~$` or `.`.
  - Normalize entry paths (`\` → `/`); reject duplicate entry names instead of silently
    overwriting them.
  - Do not recurse into nested `.zip` entries; report them as unsupported with a clear message.
  - Record skipped entries as warnings.
- Else keep as a virtual file; reject unsupported extension with an error.
- Empty folder / no supported files → error `EMPTY_FOLDER`.
- Hard per-file row cap (e.g. 10,000 sheet rows) before template validation, to bound memory.
- CSV decoding: detect UTF-8 / UTF-16LE / UTF-16BE BOMs and decode accordingly (`TextDecoder`);
  Excel "CSV UTF-8" and "Unicode Text" exports must both work.

### Parsing refactor

`simpleSchoolGradeImport.ts`:

```ts
export async function parseSimpleGradeTemplateContent(input: {
  name: string; text?: string; bytes?: Uint8Array;
}): Promise<ParsedSimpleGradeTemplate>;

export async function parseSimpleGradeTemplateFile(file: File): Promise<ParsedSimpleGradeTemplate>; // wrapper
```

This keeps Node tests pure and lets ZIP entries be parsed without a browser `File`.

### Scope index

From the loaded sources for the selected school year, build:

```ts
type GradeScopeRef = {
  key: string;
  classGroup: string;        // normalized
  subject: string;           // normalized
  assessment: string;        // normalized label
  assessmentId: string;
  assessmentShortCode: string;
  periodId: string;
  periodLabel: string;
  classId: string;           // class group or subject room used in request
  gradingClassroomId: string;
  subjectId: string;
};
```

Resolution order per row: manifest hint (if present and consistent) → exact class group + subject +
assessment → if the page has a selected period, restrict to it → otherwise ambiguous error.

### Grouping and merging

- Group resolved rows by `(gradingClassroomId, subjectId, assessmentId)` so each group becomes one
  existing `GradeImportRequest`.
- Merge duplicate entries:
  - same key + same score → keep one, warning `DUPLICATE_SAME_SCORE`.
  - same key + different score → error `CONFLICTING_SCORE` (file A vs file B).
- Enforce per-group row cap (2000) and a bundle cap (e.g. 20 groups / 20,000 rows) before preview.
- Excluded/invalid rows are never silently dropped: they are errors or explicitly excluded.
- An untouched template (headers valid, every score blank) is a **warning** (`EMPTY_TEMPLATE`)
  and is skipped, not an error; only an entirely empty bundle is an error.
- Error tiers:
  - **Fatal (block the bundle):** unreadable file/ZIP, unsafe ZIP limits, wrong school year,
    unknown/mixed scope, conflicting scores, row cap.
  - **Row-level (kept in Review):** unknown/ambiguous student, missing student ID/name match,
    non-numeric or out-of-range score, duplicate cell with a different score.
    These rows are shown with errors, are not sent to preview, and must be fixed or excluded before
    import can proceed.

### Preflight before any API preview

1. Expand files and validate ZIP limits.
2. Parse every template; collect per-file errors.
3. Validate headers, duplicate headers, unknown/duplicate Gradebook columns.
4. Resolve every data row to a scope; validate class/subject/assessment/period match.
5. Resolve students by name/ID; ambiguous/unknown/mismatch.
6. Validate scores locally using the **same numeric grammar as the server** (grouped thousands
   like `1,000` allowed; comma decimals, hex and exponents rejected), and
   `0 ≤ score ≤ column.maxScore` (guard `maxScore <= 0`).
7. Detect duplicates and cross-file conflicts.
8. Check row caps.
9. If fatal errors → show grouped errors and stop.
10. If only row-level errors → still render the editable Review (error rows locked), with preview
    called for the valid subset of each group; Import stays disabled until every non-excluded row
    is clean.
11. If everything is clean → call `preview` per group (concurrency 3) and render the editable
    Review.

### Upload UI

- File chips: name, relative path, size, parsed rows, status (`queued`, `parsed`, `ignored`,
  `error`).
- Summary: files, students, grade cells, groups, errors, warnings.
- Error panel grouped by file; each error includes sheet row and reason.
- "Show all" for long lists; counts always visible.
- Import buttons disabled until every group has a clean preview.

---

## 8. Part D — Editable Review stage (new requirement)

Both the School-Wide page and the classroom `ImportGradesModal` get an editable Review. This also
fixes the modal bug where `previewRows` was computed but never rendered.

**Code organization:** extract the logic into pure, testable modules and one shared component:

- `gradeImportReview.ts` – row/group reducer, local validation, merge, revision/dirty rules.
- `GradeImportReviewTable.tsx` – shared editable table used by the page and the modal.
- `gradeImportBundle.ts` – ZIP build/expand, manifest, scope index, merge/conflict detection.
- `gradeImportPreflight.ts` – file/row validation pipeline and error aggregation.

The page and modal stay as thin orchestrators instead of growing past their current size.

### State model

```ts
type ReviewRow = {
  key: string;                 // student:subject:gradingClass:assessment:column
  groupKey: string;
  row: GradeImportRow;         // editable draft (score, incomplete, notes)
  original: GradeImportRow;    // uploaded value
  column?: GradeImportTemplateColumn; // maxScore, label, legend category
  excluded: boolean;
  localErrors: string[];
  serverErrors: string[];
  serverOk: boolean | null;
  revision: number;            // bumped on each edit
};

type ReviewGroup = {
  key: string; request: GradeImportRequest;
  rows: ReviewRow[];
  preview: GradeImportPreview | null;
  dirty: boolean; validating: boolean; error: string;
};
```

Identity fields (`studentId`, `subjectId`, `gradingClassroomId`, `assessmentId`,
`structureColumnId`) are read-only and displayed as text.

### Editing rules

- Editable MVP: **Score** (`grade`). Phase 2 (if the parsed template carries them): Incomplete
  checkbox, Incomplete note, general Notes.
- Score input: `type="text" inputMode="decimal"`; accepts blank, integers, decimals with `.`; trims;
  rejects `,` decimals with an inline hint.
- Blank semantics are explicit in the UI:
  - no existing grade → row is skipped;
  - existing grade → clears the grade (server-confirmed);
  - incomplete marker → allowed with blank score.
  - `hadExistingGrade` is derived from the group payload's `cells` so the row can show
    "will clear" vs "will skip" before import.
- Local validation on every keystroke: numeric, `0 ≤ score ≤ maxScore`, finite.
- Per-row actions: **Revert** to uploaded value, **Exclude** / Include (excluded rows are removed
  from the request and counted, never silently dropped).
- Group actions: Revalidate now, Reset group, filter All / Errors / Edited.
- A group whose rows are all excluded is removed from the import set (not treated as an error).
- Search by student name/number; sticky group headers; virtualize or paginate above 200 rows.

### Revalidation

- Editing marks the group `dirty` and bumps a revision.
- Debounce 600 ms, then call `gradeImportApi.preview` for that group with the current rows.
- A request token per group discards stale responses.
- While `dirty` or `validating`, the Import button is disabled.
- Server response is mapped by canonical key over the **sent** rows (excluding excluded rows), then
  verified against the local key. Never assume review-table index equals preview index after
  exclusions; a missing key surfaces a warning.
- Server errors replace previous server errors for that group; local errors stay visible.
- **Never overwrite the editable draft with server-normalized values.** The server row is used for
  status/errors/display only; the user's typed value stays until they revert.
- The exact request sent to import is the request that produced the clean preview (store it in the
  group, or rebuild and compare a hash/revision).

### Import

- Enabled only when every group is `!dirty`, `!validating`, `preview.canImport`, and has ≥1 row.
- Confirm dialog: total cells, groups, year, class group(s), period/assessment.
- Import groups sequentially (or concurrency 2), collecting `GradeImportResult` per group.
- Done screen: saved/failed per group, with a "Return to review" action for failed groups; returning
  marks those groups dirty and requires a fresh preview.
- Never show "complete" if any group failed; show partial success explicitly.

### Multi-group bundle

- Review is grouped by Class Group → Subject → Assessment.
- Each group has its own metrics and preview status.
- Editing one group does not invalidate another group's preview.
- A bundle-level summary shows `N groups ready / M need attention`.

### Accessibility and UX

- Inputs have labels including student and column; errors use `aria-describedby`.
- `Enter` moves to the next editable row; `Escape` reverts the focused cell.
- Keep the table usable on small screens (horizontal scroll + sticky first column).

---

## 9. Validation and error catalog

| Code | Stage | Severity | Meaning |
| :--- | :--- | :--- | :--- |
| `UNSUPPORTED_FILE_TYPE` | upload | error | Not `.xlsx/.xls/.csv/.zip` |
| `EMPTY_FILE` | upload | error | Zero bytes |
| `FILE_TOO_LARGE` | upload | error | Over template `maxFileBytes` |
| `ZIP_UNREADABLE` | zip | error | Corrupt or encrypted ZIP |
| `ZIP_TOO_MANY_ENTRIES` | zip | error | > 500 entries |
| `ZIP_TOO_LARGE` | zip | error | > 50 MB uncompressed total |
| `ZIP_ENTRY_TOO_LARGE` | zip | error | > 5 MB single entry |
| `DUPLICATE_ZIP_ENTRY` | zip | error | Same entry path twice |
| `NESTED_ZIP` | zip | error | ZIP inside a ZIP is not supported |
| `WORKBOOK_UNREADABLE` | parse | error | Corrupt/password-protected XLSX |
| `NO_GRADES_SHEET` | parse | error | No usable sheet |
| `MISSING_HEADER` | parse | error | Required recognition header absent |
| `DUPLICATE_HEADER` | parse | error | Same header twice |
| `NO_GRADE_COLUMNS` | parse | error | No Gradebook structure columns |
| `UNKNOWN_GRADE_COLUMN` | resolve | error | Header not in assessment structure |
| `ROW_MISSING_VALUES` | parse | error | Class/Subject/Student/Assessment blank |
| `ROW_TOO_WIDE` | parse | error | Extra non-empty cells beyond headers |
| `CELL_WITHOUT_HEADER` | parse | error | Non-empty cell under an empty header |
| `CLASS_MISMATCH` | resolve | error | Class Group does not match scope |
| `SUBJECT_MISMATCH` | resolve | error | Subject does not match scope |
| `ASSESSMENT_MISMATCH` | resolve | error | Assessment does not match scope |
| `PERIOD_MISMATCH` | resolve | error | Assessment outside selected period |
| `SCHOOL_YEAR_MISMATCH` | resolve | error | Manifest/file year differs from selection |
| `STUDENT_NOT_FOUND` | resolve | error | Name not on roster |
| `STUDENT_AMBIGUOUS` | resolve | error | Duplicate name on roster |
| `STUDENT_ID_NOT_FOUND` | resolve | error | ID not on roster |
| `STUDENT_ID_AMBIGUOUS` | resolve | error | Duplicate ID on roster |
| `STUDENT_ID_NAME_MISMATCH` | resolve | error | ID and name point to different students |
| `SCORE_NOT_NUMERIC` | edit/server | error | Non-numeric score |
| `SCORE_OUT_OF_RANGE` | edit/server | error | `< 0` or `> maxScore` |
| `DUPLICATE_CELL` | bundle/server | error | Same student+column twice |
| `CONFLICTING_SCORE` | bundle | error | Same cell, different scores across files |
| `ROW_LIMIT` | bundle/server | error | Group/bundle row cap exceeded |
| `NO_IMPORTABLE_ROWS` | bundle | error | Nothing left after validation |
| `EMPTY_FOLDER` | upload | error | No supported templates |
| `MANIFEST_INVALID` | zip | warning | Manifest missing/malformed; content used |
| `MANIFEST_YEAR_MISMATCH` | zip | error | Bundle belongs to another year |
| `IGNORED_FILE` | upload | warning | Temp/hidden/unsupported file skipped |
| `DUPLICATE_SAME_SCORE` | bundle | warning | Duplicate cell with identical score |
| `EMPTY_TEMPLATE` | bundle | warning | Template has no filled scores; skipped |
| `CROSS_YEAR_ENTRY_EXISTS` | server | error | A row for another year would collide with the legacy unique key |
| `UNCHANGED_ROW` | server | warning | Existing grade already identical |
| `SKIPPED_BLANK` | server | info | Blank score with no existing entry |

Server remains authoritative for roster membership, structure, score range, locks, grants,
deadlines, and duplicate detection within a request.

---

## 10. Backend correctness changes

### 10.1 Year scoping in `gradesImportService`

- `buildTemplate()`:
  - Validate `academicYearId` belongs to the school.
  - Resolve periods from patterns tied to the year; fall back to global (`schoolYearId = null`)
    patterns only when the year has none. Otherwise a legacy global pattern leaks its terms into
    every year.
  - `periods` for the year: pass `periods.map(p => p.id)` even when empty so `loadComponents`
    returns none (fixes finding 2).
  - Existing-grade query: scope to the selected year. For backward compatibility, also match
    legacy `schoolYearId = "CURRENT_YEAR"` rows **only** when the selected year is `ACTIVE`
    (those rows belong to the current year).
  - Cells must never be pre-filled from another year.
- `validateImport()`:
  - When a real year is selected, `allowedPeriodIds` must be the year's period IDs even if empty
    (fixes finding 3), using the same year-specific-then-global pattern rule.
  - Existing-grade query and `existingMap` key must be year-scoped (same legacy rule).
  - Validate each component's period against the year.
- `commitImport()`:
  - Pass `schoolYearId` into `upsertComponentGradeEntry()`.
  - Keep `sourceRef` as file#row.

### 10.2 `examService.upsertComponentGradeEntry`

- Accept `schoolYearId` in `data` (or `opts`).
- Scope the `findFirst` existing lookup by that year (plus legacy `CURRENT_YEAR` when the year is
  `ACTIVE`).
- On create: use the supplied year; fall back to `resolveSchoolYearId()` only when absent.
- On update: **do not silently move a row between years.** If the only match is legacy
  `CURRENT_YEAR` and the selected year is `ACTIVE`, normalize it to the real year id; otherwise
  leave `schoolYearId` untouched.
- If creating a row for the selected year would violate the legacy unique constraint (non-null
  `examId`), catch `P2002` and return `409 CROSS_YEAR_ENTRY_EXISTS` with an actionable message
  until the migration in 10.3 is applied.

### 10.3 Unique-key hardening (recommended, migration)

Current unique key does not include the year and `examId` is nullable. Plan:

1. Pre-check duplicates grouped by the future key (year + cell identity).
2. Manual SQL migration (pattern: `services/academic/prisma/manual/*.sql`):
   - drop the old unique index;
   - create **two partial unique indexes** so the planner can use them and NULL `examId` is covered:
     - `WHERE exam_id IS NULL` on
       `(school_year_id, student_id, subject_id, class_id, exam_component_id, structure_column_id)`
     - `WHERE exam_id IS NOT NULL` on
       `(school_year_id, exam_id, student_id, subject_id, class_id, exam_component_id, structure_column_id)`
3. Keep the Prisma schema aligned as far as Prisma supports and document the partial indexes in
   the migration file.
4. In the upsert path, catch `P2002` and re-read the row (another writer won the race) instead of
   returning a raw database error.

If the team wants to defer the migration, 10.1 + 10.2 already prevent overwrites in the import
path; the migration closes the remaining race for concurrent writers.

### 10.4 Related integrity gaps to decide

- `GradeEditGrant` has no `schoolYearId`; a grant issued in one year could authorize edits in
  another. Recommend adding the year to the grant lookup (or documenting why grants are
  year-agnostic) before allowing historical-year imports.
- Year `create` / `activate` / `close` currently write no audit event. Recommend emitting an audit
  entry with actor, year key, previous active year, and action.
- Date-only values (`startsAt`, `endsAt`) are stored as `DateTime`; pick one convention (UTC
  midnight) and format consistently to avoid an off-by-one day in the UI.

---

## 11. Tests

| Test | Coverage |
| :--- | :--- |
| `tests/school-year.test.ts` (new) | Year-range parse/validate (`2026-2027`), default dates, reject malformed, no deletion helpers |
| `tests/grades-import.test.ts` (extend) | VPI allowed, year-aware period resolution helper, no fallback to all components, existing-grade year key |
| `tests/grade-import-bundle.test.ts` (new) | ZIP build layout/manifest; unzip guards; folder filtering; duplicate ZIP entries; rejected nested ZIP; UTF-8/UTF-16 CSV; per-file parse errors; empty-template skip; duplicate/conflicting cells; mixed scopes; aggregate caps |
| `tests/grade-import-review.test.ts` (new) | Editable row validation (numeric/range/blank), grouped-thousands parity, revert/exclude, revision/dirty logic, stale preview rejection, draft not overwritten by server normalization, merge server errors by key, partial-import return |
| `tests/grades-import-roles.test.ts` (extend) | VPI reaches template/preview; year dropdown endpoints reachable for admin |
| `tests/ux-wiring.test.ts` (extend) | Settings tab wired, year select in School-Wide page, ZIP + folder input strings present |
| `tests/spa/route-matrix.test.ts` | No new route; existing matrix unchanged |
| `npm run i18n:check` | All new keys resolve in complete locales |
| `npm run inventory:check` | SPA inventory regenerated |

Commands:

```bash
npm run test:grades-import
npm run test:identity-capabilities
npm run test:import-templates
npm run test:ux-wiring
npm run i18n:check
npm run lint        # tsc --noEmit (note: pre-existing gradesheet errors exist in the working tree)
npm run build
npm run inventory:check
```

Manual QA:

1. As School Admin: Settings → School Year → add `2026-2027`, set current, confirm old years remain.
2. As VPI: open School-Wide Grade Import; year dropdown lists years; select a non-active year.
3. Download all subject templates for a class as ZIP; verify manifest and one file per subject.
4. Fill scores in several templates, upload the ZIP; verify grouping.
5. Upload the same templates as a folder; verify identical result.
6. Introduce: duplicate header, unknown column, wrong class group, unknown student, non-numeric
   score, out-of-range score, two files with different scores for one cell → all blocked with clear
   messages.
7. Review: edit a score, exclude a row, revert; confirm Import is disabled until revalidation and
   saves exactly the edited values.
8. Re-import unchanged bundle → no new changes; confirm warnings.
9. Import into a non-active year → grades carry that `schoolYearId`; active year data unchanged.

---

## 12. i18n

Add keys under `settings.tabs.schoolYear`, `settings.schoolYear.*`, and extend
`pages.gradesImport.*` (`downloadAll`, `chooseFiles`, `chooseFolder`, `bundleManifest`,
`reviewEditHint`, `score`, `maxScore`, `revert`, `exclude`, `include`, `revalidate`,
`stalePreview`, `conflictScore`, `zipTooLarge`, `zipTooManyEntries`, `unsupportedFile`,
`ignoredFile`, `emptyFolder`, `yearRequired`, `importIntoNonActiveYear`, `confirmNonActiveYear`,
`editableReview`, `editedRows`, `resetEdits`, `groupReady`, `groupNeedsAttention`,
`partialImport`, `returnToReview` …).

Add English first, then `fr, ar, es, de, zh-Hans, hi` (the complete locales); run
`npm run i18n:check`.

---

## 13. Rollout order

1. Backend year correctness + `create` endpoint + `reactivate` calendar fix (§5 A1, §10).
2. SPA year API + Settings tab (§5 A2–A3).
3. Grade Import year dropdown (§5 A4).
4. ZIP bulk download (§6).
5. Multi-file/folder upload + preflight (§7).
6. Editable Review in the School-Wide page and the classroom modal (§8).
7. Tests, i18n, inventory, docs, QA.

Each step is independently shippable; 1–3 must land before 4–6.

---

## 14. Risks and open questions

| Risk / question | Recommendation |
| :--- | :--- |
| Changing the `GradeEntry` unique index could fail on existing duplicates | Run a duplicate pre-check first; ship app-level year scoping even if the migration is deferred |
| Large ZIPs in browser memory | Enforce 50 MB uncompressed / 5 MB entry / 500 entries; show progress |
| Ambiguous assessment labels (same label in two terms) | Restrict by selected period; manifest hint; otherwise explicit error |
| `reactivate` currently re-links the active calendar | Fix to prefer the target year's pattern; clone only when missing |
| Multiple "open" years vs one ACTIVE | Keep one ACTIVE; `DRAFT`/`CLOSED` remain selectable in import |
| Should imports into `CLOSED` years be allowed? | Yes for backfill, with a warning + confirmation and the same lock/grant rules |
| Add a `School Year` column to the template? | Optional Phase 2; the manifest and selected year cover MVP, but a column makes files self-describing |
| Should Review edits include Incomplete/Notes? | Score first; extend once the parsed template carries those fields |
| Folder upload browser support | `webkitdirectory` is supported by Chrome/Edge/Safari/Firefox; keep a multi-file fallback |
| VPI cannot open Settings by default | Pre-existing: VPI lacks `nav.settings` despite the settings route allowing VPI. Do not depend on it for this feature; VPI uses the Grade Import dropdown. Decide separately whether to grant it. |
| `GradeEditGrant` is not year-scoped | Add year scoping or explicitly document the risk before historical-year imports |
| Concurrent year creation | Use the existing advisory lock inside the create transaction |
| Shared calendar pattern between years | Detect and clone instead of reparenting |
| CSV exported as UTF-16 by Excel | BOM-aware decoding |
| Untouched subject templates in a bundle | Treat as warnings and skip, not bundle-blocking errors |
| Row-level errors would block all review | Keep them in Review as locked error rows that can be excluded |

---

## 15. Acceptance criteria

- [ ] School Admin can add `2026-2027` in Settings; previous years still exist and are listed.
- [ ] School Admin can mark any listed year as current; exactly one year is `ACTIVE`.
- [ ] School-Wide Grade Import shows a year dropdown and passes the selected year to every API call.
- [ ] Importing into year B never reads or overwrites year A's grade entries.
- [ ] One ZIP download contains every subject template for the selected class/period/assessment.
- [ ] The upload accepts one file, a ZIP, multiple files, or a folder.
- [ ] Every malformed file/row is reported with file, row, and reason before any write.
- [ ] Review allows editing scores, reverting, and excluding rows; import stays disabled until the
      edited rows pass server preview.
- [ ] No year, grade entry, or history row is deleted by any of these flows.
- [ ] `test:grades-import`, new bundle/review tests, `i18n:check`, `build`, and `inventory:check` pass
      (allowing the pre-existing unrelated failures noted in the working tree).

---

## 16. Plan verification log (double-check)

Each assumption was re-read in the codebase while writing this plan:

| Check | Evidence | Result |
| :--- | :--- | :--- |
| `AcademicYear` fields/status exist | `services/academic/prisma/schema.prisma` → `model AcademicYear` | ✅ |
| Year lifecycle API exists | `services/academic/src/routes/academicRoutes.ts` → academic-years block | ✅ |
| Settings has no year tab | `src/features/settings/Page.tsx` → `TAB_IDS` | ✅ |
| SPA has no academic-years client | `rg "academic-years" src` → no API wrapper | ✅ |
| School-Wide page year is read-only | `SchoolGradeImportPage.tsx` → Academic year input | ✅ |
| Template calls omit the year | `loadSources()` fetch calls | ✅ |
| Period fallback bug | `gradesImportService.ts` → `buildTemplate()` periods/`loadComponents` | ✅ |
| Validation fallback bug | `gradesImportService.ts` → `validateImport()` `allowedPeriodIds` | ✅ |
| Active-year write attribution | `examService.ts` → `resolveSchoolYearId()` + upsert create | ✅ |
| Existing-grade lookups not year-scoped | `gradesImportService.ts` template + validation queries | ✅ |
| `GradeEntry` unique key lacks year | `schema.prisma` → `@@unique(...)` on GradeEntry | ✅ |
| `fflate` available | `package.json` + `injectDataValidations.ts` | ✅ |
| `downloadBinary` reusable | `src/features/import-templates/download.ts` | ✅ |
| Parser is `File`-only | `simpleSchoolGradeImport.ts` → `parseSimpleGradeTemplateFile` | ✅ |
| Modal preview table missing | `ImportGradesModal.tsx` → `previewRows` computed, never rendered | ✅ |
| Tests are pure Node/tsx | `tests/grades-import.test.ts` | ✅ |
| YEAR_START roles | `services/shared/src/constants/yearTransition.ts` | ✅ |

### Issues found while checking this plan

1. `reactivate()` moves the active calendar pattern to the target year instead of using the target's
   own pattern (fixed in §5 A1).
2. `buildTemplate()` loads every school component when the selected year has no periods (fixed in
   §10.1).
3. `validateImport()` accepts every component when the selected year has no pattern (fixed in
   §10.1).
4. Imported grades are attributed to the ACTIVE year, not the selected year (fixed in §10.2).
5. The classroom modal computes preview rows but never shows them; editable Review fixes this
   (§8).

---

## 17. Deep-check pass (revision 3)

A second adversarial review of the plan against the code found the following gaps. Each one is now
addressed in the sections above.

| # | Finding | Why it matters | Addressed in |
| :--- | :--- | :--- | :--- |
| 1 | VPI cannot actually open Settings: the route allows VPI, but `DEFAULT_ROLE_CAPABILITIES.VPI` has no `nav.settings`, so `ProtectedRoute` redirects to forbidden and the sidebar hides the item | A "VPI read-only Settings tab" would be unreachable | §5 A3, §14 |
| 2 | Concurrent `create` calls can both pass duplicate/overlap checks | Two overlapping years could be created | §5 A1 (advisory lock) |
| 3 | Partial or invalid dates are silently ignored by `parseDate` | An invalid date would create a year with null dates | §5 A1 |
| 4 | `reactivate()` closes only the first ACTIVE year | Legacy data with multiple ACTIVE rows could keep several active | §5 A1 |
| 5 | `reactivate()` reparents a shared/foreign calendar pattern | Another year's terms could change | §5 A1 |
| 6 | `classGroupId` is not present in the SPA's `SubjectRoom` model | Manifest would contain the subject-room id or be wrong | §6 (derive from `parentClassroomId` or omit) |
| 7 | Re-zipping already-compressed XLSX files wastes CPU | Slow bulk download for many subjects | §6 (`level: 0`) |
| 8 | `parseSimpleGradeRecords` treats "no rows" as an error | One untouched subject template would block a whole bundle | §7 (`EMPTY_TEMPLATE` warning) |
| 9 | "Any error blocks the bundle" contradicts the editable Review | An unknown student could never be excluded/fixed | §7 (fatal vs row-level tiers) |
| 10 | Merging server preview into the review could overwrite the user's draft | Typed edits would silently revert | §8 |
| 11 | Excluding every row in a group is not an error | Group should disappear from the import set | §8 |
| 12 | A partially failed import leaves failed groups with stale previews | Retrying could import stale rows | §8 (mark dirty on return) |
| 13 | Excel often exports CSV as UTF-16 | Text would be garbled | §7 (BOM-aware decode) |
| 14 | Client and server disagree on numeric grammar (`1,000`) | Valid server rows could be blocked locally | §7 (mirror server grammar) |
| 15 | `unzipSync` returns an object keyed by path | Duplicate ZIP entries would overwrite silently | §7 (`DUPLICATE_ZIP_ENTRY`) |
| 16 | Nested ZIPs are undefined behavior | Could confuse users | §7 (`NESTED_ZIP` error) |
| 17 | Cells under empty headers and extra row cells are currently ignored | Misaligned templates would lose grades silently | §9 (`ROW_TOO_WIDE`, `CELL_WITHOUT_HEADER`) |
| 18 | `GradeEditGrant` has no school year | A grant could authorize edits in another year | §10.4, §14 |
| 19 | Date-only values in `DateTime` fields can shift a day | Year range could display one day off | §10.4 |
| 20 | Teachers cannot call the academic-years list endpoint | The classroom modal must not fetch years | §5 A4 |
| 21 | `maxScore` can be zero/absent | Range validation would reject everything | §7 (guard) |
| 22 | Sanitized subject names can collide or be Windows-reserved | ZIP could not be extracted on Windows | §6 |
| 23 | Legacy `CURRENT_YEAR` rows could be invisible or overwritten | Existing grades would not pre-fill / could duplicate | §10.1, §10.2 |
| 24 | Big bundles could exhaust browser memory | Tab crash | §6 (100 MB bundle cap), §7 (ZIP guards) |

### Additional findings (second pass)

| # | Finding | Resolution |
| :--- | :--- | :--- |
| 25 | A global (`schoolYearId = null`) calendar pattern would leak its terms into every year once year-specific patterns exist | §10.1: prefer year-specific patterns; use global only as fallback |
| 26 | `start()` has the same "closes only one ACTIVE year" issue as `reactivate()` | §5 A1: same close-all rule |
| 27 | Target already `ACTIVE` plus legacy extra `ACTIVE` rows currently throws instead of repairing | §5 A1: reconcile by closing the others |
| 28 | "Add and set current" is two non-atomic requests | §5 A1 validation: activation failure leaves a DRAFT year and shows the error |
| 29 | Activation silently closes the current year | §5 A3: confirmation names the year being closed |
| 30 | `2026-2027`, `2026 - 2027`, and case variants are distinct DB keys | §5 A1 validation: SPA canonicalizes before sending |
| 31 | Overlap cannot be detected against years with null dates | Warn in the UI when existing years lack dates |
| 32 | A `COALESCE(exam_id, '')` unique index may not be used by normal equality queries | §10.3: two partial indexes + `P2002` re-read |
| 33 | Review index ≠ preview index once rows are excluded | §8: map by canonical key over the sent rows |
| 34 | Manifest content can disagree with the file | Manifest is a hint; file content wins with a warning, except an explicit year mismatch |
| 35 | fflate returns ZIP entries as an object, so duplicate names are already collapsed by the time we see them | §7: detect duplicates inside the `unzipSync` filter callback |
| 36 | `"0"` must not be confused with a blank score | §7/§8: blank is `trim() === ""`; zero is a valid score |
| 37 | The bundle cap (20 groups / 20,000 rows) is arbitrary and could block a legitimate large school | Keep as a configurable constant with a clear error and a "split the bundle" hint |

### Remaining open questions (require product decision)

1. Should imports into `CLOSED` years be allowed for backfill, or blocked? (Plan recommends allow
   with warning and the same lock/grant rules.)
2. Should `GradeEditGrant` gain a school-year scope before historical imports?
3. Should the simple template add an explicit `School Year` column, or rely on the dropdown and
   manifest?
4. Should VPI get `nav.settings` so it can view the School Year tab, or keep year management to
   School Admin/Principal?
