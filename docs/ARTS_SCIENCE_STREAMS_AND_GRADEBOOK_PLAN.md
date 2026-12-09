# Arts & Science Streams + Per-Stream Gradebook Structures

> **Status:** Implemented (v1) · **Date:** 2026-12-08 · Session status: `docs/NEXT_SESSION_ARTS_SCIENCE.md`
> **Owner:** Identity (students) + Academic (gradebook/import) + SPA
> **Scope:** Student academic streams, stream-aware rosters/downloads, and separate Gradebook Structures for Arts and Science.
>
> This plan is written to be implemented in phases. Nothing here changes behavior until the school
> turns stream enforcement on.

---

## 0. Summary

A school may run **Arts** and **Science** streams. When enabled:

- Every student has a stream (`ARTS` or `SCIENCE`).
- Arts students never appear in Science gradebooks/downloads and vice versa.
- The school can define a **separate Gradebook Structure** per stream (in addition to the default).
- School-Wide Grade Import and teacher Gradebook templates include only the students of that
  stream and only that stream's structure columns.
- A mixed class is supported, but it is presented as separate stream tabs so two students never
  share one column set.

The design reuses the existing `AcademicYear`, `GradeEntry`, `ExamComponent` and
`School.gradebookConfig` concepts. It does **not** delete grades or rewrite history.

---

## 1. Goals and non-goals

### Goals

1. Assign a stream to a student (manual, admission/enrollment, bulk import).
2. Enforce stream separation in rosters, gradebook views, and template downloads.
3. Let School Admin configure `ARTS` and `SCIENCE` structures independently.
4. Keep existing schools working with zero changes until enforcement is enabled.
5. Make mixed-stream classes safe and understandable.
6. Never lose or silently reassign an existing `GradeEntry`.

### Non-goals

- No new grading formula: weights and max scores keep their current meaning.
- No per-student custom structure (only per stream).
- No stream-specific subjects/classes requirement (it is allowed but not required).
- No deletion of grade entries, columns, or students.
- No changes to admission decisions or promotion rules beyond carrying the stream field.

---

## 2. Current state (verified in code)

| Area | Current behavior | Where |
| :--- | :--- | :--- |
| Student model | `User` has no stream/track field; `department` exists for staff | `services/identity/prisma/schema.prisma` (`model User`) |
| School settings | `School.gradebookConfig` is a JSON string; no stream enforcement flag | `services/identity/prisma/schema.prisma` (`model School`) |
| Gradebook config parsing | Two copies of the schema/normalizer: SPA and academic service | `src/lib/gradebookConfig.ts`, `services/academic/src/lib/assessmentStructure.ts` |
| Structure resolution | `resolveEffectiveAssessmentStructure({ componentStructureRaw, schoolGradebookConfigRaw, structureCustom })` | `services/academic/src/lib/assessmentStructure.ts` |
| Consumers | Gradebook page, grade import, online exams, academic service, grade sheets, StudentGrades | `src/features/gradebook`, `src/features/grade-import`, `services/academic/src/{services,lib}` |
| Settings UI | Grading tab edits one school-wide structure | `src/features/settings/components/GradingSettingsTab.tsx` |
| Rosters | Classroom membership; import resolves via `getClassroomMembers` + `getIdentityUsersByIds` | `services/academic/src/services/gradesImportService.ts`, `services/academic/src/lib/classroomClient.ts` |
| Student import | Bulk import creates `User` rows with `dob`, `gender`, etc. | `services/identity/src/services/bulkImportService.ts` |
| Student edit UIs | Two edit modals (Students and Registrar) | `src/features/students/components/EditStudentModal.tsx`, `src/features/registrar/components/EditStudentModal.tsx` |

**Key implication:** roster filtering needs the student stream in `getIdentityUsersByIds`, and
structure resolution needs the stream at every call site - not only the Gradebook page.

---

## 3. Domain model

### 3.1 Student stream

Add to identity `User`:

```prisma
/// ARTS | SCIENCE | null (null = not assigned / streams disabled)
stream String?
@@index([schoolId, role, stream])
```

Constants (shared by SPA + services):

```ts
export const STUDENT_STREAMS = ["ARTS", "SCIENCE"] as const;
export type StudentStream = (typeof STUDENT_STREAMS)[number];
```

- Only `role = STUDENT` may have a stream.
- When enforcement is on, `ARTS`/`SCIENCE` is required.
- When enforcement is off, the field is preserved but not used for filtering.

### 3.2 School stream setting

Add to identity `School`:

```prisma
/// When true, students must have a stream and gradebook/downloads are stream-scoped.
streamEnforcement Boolean @default(false)
```

Optionally also `streamDefault String?` for new students. Keep the default structure under the
`DEFAULT` key (§4).

### 3.3 Classroom stream (optional but recommended)

Add to classroom `Classroom`:

```prisma
/// ARTS | SCIENCE | null (mixed)
stream String?
```

- If a class group/subject room has a stream, membership must match it.
- If null, mixed rosters are allowed and the Gradebook uses stream tabs.
- This gives schools a clean way to run "Grade 10 Arts" and "Grade 10 Science" separately.

### 3.4 Subject stream scope

Add to academic `Subject`:

```prisma
/// ALL | ARTS | SCIENCE - who may be enrolled in this subject
streamScope String @default("ALL")
```

- `ALL` keeps today's behavior (e.g. Mathematics for both streams).
- `ARTS` / `SCIENCE` filters the subject when enrolling/assigning a student of that stream.
- The subject editor shows a simple **Available to** segmented control: `All students`,
  `Arts only`, `Science only`.
- Server validates enrollment: a Science student cannot be placed in an Arts-only subject unless
  an admin explicitly overrides (with a warning).

### 3.5 Easy stream assignment UX (the recommended user flow)

Instead of scattering stream fields across many forms, add one guided surface:
**Settings → Streams** (and a "Set up streams" card on the Students page):

1. **Turn on** - one toggle, with the preflight counts (unassigned students, mixed classes).
2. **Assign students** - a three-pane tool:
   - left: filters (grade level, class group, current stream, unassigned);
   - middle: checkbox list with search and "select all filtered";
   - right: `Assign to Arts` / `Assign to Science` / `Clear`, with a live count.
   - A CSV/import fallback and an "Unassigned only" queue.
3. **Assign subjects** - the subject list with an `Available to` control per row
   (`All`, `Arts`, `Science`) and a bulk action.
4. **Review** - "Arts: 120 students, 8 subjects · Science: 98 students, 7 subjects ·
   Unassigned: 4" with a link to fix.

Individual student forms still get a compact segmented control, but the wizard is the fast path
for a whole school. Colors and labels are consistent everywhere: Arts = violet, Science = teal.

---

## 4. Per-stream Gradebook Structure

### 4.1 Backward-compatible config format

`School.gradebookConfig` keeps being a JSON string, but gains a versioned shape:

```json
{
  "version": 2,
  "default": [ { "id": "HW", "shortCode": "HW", "label": "Homework", "weightPct": 20, "componentType": "HOMEWORK", "maxScore": 10, "isActive": true } ],
  "tracks": {
    "ARTS":    [ { "id": "HW", "shortCode": "HW", "label": "Homework", "weightPct": 40, ... } ],
    "SCIENCE": [ { "id": "LAB", "shortCode": "LAB", "label": "Lab Work", "weightPct": 30, ... } ]
  }
}
```

**Compatibility rules (mandatory):**

- A legacy array `[...]` is read as `{ default: [...] , tracks: {} }`.
- `{ categories: [...] }` is read as `{ default: [...] , tracks: {} }`.
- Missing `tracks`/`default` falls back safely.
- Unknown keys are ignored, never crash.
- Both normalizers (`src/lib/gradebookConfig.ts` and
  `services/academic/src/lib/assessmentStructure.ts`) must implement identical rules and share the
  same fixture tests. Today they are separate copies - this is the highest-risk duplication.

### 4.2 Structure resolution precedence

For a given student, assessment and school:

| Priority | Source | Applies |
| :--- | :--- | :--- |
| 1 | `ExamComponent.gradebookStructure` when `gradebookStructureCustom = true` | All streams (explicit assessment override) |
| 2 | `tracks[student.stream]` from `gradebookConfig` (only when enforcement is on) | That stream |
| 3 | `default` from `gradebookConfig` | All students |
| 4 | Built-in default structure | All students |

Rules:

- Never merge columns from two streams.
- If enforcement is on and a student has no stream, do **not** guess: return an error state
  ("Assign a stream to this student") in gradebook/import, and use `default` only for read-only
  displays where no grade is written.
- Column IDs are stable and stream-scoped when necessary. If Arts and Science both define `HW`,
  they are the same column ID only when the admin explicitly copied it; otherwise prefix/clone with
  unique IDs.

### 4.3 Column identity and existing grades

Existing `GradeEntry.structureColumnId` values must keep resolving.

- On first enable, initialise `ARTS` and `SCIENCE` by **copying** the current default columns with
  the **same IDs**.
- Editing a label/code/weight does not change the ID.
- Removing a column is an archive action: confirm with the count of affected `GradeEntry` rows;
  never delete entries. The column stops contributing to totals but stays readable in history.
- Renaming a column keeps the ID.
- If a track needs a genuinely different column, add a new one with a new ID; existing grades stay
  on the old column.
- Provide a "Compare structures" view showing columns unique to each stream and shared IDs.

**Shared-ID policy (critical):**

- A column ID may be shared by streams only while its semantics fingerprint
  (`id, code, label, weightPct, maxScore, componentType`) is identical everywhere.
- If an admin edits a shared ID in one stream, the UI offers **Fork column for this stream**:
  create a new ID, migrate that stream's `GradeEntry` rows in a transaction (with a preview
  count), and leave the other stream untouched.
- Never allow one ID to mean different max scores/weights in two streams - totals and reports
  would silently disagree.
- Keep a `ColumnForkMap` (old ID → new ID, stream) in the migration record (or audit log) so a
  failed migration can be inspected and reversed.

---

## 5. Part A - Student stream management

### A1. APIs (identity)

- `PATCH /api/students/:id` / existing user update accepts `stream` (validate `ARTS|SCIENCE|null`;
  only for `STUDENT`; reject when enforcement on and null).
- Bulk assign: `POST /api/schools/:schoolId/students/stream` with `{ studentIds[], stream }`
  (School Admin / Registrar).
- `GET /api/schools/:schoolId/students?stream=ARTS|SCIENCE|UNASSIGNED` filter.
- `GET /api/schools/:schoolId/stream-summary` returns counts by stream + unassigned (for settings).
- `PATCH /api/schools/:schoolId` accepts `streamEnforcement` (School Admin / IT Admin only).

### A2. Student create/edit UI

- Add a **Stream** select to:
  - Registrar student edit modal.
  - Students page edit modal.
  - Admission/enrollment form (when enforcement is on).
- Options: `Arts`, `Science`; when enforcement is off, also `Not specified`.
- Show a colored badge (`Arts` = violet, `Science` = teal) in the student list, profile, and
  parent portal.
- Students list: stream filter + "Unassigned" filter + bulk select → "Assign stream".
- Validation text: "Streams are enabled. Choose Arts or Science."

### A3. Bulk student import

- Add `stream` to the student import template and key list.
- Accept case-insensitive `arts`/`science`; reject anything else with the row number.
- When enforcement is on, a missing stream is a row error (not a silent default).
- Import preview shows the stream column and a per-stream count.

### A4. Enforcement preflight

Turning `streamEnforcement` on opens a confirmation panel:

- `N students` have no stream → must assign or choose "Assign later".
- `N class groups` are mixed → list them.
- `N grade entries` belong to students with no stream → they stay, but the students are blocked
  from stream-scoped gradebook until assigned.
- The toggle is saved only after the admin confirms. "Assign later" keeps enforcement on but the
  Gradebook shows a blocking callout for unassigned students instead of mixing them.

---

## 6. Part B - Stream-aware rosters and downloads

### B1. Gradebook (teacher + admin)

- Resolve the roster, then group students by stream.
- If the class/room has a stream, show only that stream.
- If mixed, show tabs: `All` (read-only roster), `Arts`, `Science`. The grading tables are always
  per stream because columns differ.
- Each tab has its own structure columns, totals, and save path.
- Teachers only see students in rooms they are assigned to (existing rule) **and** the stream tab.
- Header summary: `Arts 24 · Science 18 · Unassigned 2` with a link to assign.

### B2. School-Wide Grade Import

- Add `Stream` to the scope selectors when enforcement is on (`All streams` / `Arts` /
  `Science`), next to Class group and Subject.
- Template fetch passes the stream (new query param `stream`).
- Subject templates are generated **per stream**: roster filtered to the stream, columns from that
  stream's structure.
- ZIP bundle names: `<Class>/<Term>/<Assessment>/<Subject> - Arts.xlsx` and `... - Science.xlsx`.
- Manifest records `stream` per file.
- The simple template adds an optional **Stream** recognition column when enforcement is on.
- Upload resolution:
  - Resolve the student first (ID is unique; name may be ambiguous).
  - The student's server-side stream is authoritative. If the file has a Stream column,
    every row must match it; otherwise `STREAM_MISMATCH`.
  - If the name is ambiguous and a Stream cell is present, use it to disambiguate; if it is
    missing, error `STREAM_AMBIGUOUS`.
  - A row whose student is in the other stream is an error, never silently dropped.
- Row-level validation uses that stream's columns; cross-stream columns are `UNKNOWN_GRADE_COLUMN`.

### B3. Gradebook downloads / exports

- One sheet per stream, or one file per stream when the export is a single table.
- Sheet names: `Arts`, `Science` (and `Default` only if unassigned students are allowed).
- Each sheet has that stream's headers and only that stream's students.
- Include the stream in file names and in a small "Legend" sheet.

### B4. Other roster consumers

Filter or tab by stream in: attendance (optional), report cards, grade sheets, promotion
statement, online exams, parent/student grade views. The stream must never change a student's
identity or class membership; it only changes which columns/rosters are used.

---

## 7. Part C - Grade calculation, review and reporting

- **Every write path validates the column against the student's stream structure** - not only the
  import UI. `upsertComponentGradeEntry` and `bulkUpsertComponentGrades` must reject a
  `structureColumnId` that is not active for that student's stream (`COLUMN_NOT_IN_STREAM`).
- `computeAssessmentTotal(scores, columns)` must receive the student's resolved columns.
- Every call site that currently resolves one school structure per assessment must resolve per
  student (or per stream group):
  - `services/academic/src/services/examService.ts`
  - `services/academic/src/services/gradesImportService.ts`
  - `services/academic/src/services/academicService.ts`
  - `services/academic/src/services/onlineExamService.ts`
  - `services/academic/src/lib/onlineExamGradebook.ts`
  - `src/features/gradebook/components/GradebookAssessmentSheet.tsx`
  - `src/features/gradesheets/assembleGradeSheet.ts`
  - `src/pages/School/StudentGrades.tsx`
- Grade Review batches: show stream tabs; a batch may contain both streams but each row is
  validated against its own student's structure.
- Promotion / annual summaries: compute per student with their stream columns. A student who
  changes stream mid-year is a migration decision: keep historical entries and resolve by the
  stream on the entry's assessment date if available; otherwise require an admin confirmation
  before changing a student's stream after grades exist.
- Report cards: use the student's stream structure and label the stream on the printout only if
  the school wants it.

---

## 8. Part D - Settings UI (Grading tab)

Add a card above/below the existing Gradebook Structure editor:

**"Arts & Science streams"**

1. Toggle: `Enable Arts/Science streams` (with preflight from A4).
2. When enabled, segmented tabs:
   - `Default` (all students without a stream override)
   - `Arts`
   - `Science`
3. Each tab reuses the existing structure editor: add/remove/reorder columns, code, label,
   weight %, max score, component type, active toggle. Each tab keeps its own dirty state; switching
   tabs with unsaved changes asks to keep editing, discard, or cancel. One Save writes all tracks.
4. Per-tab actions: `Copy from Default`, `Copy from the other stream`, `Reset to Default`.
5. Live summary: active columns, total weight, duplicate codes/labels, and a preview of the
   generated gradebook header.
6. Warnings:
   - total weight ≠ 100 (warning, not block; existing behavior may allow it);
   - duplicate column IDs across tracks;
   - a track column removed while grade entries exist (with affected count);
   - enforcement on but a stream has no students.
7. Save is explicit (`Save structures`) and shows a diff summary before writing.
8. A "Students by stream" mini-table with counts and an `Assign missing` link.

The existing Grading tab stays backward compatible: with enforcement off it looks exactly as it
does today.

---

## 9. Part E - Migration and backfill

1. Add nullable columns and defaults (`stream`, `streamEnforcement=false`, `Classroom.stream=null`).
   No behavior change.
2. Backfill: no automatic stream guessing. Provide a CSV/import + bulk assign tool.
3. On first enable:
   - Copy default structure to `tracks.ARTS` and `tracks.SCIENCE` with identical IDs.
   - Do not touch `GradeEntry`.
   - Recompute nothing.
4. If a school later disables streams, keep the data and fall back to `default`; do not delete
   track structures or student streams.
5. Rollback is turning the toggle off; structures remain stored.

---

## 10. Part F - Validation and error catalog

| Code | Where | Meaning |
| :--- | :--- | :--- |
| `STREAM_REQUIRED` | student save/import | Enforcement on and stream missing |
| `STREAM_INVALID` | student save/import | Not `ARTS`/`SCIENCE` |
| `STREAM_NOT_FOR_ROLE` | student save | Non-student has a stream |
| `STREAM_MISMATCH` | grade import | Row student is not in the declared stream |
| `STREAM_AMBIGUOUS` | grade import | No Stream column and student matches multiple streams |
| `STREAM_STRUCTURE_MISSING` | gradebook/import | No structure for that stream and no default |
| `STREAM_UNASSIGNED_STUDENT` | gradebook | Student has no stream while enforcement is on |
| `CLASSROOM_STREAM_MISMATCH` | classroom membership | Student stream differs from room stream |
| `DUPLICATE_COLUMN_ID` | settings | Same column ID in two tracks with different meaning |
| `COLUMN_ID_SEMANTICS_CONFLICT` | settings | Shared column ID has different code/label/weight/max/type |
| `COLUMN_NOT_IN_STREAM` | grade save/import | Column is not active in the student's stream structure |
| `STREAM_CHANGE_HAS_GRADES` | student update | Changing stream would orphan existing entries; confirmation required |
| `SYNC_DISABLED_WITH_STREAMS` | settings | Structure sync is not available while streams are enforced |
| `COLUMN_IN_USE` | settings | Removing a column that has grade entries |
| `CONFIG_INVALID` | settings/academic | Malformed gradebook JSON |
| `CONFIG_VERSION_UNKNOWN` | settings/academic | Unknown version; fall back safely |

Rules:

- Server is authoritative for the student's stream; never trust the uploaded Stream cell alone.
- Every rejection names the file, row, student, stream, and column.
- No row or student is silently dropped: if a row is excluded, it is counted and explained.

---

## 11. Part G - UI / UX specification

### Gradebook
- Stream tabs with counts; the active tab is reflected in the URL (`?stream=ARTS`) so refresh keeps it.
- Empty state: "No Arts students in this class" with a link to assign.
- Unassigned banner only for admins/registrars; teachers see "Ask the office to assign a stream".
- Never render two structures in one table row.

### School-Wide Grade Import
- Stream selector appears only when enforcement is on.
- "All streams" downloads a ZIP; a single stream can download one workbook per subject.
- Upload errors are grouped by file and stream.
- Review shows a stream chip per row/group; editing cannot change the stream.

### Settings
- Clear explanation of precedence: "A custom assessment structure overrides the stream structure."
- Copy buttons prevent admins from retyping a structure.
- Show a warning before removing columns with grades.
- Save confirmation summarizes: `Arts: 6 columns, Science: 5 columns, Default: 5 columns`.

### Students
- Stream badge and filter; bulk assign with a confirmation count.
- Import preview shows per-stream counts and unassigned rows.

---

## 12. Part H - Tests

| Test | Coverage |
| :--- | :--- |
| `tests/gradebook-config-streams.test.ts` | Legacy array, `{categories}`, v2 object, invalid JSON, missing tracks, duplicate IDs; SPA and academic normalizers produce identical output |
| `tests/student-stream.test.ts` | Validation, enforcement, bulk assignment, import parsing |
| `tests/gradebook-stream-resolution.test.ts` | Precedence matrix (custom assessment > track > default > built-in), unassigned student, no track |
| `tests/grades-import-stream.test.ts` | Roster filtered by stream, template headers per stream, Stream column required/optional, `STREAM_MISMATCH`, cross-stream column rejected, ZIP manifest |
| `tests/gradebook-download-stream.test.ts` | One sheet/file per stream, headers and names correct |
| `tests/assessment-structure.test.ts` (extend) | Existing structure parsing unchanged |
| `tests/spa/route-matrix.test.ts` | No new route or nav drift |
| Identity/API role tests | Registrar can assign; teacher cannot; VPI/admin can view all; parent sees own child |
| Manual QA | Two streams with different columns; mixed class; import each stream; report card totals; toggle off/on; legacy school unaffected |

Commands: `npm run test:gradebook`, `npm run test:grades-import`, `npm run lint`,
`npm run build`, `npm run inventory:check`, `npm run i18n:check`.

---

## 13. Part I - Rollout order

1. Schema fields + constants + normalizer (no behavior change).
2. Student stream CRUD/import/bulk assign + badges.
3. Settings stream structures + preflight + copy tools.
4. Resolution precedence in academic service + SPA.
5. Gradebook tabs/downloads.
6. School-Wide Grade Import templates, ZIP, Stream column, validation.
7. Grade review, report cards, online exams, totals.
8. Tests, docs, QA, enable-by-toggle.

Phases 1-4 are safe to ship with enforcement off. Phase 5+ must be behind the toggle.

---

## 14. Part J - Risks and open questions

| Risk / question | Recommendation |
| :--- | :--- |
| Two normalizer copies drift | Add a parity test and keep one fixture file; consider moving the schema to a shared module |
| Removing a column orphans grade entries | Archive, never delete; show affected count; offer a mapping tool |
| Mixed class with different structures | Per-stream tabs; never merge headers |
| Student changes stream after grades exist | Require admin confirmation; keep entries and resolve historically |
| Structure weight sums differ per stream | Warn, do not silently normalize weights |
| Assessment custom structure vs stream structure | Explicit precedence: custom assessment wins |
| Track structure has no column with a given ID | Existing grades stay readable but excluded from totals; show a warning |
| Unassigned students when enforcement turns on | Block their grading with a clear callout; provide bulk assign |
| Teacher assigned to both streams | Tabs; no teacher stream field needed |
| Report cards / transcripts for mixed cohorts | Per-student structure; label stream only if configured |
| Classrooms shared by both streams | Allowed; `Classroom.stream = null` means mixed |

---

## 15. Acceptance criteria

- [ ] A school with enforcement off behaves exactly as today.
- [ ] School Admin can enable streams and assign every student to Arts or Science.
- [ ] Arts and Science can have different Gradebook Structures, with a default fallback.
- [ ] A Gradebook view/export for Arts contains only Arts students and Arts columns.
- [ ] A School-Wide Grade Import template for Science contains only Science students and Science columns.
- [ ] A mixed class shows separate stream tabs, never one merged column set.
- [ ] Cross-stream import rows are rejected with file/row/student details.
- [ ] Existing `GradeEntry` rows are never deleted or silently re-attributed.
- [ ] Legacy `gradebookConfig` arrays still parse and render identically.
- [ ] Settings saves are validated, previewed, and confirmed.
- [ ] Tests in §12 pass; build and inventory check pass.

---

## 16. Plan verification (grounded in code)

| Assumption | Evidence | Result |
| :--- | :--- | :--- |
| No student stream field exists | `model User` in identity schema has `department` (staff) but no stream | ✅ |
| Gradebook config is a JSON string on School | `School.gradebookConfig`, read by `getSchoolGradebookConfig` | ✅ |
| Two normalizers exist | `src/lib/gradebookConfig.ts`, `services/academic/src/lib/assessmentStructure.ts` | ✅ |
| Resolution is centralized | `resolveEffectiveAssessmentStructure` in academic lib | ✅ |
| Many consumers exist | `rg resolveEffectiveAssessmentStructure|computeAssessmentTotal` found gradebook, import, exams, academic service, gradesheets | ✅ |
| Import roster comes from classroom members + identity users | `gradesImportService.resolveSubjectScope` | ✅ |
| Student bulk import exists | `services/identity/src/services/bulkImportService.ts` | ✅ |
| Settings structure editor exists | `GradingSettingsTab.tsx` | ✅ |

### Issues found while checking this plan

1. Two independent gradebook-config parsers must be kept in sync - otherwise Arts/Science structures would differ between the SPA and the server.
2. Structure resolution is not centralized at the individual-student level; several services resolve one structure per assessment.
3. Removing/renaming a structure column can orphan existing `GradeEntry` rows - archive/mapping rules are required.
4. Grade import currently resolves a roster without a stream filter, so a mixed roster would leak students across streams.
5. The simple grade template has no Stream column - an inference rule and an explicit column are both needed.

---

## 17. Deep-check findings (revision 2)

A second pass against the code found these gaps. Each one is added to the implementation scope.

| # | Finding | Why it matters | Required fix |
| :--- | :--- | :--- | :--- |
| 1 | `src/pages/School/StudentGrades.tsx` does `JSON.parse(school.gradebookConfig)` directly | The new v2 object would be treated as a column array and break the student grade view | Use the shared normalizer |
| 2 | `src/features/settings/Page.tsx` also parses `gradebookConfig` directly | Settings would lose `tracks` when loading | Use the shared normalizer |
| 3 | `GradingSettingsTab.tsx` saves `JSON.stringify(gradebookColumns)` | Saving from the UI would erase Arts/Science tracks | Use the v2 serializer |
| 4 | `syncGradebookStructureTemplate` writes one structure into every assessment | A single cached structure cannot represent two streams | Disable sync (with an explanation) when enforcement is on, or make it stream-aware; never silently write the default |
| 5 | `Classroom` membership is managed in the classroom service | Enforcing `Classroom.stream` requires identity stream data at add/import time | Validate in the caller (registrar/enrollment/bulk member add) or add an internal identity lookup; cover direct API calls |
| 6 | `GradeEntry` has no stream snapshot | Changing a student's stream can make historical entries hard to interpret | Add nullable `GradeEntry.stream`, set at write, never rewritten by a student stream change (optional but recommended) |
| 7 | Changing a student's stream after grades exist | Old columns may not exist in the new stream | Require confirmation, list affected columns/entries, keep history, and offer the shared-ID fork tool |
| 8 | Unassigned students when enforcement turns on | Blocking the whole gradebook is too harsh | Show a separate "Needs stream" tab with rows locked and an assign action for permitted roles; do not mix them into Arts/Science |
| 9 | Mixed-class gradebook state | One `structureColumns` array cannot serve two streams | Per-stream table state (columns, rows, dirty cells, totals), with an unsaved-changes guard |
| 10 | Structure resolution per student is expensive | N students × M assessments | Resolve once per `(stream, assessment)` and cache for the request |
| 11 | Parent/student portal | A parent can have children in different streams | Resolve per child; never reuse the first child's structure |
| 12 | Online exams | Exam question components may reference a column missing from one stream | Map by column ID/code against the student's stream; block or warn on unmapped scores |
| 13 | Audit and traceability | Stream changes and structure edits are high-impact | Audit student stream changes, structure saves, forks, and enforcement toggles |
| 14 | i18n | New tabs, badges, warnings and errors | Add keys to `en` and every complete locale; run `i18n:check` |
| 15 | Legacy parity | The most important guarantee is that nothing changes when streams are off | Golden test: for a fixture school, resolved columns and totals are byte-identical with enforcement off |
| 16 | API surface | The stream filter must not be trusted from the client | `stream` query is validated against the school's enabled streams and, for teachers, against assigned room access |
| 17 | Assessment custom structure | A component override currently applies to everyone | Document and warn that a custom assessment structure overrides stream structures; consider per-stream overrides later |
| 18 | Uniqueness of column IDs | `ensureUniqueStructureColumnIds` only guarantees uniqueness within one structure | Add a cross-stream uniqueness/semantic-fingerprint check |

### Additional open questions

1. Should `Classroom.stream` be mandatory when enforcement is on, or can mixed classes remain the default?
2. Should a student's stream be changeable after grade entries exist, or only by an admin with a migration report?
3. Should `GradeEntry.stream` be added now or in a later hardening phase?
4. Should a custom assessment structure be allowed to override stream structures, or should streams win?
