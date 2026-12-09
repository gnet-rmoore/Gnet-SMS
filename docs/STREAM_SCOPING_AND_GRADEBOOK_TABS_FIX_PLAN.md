# Stream Scoping & Gradebook Tabs — Comprehensive Implementation Plan

> **Status:** Proposed · **Date:** 2026-12-09
> **Scope:** Teacher/admin Gradebook stream tabs, subject-level Arts/Science eligibility, class-level stream policy, and every roster/column surface that depends on them.
> **Companions:** `docs/ARTS_SCIENCE_STREAMS_AND_GRADEBOOK_PLAN.md`, `docs/EXAM_SCHEDULING_AND_EXAM_MODE_INTEGRATION_PLAN.md`, `docs/CURRICULUM_CLASSROOMS_PLAN.md`, `docs/CLASS_ORGANIZATION_MODELS_PLAN.md`
> **Owners:** Academic service · SPA · Product (policy decisions in §14)

---

## 0. Executive summary

Two product rules are currently wrong or incomplete:

1. **The gradebook shows an "All" tab even when the school has streams enabled.** It is a read-only union table that mixes both structures and is the default tab in mixed classes, so teachers land on a table they cannot edit. The requirement is: when streams are enabled, show **Arts** and **Science** only.
2. **Subject stream eligibility is a single global flag (`Subject.streamScope`) that almost nothing reads.** It is only applied when filtering the School-Wide Grade Import roster, it ignores the class's own stream configuration, and the teacher gradebook, exams, seating, report cards and classroom assignment never use it. Worse, when it *is* applied, any class that does not use streams loses the subject entirely: every unassigned student fails `student.stream === subjectScope`. A school cannot express "Physics is Science for Grade 10 but Arts for Grade 11", and a mixed class is filtered as if it were stream-enforced.

   **The real rule belongs to the class-subject assignment**: the subject's scope is only a default/label, and the effective scope is decided (and stored) when subjects are assigned to classes in **Quick Assign Subjects**. A class with no stream keeps access to every subject unless an administrator explicitly narrows it.

The plan below fixes both, defines one shared resolution rule, and closes the downstream surfaces where the same bug would reappear (roster, templates, grade writes, exams, seating, cards, report cards, timetable, admission).

---

## 1. Current state (verified in code)

### 1.1 Gradebook tabs

| Where | Behavior |
| :--- | :--- |
| `src/features/gradebook/components/GradebookAssessmentSheet.tsx` 152–205 | Tabs are `ALL | ARTS | SCIENCE | NEEDS_STREAM`. `ALL` is always rendered; Arts/Science are hidden when their count is 0 (`:511`). Default is a single populated stream, otherwise `ALL` (`:168–174`). `ALL` is forced read-only (`:175`, `:561–568`). |
| same 186–205 | Tab columns come from `assessment.streamStructures`, per-row columns from `columnsForStudentRow`. |
| same 207–215 | Weight KPI has an `ALL` special case. |
| `src/features/gradebook/Page.tsx` | `?stream=` URL state, per-row entries, submit excludes `needsStream` rows. |
| `services/academic/src/services/examService.ts` `getAssessmentGrades` | Returns every classroom member with `stream`, `needsStream`, `structureColumnIds`, plus union `gradebookStructure` and per-stream `streamStructures`. No subject-eligibility filter. |

### 1.2 Subject stream scope

| Where | Behavior |
| :--- | :--- |
| `Subject.streamScope` (`services/academic/prisma/schema.prisma` 758–773) | One global value `ALL | ARTS | SCIENCE`, default `ALL`. |
| `academicService.createSubject/updateSubject` 555–614 | Persist/validate it. |
| `src/features/curriculum/components/SubjectModal.tsx` / `EditSubjectModal.tsx` | A single "Available to" control (All / Arts / Science). |
| `services/academic/src/services/gradesImportService.ts` 284, 307–308 | **The only consumer:** filters the import roster when `School.streamEnforcement` is true, regardless of the class's own stream state. |
| `SubjectOffering` (schema 863–878) | Subject × grade level, no stream scope. |
| `Classroom.stream` (classroom schema) | `ARTS | SCIENCE | null`; null means mixed. There is **no per-class "enforcement" setting**. |
| `src/lib/studentStreams.ts` | `isSubjectAvailableToStream(scope, stream)`; no class/grade awareness. |

### 1.3 Where streams are otherwise consumed

Classroom membership checks, gradebook stream tabs, grade import templates/validation, exam scheduling proctor rules, online sitting windows, seating/admit cards, gradesheets, report cards, parent portal, admission notes. None of these read subject scope except the import roster filter above.

---

## 2. Findings

Severity: **P0** wrong/unsafe now, **P1** required rule missing or data-integrity risk, **P2** UX/future bug.

### 2.1 Gradebook tabs

| ID | Sev | Finding |
| :-- | :-- | :--- |
| **T1** | P0 | `ALL` is always shown and is the default for mixed classes, but it is read-only — teachers cannot grade until they notice the tabs. |
| **T2** | P1 | A stream tab disappears when it has no students (`:511`), so "only Arts and Science" is not even true today and the tab set changes as students are assigned. |
| **T3** | P1 | Unassigned students live only in `NEEDS_STREAM`; removing `ALL` without a home for them would hide them entirely. |
| **T4** | P2 | Weight KPI and totals carry `ALL`-specific branches that become dead once `ALL` is removed. |
| **T5** | P2 | Legacy `?stream=ALL` URLs are not normalized. |
| **T6** | P1 | The tab counts include every roster member even when the subject is stream-scoped; a Science-only subject can show Science students in a class that cannot take it. |

### 2.2 Subject scope

| ID | Sev | Finding |
| :-- | :-- | :--- |
| **S1** | P0 | `Subject.streamScope` is applied only to grade-import rosters. Gradebook `getAssessmentGrades`, exam audience, online start, seating, cards and report cards ignore it. |
| **S2** | P0 | The import filter ignores the class: a mixed class (`Classroom.stream = null`) is still filtered as if every student were stream-enforced. |
| **S3** | P1 | There is no grade-level or class-level override, so "Science for Grade 10, Arts for Grade 11" is impossible. `SubjectOffering` already models subject × grade level and has no scope field. |
| **S4** | P1 | There is no per-class stream policy. `Classroom.stream = null` conflates "mixed class" with "this class does not use streams". |
| **S5** | P1 | Assigning a subject to a class group (curriculum or classroom) never checks scope: a Science-only subject can be given to an Arts-only class. |
| **S6** | P1 | Unassigned students in a scoped subject: the import roster drops them; there is no "needs stream" queue for subject eligibility. |
| **S11** | P0 | **A global subject scope silently removes the subject from classes that do not use streams.** With `School.streamEnforcement` on, every unassigned student is excluded from an `ARTS`/`SCIENCE` subject even when the whole class has no streams. |
| **S12** | P1 | **Quick Assign Subjects creates the subject rooms but captures no scope**: the moment a subject is attached to a class is exactly when its stream applicability should be decided, and it is not part of that payload (`handleWizardSubmit`, `src/features/classrooms/Page.tsx` 134–233). |
| **S13** | P1 | The subject editor's global control invites the dangerous interpretation in S11: there is no indication that it is a default rather than a filter. |
| **S7** | P1 | Three copies of the stream helpers exist (SPA `src/lib/studentStreams.ts`, Identity, Academic). Scope rules will drift the same way the gradebook normalizers did. |
| **S8** | P2 | Changing a student's stream does not re-evaluate their subject enrollments or gradebook columns. |
| **S9** | P2 | Bulk student import accepts any stream even when the target class is single-stream. |
| **S10** | P2 | Display-only consumers (subject lists, report cards, timetable subject suggestions) do not annotate scope, so staff cannot see why a student is absent from a roster. |

---

## 3. Product semantics

### 3.1 Decisions to encode

1. **Streams are a school capability, but a class decides whether they apply.**
   - `School.streamEnforcement = false`: no stream UI or filtering anywhere (legacy behavior).
   - `School.streamEnforcement = true`: a class may be:
     - **single-stream** (`Classroom.stream = ARTS | SCIENCE`): every member must be in that stream (membership already validates when `stream` is set);
     - **mixed** (`stream = null`): students may have different streams;
     - **stream-ignored** (new `Classroom.streamPolicy = OFF`): the class runs without stream rules even though the school enables streams.
2. **The subject's scope is a default, not a filter.**
   - `Subject.streamScope` only **labels** the subject and **seeds** the Quick Assign control.
   - The effective rule is stored per class-subject assignment (`SubjectClassStreamScope`), created or updated in **Quick Assign Subjects**.
   - **No stored assignment means `ALL`**: every class that already uses the subject keeps access. This is the fix for "setting it on the subject removed it from classes that don't use streams".
3. **Quick Assign decides scope at assignment time**, seeded from context:
   - class with no stream → `All` (never lose access by default);
   - single-stream class → that class's stream;
   - mixed class → the subject default, marked "needs review" when it disagrees with the class stream;
   - the user can always choose `All`, `Arts`, `Science` or "use class stream" per row, or in bulk.
4. **Scope is evaluated per student**, only when an explicit assignment applies:
   - school streams off or class policy `OFF` → scope ignored (`ALL`);
   - student has no stream → not eligible for `ARTS`/`SCIENCE` assignments, but appears in the "needs stream" queue rather than being silently dropped;
   - `ALL` assignment → eligible regardless.
5. **Gradebook tabs**: when `School.streamEnforcement` is on and the class policy is not `OFF`, render exactly **Arts** and **Science** (both always visible, with empty states). `Needs stream` becomes a banner/queue, not a tab. `All` is removed. When streams are off, the single legacy table is shown (no tabs).
6. **The class's subject scope is visible in the gradebook**, e.g. "Physics · Science only" so a teacher understands why the Arts table is empty.
7. **Warnings are explainable and overridable only where the school allows it.** Subject eligibility is a hard filter for grade writes by default; assigning a mismatched student is an explicit, audited action.

### 3.2 Scope functions (the one source of truth)

Two pure functions, one for what is enforced and one for what the UI should suggest:

```
resolveAssignedSubjectScope({
  assignmentScope,      // ALL | ARTS | SCIENCE | undefined (no stored record)
  classroomStream,      // ARTS | SCIENCE | null
  classroomPolicy,      // INHERIT | ON | OFF
  schoolEnforcement,    // boolean
}) -> {
  scope: ALL | ARTS | SCIENCE,
  applies: boolean,           // false when no record / school off / class OFF
  allowedStreams: "BOTH" | "ARTS" | "SCIENCE",
  reason: NO_ASSIGNMENT | STREAMS_OFF | CLASS_OPTED_OUT | ASSIGNED | CLASS_STREAM_MISMATCH
}

suggestAssignmentScope({
  subjectDefault,       // ALL | ARTS | SCIENCE
  offeringScope?,       // INHERIT | ALL | ARTS | SCIENCE (optional grade seed)
  classroomStream,      // ARTS | SCIENCE | null
}) -> { scope: ALL | ARTS | SCIENCE, needsReview: boolean }
```

Rules:
- `assignmentScope` undefined → `scope: ALL, applies: false` (access preserved, never filtered by the subject default).
- `schoolEnforcement = false` or `classroomPolicy = OFF` → `applies: false`, `ALL`.
- Single-stream class + contradicting assignment → `CLASS_STREAM_MISMATCH` (blocked in Quick Assign until changed, warned in read surfaces).
- A student with no stream in an applying `ARTS`/`SCIENCE` assignment → `NEEDS_STREAM`, never guessed.
- `suggestAssignmentScope` never filters; it only preselects.

Both functions are pure and shared. They should live in one workspace module consumed by the SPA and all services (see S7).

---

## 4. Target model

### 4.1 Gradebook

- Tab set: streams off → legacy single table; streams on and class policy not `OFF` → `Arts` and `Science` only.
- Both tabs always render. Empty state: "No Arts students in this class for this subject" with the scope reason and an assign link for permitted roles.
- Default tab: `?stream=` if valid → the class stream → the stream with students → Arts.
- `Needs stream` banner above the tabs (count + "Assign stream" for admins/registrars, "Ask the office" for teachers) with the student list. Those students are not shown in either table until assigned.
- Per-tab columns, totals and save paths stay as implemented.
- Header shows `Subject · scope badge · class stream/policy` and counts.
- Submit includes every eligible student across both tabs exactly once.

### 4.2 Quick Assign Subjects (primary decision point)

`src/features/classrooms/components/ClassroomWizardModal.tsx` + `handleWizardSubmit` (`src/features/classrooms/Page.tsx` 134–233).

Both modes (`SUBJECT_TO_CLASSES`, `CLASS_TO_SUBJECTS`) gain a **Stream** column per class-subject pair:

- Shows the class's stream (`Arts`, `Science`, `Mixed`, or `No streams`) and a scope select: **Use default (X)** / **All students** / **Arts** / **Science** / **Use class stream**.
- Preselected with `suggestAssignmentScope`:
  - any class without a single stream (mixed **or** no streams) → **All** (never silently lose access), with a "needs review" chip when the subject default is not All;
  - single-stream class → **that stream**.
- Inline warning when the class is single-stream and the chosen scope is the other stream: "Physics is Science; Grade 10-A is Arts." Saving requires choosing `All` or the class stream.
- Bulk actions: "Set selected to All / Arts / Science" and "Use each class's stream".
- A summary before submit: "3 classes · 2 Arts · 1 Science · 0 mixed · 1 needs review".
- The created subject rooms carry the chosen scope. Classes that do not use streams are written as `ALL` unless the admin deliberately changes them.

Server: after the subject rooms are created, the SPA calls one batch endpoint with `[{ classroomId, subjectId, scope, source: "QUICK_ASSIGN" }]`; Academic upserts `SubjectClassStreamScope` and audits the change. If the batch fails, the subject rooms still exist but the scope stays unset (= ALL, safe) and the UI reports it.

### 4.3 Curriculum → Subjects (defaults and visibility)

The subject editor keeps a single **Default availability** control (`All / Arts / Science`) with explicit copy: *"This labels the subject and pre-fills Quick Assign. It does not remove the subject from any class."*

It also gains a read-only **Where it is used** matrix: subject × class with the stored assignment scope and eligible counts, plus a link to Quick Assign. Editing the default never changes existing assignments (an explicit "Apply to N classes" action is required, with a preview).

### 4.4 Class policy UI

Classroom create/edit gets:

- `Stream` (existing: Mixed / Arts / Science) with a hint that mixed means per-student streams.
- `Stream rules` (`Inherit` / `On` / `Off`) only when the school enables streams.
  - `Off` also disables the membership stream check for this class (`claimStudentSeat`) and any subject scope inside it.
  - `On` requires every member to have a stream.
- A warning when switching a class with members or gradebook entries to a different stream/policy, with the affected counts.

### 4.5 Shared module

Move the stream primitives to a workspace package (or one shared directory imported by SPA + services) so there is exactly one implementation of:

- `normalizeStudentStream`, `STUDENT_STREAMS`
- `resolveEffectiveSubjectStreamScope`
- `isSubjectAvailableToStream`
- `resolveGradebookStream`
- `streamLabel`

If a package is too heavy for the build, generate the service copies from the SPA file in a test that asserts byte-level parity (the same pattern already used for the gradebook normalizers).

---

## 5. Data model changes (additive)

`services/academic/prisma/schema.prisma`:

```prisma
model Subject {
  // ...existing...
  /// DEFAULT label + Quick Assign seed: ALL | ARTS | SCIENCE
  /// NOT an enforcement filter - classes keep access until an assignment says otherwise.
  streamScope String @default("ALL")
  classScopes  SubjectClassStreamScope[]
}

model SubjectOffering {
  // ...existing...
  /// Optional Quick Assign seed by grade level: INHERIT | ALL | ARTS | SCIENCE
  streamScope String @default("INHERIT")
}

/// The effective per-class rule, written by Quick Assign (or the Curriculum matrix).
/// No row = ALL: access is preserved, never filtered by the subject default.
model SubjectClassStreamScope {
  id          String   @id @default(uuid())
  schoolId    String
  subjectId   String
  /// Subject room id when it exists, otherwise the class group id.
  classroomId String
  /// ALL | ARTS | SCIENCE (explicit - no INHERIT: absence is the inherit state)
  streamScope String   @default("ALL")
  /// QUICK_ASSIGN | CURRICULUM | MIGRATION
  source      String   @default("QUICK_ASSIGN")
  createdById String?
  updatedById String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  subject     Subject  @relation(fields: [subjectId], references: [id], onDelete: Cascade)

  @@unique([subjectId, classroomId])
  @@index([schoolId, classroomId])
  @@schema("academic")
}
```

`services/classroom/prisma/schema.prisma`:

```prisma
model Classroom {
  // ...existing stream String?...
  /// INHERIT | ON | OFF - whether stream rules apply in this class.
  streamPolicy String @default("INHERIT")
}
```

Manual idempotent SQL for both services (`prisma/manual/2026-12-09_stream_scope_overrides.sql`, `..._classroom_stream_policy.sql`).

Root mirror `prisma/schema.prisma` updated for the SPA build only.

**Backfill:** no assignment rows are created, so behavior is unchanged until a school configures something. `SubjectOffering.streamScope` gets `INHERIT` and `Classroom.streamPolicy` gets `INHERIT`. No grade rows are touched.

**Resolution order** for a student in a subject room: exact `SubjectClassStreamScope(subjectId, subjectRoomId)` → parent class group `(subjectId, classGroupId)` → no row = `ALL`.

---

## 6. API changes

| Method | Path | Purpose |
| :--- | :--- | :--- |
| GET | `/api/schools/:schoolId/subjects/:subjectId/stream-scope` | Subject default + offering seeds + stored class assignments + effective matrix |
| PUT | `/api/schools/:schoolId/subjects/:subjectId/stream-scope` | Update the default and/or the assignment matrix (explicit "apply to existing classes" flag) |
| PUT | `/api/schools/:schoolId/subject-class-scopes` | **Batch upsert from Quick Assign**: `[{ classroomId, subjectId, scope }]`, audited |
| GET | `/api/schools/:schoolId/stream-scope/summary` | Counts per subject/stream for the Settings card |
| PATCH | `/api/classrooms/:id` (classroom service) | Accept `streamPolicy` |
| GET | `/api/schools/:schoolId/gradebook/assessment-grades` | Add `subjectStreamScope`, `classStream`, `classStreamPolicy`, `effectiveScope` to the payload |
| GET | `/api/schools/:schoolId/subjects` | Return `streamScope` (already full row) and offering scopes |
| POST | `/api/schools/:schoolId/gradebook/import/template` | Already accepts `stream`; also validate the effective scope per class |
| POST | `/api/exams/:id/schedule` | New conflict `SUBJECT_STREAM_MISMATCH` when the sitting's class cannot take the exam subject |
| POST | `/api/exam-schedules/:id/seats/*` | Skip/flag ineligible students instead of seating them |

All endpoints keep tenant scoping and role gates (`SCHOOL_ADMIN/PRINCIPAL/VPI` for scope writes, Registrar read where relevant).

---

## 7. Cross-feature integration (where the same bug would reappear)

| Surface | Required behavior |
| :--- | :--- |
| Gradebook roster (`getAssessmentGrades`) | Filter ineligible students; keep unassigned in the needs-stream queue; add scope metadata. |
| Grade import template/validation | Use the effective scope, not the global subject default; mixed/off classes are not filtered. |
| Grade writes (`upsertComponentGradeEntry`, bulk) | Reject a student not eligible for the assessment's subject (`SUBJECT_STREAM_MISMATCH`) unless an audited override. |
| Online exam start | Same eligibility check before creating an attempt. |
| Exam scheduling | Warn/block when an exam's subject is scoped away from the sitting's class stream. |
| Seating & admit cards | Only seat eligible students; list ineligible ones with a reason. |
| Report cards & gradesheets | Show subject rows only for eligible students; annotate the scope in admin previews. |
| Quick Assign (`handleWizardSubmit`) | Capture the per-class scope in the same server round-trip as the subject room creation; warn on single-stream conflicts; write `ALL` for classes without streams. |
| Student stream change | Warn with affected subjects/enrollments; re-resolve the gradebook on next open; audited. |
| Bulk student import | Reject a stream that contradicts the target class stream (`CLASSROOM_STREAM_MISMATCH`). |
| Timetable subject suggestions | Rank only eligible subjects for the class. |
| Admission | Stream carried as today; validate against the chosen class at enrollment. |

---

## 8. Validation and error catalog

```
SUBJECT_STREAM_SCOPE_INVALID       scope is not ALL|ARTS|SCIENCE (INHERIT only allowed on seeds)
SUBJECT_STREAM_CONFLICT           class stream contradicts the resolved subject scope
SUBJECT_NOT_ELIGIBLE              student is not eligible for this subject
SUBJECT_STREAM_MISMATCH           grade/exam write for an ineligible student
SUBJECT_SCOPE_EMPTY               resolved scope excludes every student
CLASS_STREAM_POLICY_INVALID       policy is not INHERIT|ON|OFF
CLASS_STREAM_MISMATCH            member stream differs from the class stream (existing)
STREAM_UNASSIGNED_STUDENT          student has no stream but the context requires one
STREAM_SCOPE_OVERRIDE_DENIED       actor cannot change the class/offering scope
```

Every response names the subject, class, stream and (for row errors) the student, and never drops a row silently.

---

## 9. Migration and rollout

1. **Schema only** (no assignment rows, `streamPolicy = INHERIT`): no behavior change.
2. **Shared resolver + tests**; replace the SPA and import copies. No UI change.
3. **Gradebook tabs** (remove `ALL`, add needs-stream banner, empty states) behind the existing `School.streamEnforcement` flag.
4. **Quick Assign scope column** (primary) + Curriculum visibility matrix and class policy UI behind a `School.streamScoping` flag (new, default off) so schools opt in.
5. **Enforcement surfaces one at a time**: gradebook roster → import → grade writes → exams/online → seating → report cards.
6. Rollback: turn the flag off; all data (scopes/policies) stays stored and is ignored.

---

## 10. Test plan

### Pure unit tests
- `tests/stream-scope-resolution.test.ts`:
  - **no assignment → ALL / not applied**, even when the subject default is `SCIENCE` (the regression that motivated this plan);
  - explicit `ARTS`/`SCIENCE` assignment applies; `ALL` never filters;
  - school streams off and class policy `OFF` disable it;
  - single-stream class mismatch; unassigned student; invalid values;
  - `suggestAssignmentScope` seeds (no-stream class → ALL, single stream → stream, mixed → default + needs review).
- Extend `tests/gradebook-streams.test.ts` for the shared resolver parity across SPA/identity/academic copies.

### SPA component tests
- Gradebook tabs: streams on → exactly Arts + Science; empty stream still renders; needs-stream banner; default tab order; legacy `?stream=ALL` normalizes; streams off → no tabs.
- Quick Assign: scope column seeds and bulk actions, conflict warning on a single-stream class, payload shape.
- Curriculum subject editor: default changes never touch stored assignments unless "apply" is confirmed.

### Service/API tests
- Gradebook payload filters ineligible rows and reports scope metadata.
- Grade import template excludes ineligible students only for an explicitly scoped subject; mixed and no-stream classes unaffected.
- Grade write rejects an ineligible student; override path audited.
- Exam schedule flags `SUBJECT_STREAM_MISMATCH`.
- Seating skips ineligible students with a reason.
- Batch Quick Assign scope upsert is atomic, audited, and tenant-scoped.
- Cross-tenant subject/class IDs rejected.

### E2E (Playwright)
Admin marks Physics as Science, assigns it to Grade 10-A (Arts) via Quick Assign → warning and explicit choice; a class with no streams keeps every student; Grade 10-A gets an Arts override → teacher sees the Arts roster; a Science exam cannot be scheduled for the Arts sitting; report card and admit card agree.

### Regression
- Streams off: every surface byte-identical to today (golden tests).
- Existing suites: gradebook, grades-import, exam-schedule, gradesheet, report-card, parent grades, classroom.

---

## 11. Acceptance criteria

- [ ] With streams enabled, the gradebook shows exactly Arts and Science (both visible) and no All tab.
- [ ] Unassigned students are reachable from a needs-stream banner and never silently hidden.
- [ ] With streams disabled, the gradebook looks and behaves exactly as before.
- [ ] A subject can be All/Arts/Science by default, and the default alone never removes it from a class.
- [ ] Quick Assign captures the per-class scope, seeds it from the class stream, warns on contradictions and can set it in bulk.
- [ ] A class with no streams keeps access to every subject even when the subject default is Arts/Science.
- [ ] A class with `streamPolicy = OFF` ignores subject scope entirely.
- [ ] A mixed class applies scope per student; a single-stream class rejects the contradictory subject with a clear warning.
- [ ] Gradebook, import, grade writes, exams, online start, seating, report cards and gradesheets all agree on the same eligibility for the same student/subject/class.
- [ ] No row is silently dropped: every exclusion is counted and explained.
- [ ] Changing a student's stream warns about affected subjects/entries and is audited.
- [ ] All new and existing suites pass; build, inventory and i18n checks pass.

---

## 12. Phases

| Phase | Scope | Effort |
| :--- | :--- | :--- |
| **P0** | Remove `ALL`, always show Arts/Science, needs-stream banner, empty states, URL normalization | 2-3 days |
| **P1** | Shared resolver + schema (class assignments, class policy) + pure tests | 4-5 days |
| **P2** | Quick Assign scope column + batch API, Curriculum visibility, class policy UI | 4-5 days |
| **P3** | Gradebook/import/write integration | 4-5 days |
| **P4** | Exams/online/seating/report-card integration | 1 week |
| **P5** | Migration audit, i18n, E2E, docs | 3-4 days |

Total ≈ 4–5 weeks for one full-stack engineer.

---

## 13. Open questions

1. Should a mixed class apply an explicit assignment per student, or should only single-stream classes apply it? (Default proposed: per student.)
2. Is `Classroom.streamPolicy` needed, or is `stream = null` enough? (Proposed: add it because "not all classes enforce streams" cannot be expressed today.)
3. Can a subject be Arts for one class and Science for another in the same grade? (The per-class assignment supports yes; confirm that is intended.)
4. Should stream-unassigned students be blocked from all grading, or allowed in `ALL` subjects only? (Proposed: blocked from scoped subjects, allowed in `ALL`.)
5. Who may set the Quick Assign scope: anyone who can create subject rooms, or School Admin/Principal/VPI only?
6. Should the subject default ever filter a class automatically? (Proposed: never - Quick Assign must set it explicitly.)
7. What happens to existing grade entries when a scope changes? (Proposed: keep, annotate, never delete; show affected counts before saving.)

---

## 14. Risks

| Risk | Mitigation |
| :--- | :--- |
| Rule duplicated again across SPA/services | One shared module or a byte-parity test |
| Schools locked out of grading after enabling scopes | No assignment = ALL; Quick Assign preview with eligible counts; opt-in flag |
| Scope hides students from the wrong tab | Needs-stream queue + per-tab counts + empty-state explanation |
| Stream change orphans entries | Warn with counts, keep history, audit |
| Class policy misunderstood | Inline help + effective-scope preview in the class editor |
| Mixed-class ambiguity | Explicit decision in §13 and tests for both modes |

---

## 15. Implementation log

Implemented in this pass (verified by `tsc`, the stream/exam/gradebook/import/classroom suites and the inventory + i18n checks):

| Item | Where |
| :--- | :--- |
| Gradebook tabs: `All` removed, Arts and Science always shown, `Needs stream` banner, per-tab empty states, URL normalization, class-stream default | `GradebookAssessmentSheet.tsx`, `gradebook/Page.tsx` |
| Shared scope resolver (`resolveAssignedSubjectScope`, `suggestAssignmentScope`, `isStreamAllowedByScope`) with SPA ↔ Academic parity tests | `src/lib/studentStreams.ts`, `services/academic/src/lib/subjectStreamScope.ts`, `tests/stream-scope-resolution.test.ts` |
| Assignment model + class policy + idempotent SQL | `SubjectClassStreamScope`, `SubjectOffering.streamScope`, `Classroom.streamPolicy` |
| Quick Assign stream column, suggestions, warnings, bulk actions; batch save to Academic | `ClassroomWizardModal.tsx`, `classrooms/Page.tsx`, `PUT /api/schools/:schoolId/subject-class-scopes` |
| Gradebook roster filtering + scope/exclusion metadata + scope badge | `examService.getAssessmentGrades`, gradebook API/UI |
| Grade import uses the class assignment (no more global filter) | `gradesImportService.resolveSubjectScope` |
| Grade writes and online starts reject ineligible students (`SUBJECT_STREAM_MISMATCH`, `STREAM_UNASSIGNED_STUDENT`) | `examService.upsertComponentGradeEntry`, `onlineExamService.startAttempt` |
| Class policy respected by membership checks and roster propagation | `classroomService` |
| Gateway mapping for the new academic suffix | `services/gateway/src/server.ts` |

Deferred: the Curriculum “Where it is used” matrix (the default editor keeps its copy-only role), exam-scheduling `SUBJECT_STREAM_MISMATCH` conflict rows, seating skips, and report-card annotations.
