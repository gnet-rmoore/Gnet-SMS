# Exam & Grading Workflow — Audit, Fix Plan, and Applied Changes

> **Scope:** the full school grading lifecycle described below, across the `academic` service, the SPA, and the grade-sheet / report-card read surfaces.
> **Status:** audit complete for the backend lifecycle; critical/high defects fixed and re-verified. Remaining items are listed in §6.
> **Verification:** all exam/grading test suites pass; root TypeScript build is clean. See §5.

---

## 1. The business flow being reviewed

1. **School creates an exam** and sets a deadline for the teacher to submit the exam paper for review/approval.
2. **School reviews and approves** the paper, then **schedules** when the exam is administered (online / offline / hybrid).
3. **After the exam**, a teacher may submit grades only inside the window the school set, and must stop when it expires.
4. **School reviews submitted grades** and approves or rejects them.
5. **School releases grades**; only then can students and parents see the grade-sheet report.

Notes:
- **Grade sheets** are periodic reports (term / period / semester).
- **Report cards** are end-of-year reports, but a school may generate one before the year ends.

## 2. Current implementation map

| Step | Owner in code |
| :--- | :--- |
| Exam + paper deadline | `services/academic/src/services/examService.ts` (`createExam`/`updateExam`), `Exam.paperDueAt` |
| Paper authoring / submit | `services/academic/src/services/examPaperService.ts`, `examPaperRoutes.ts`, `src/features/exam-paper/*` |
| Paper review / approval | `examPaperService.review`, `ExamPaperPackage.status`, `ExamPaperRevision` |
| Scheduling | `examScheduleService.ts`, `ExamSchedule`, `ScheduleExamModal.tsx` |
| Taking the exam | `onlineExamService.ts` (`startAttempt`, `finalizeAttempt`, …), kiosk UI |
| Grade entry + deadline | `examService.ts` (`upsertGradeEntry`, `upsertComponentGradeEntry`, `bulk*`), `lib/gradeAccess.ts` |
| Grade review | `examService.ts` (`updateGradeEntryStatus`, `reopenGradeEntry`, `getPendingGrades`), `src/features/grade-review/*` |
| Release | `examService.releaseGrades`, `Exam.isGradesReleased` |
| Student/parent visibility | `getStudentGrades`, `transcriptService`, `pdfController`, `features/report-cards/context.ts`, `src/pages/School/StudentGrades.tsx` |

## 3. Confirmed defects found

Severity reflects impact on the five-step flow. “Fixed” means changed and covered by the existing test suites / typecheck in this pass.

### 3.1 Critical

| # | Defect | Evidence | Status |
| :-- | :--- | :--- | :--- |
| C1 | A teacher could **self-approve** a grade by sending `status: "ACCEPTED"` to the single grade-upsert API (status was an unvalidated string and written verbatim), bypassing school review. | `validation/schemas.ts` grade schema; `examService.upsertGradeEntry` | **Fixed** — status is now `DRAFT \| SUBMITTED` on that path; review is a separate endpoint. |
| C2 | The exam **submission deadline was not enforced on the component-gradebook path** (`bulkUpsertComponentGrades` never receives `examId`). | `examService.ts` component bulk; `componentGradeBulkSchema` | **Fixed** — per-entry window check validates the component and, when known, its exam. |
| C3 | **First exam attempt was impossible** for any exam without a retake policy: `startAttempt` always required retake eligibility and `getRetakeEligibility` returned `NO_RETAKE_POLICY` when the (nullable) policy was unset. | `onlineExamService.ts` `getRetakeEligibility` / `startAttempt` | **Fixed** — a first attempt is always eligible; the policy only governs retakes. |
| C4 | **Legacy paper bootstrap auto-approved papers**, bypassing step 2 entirely: simply listing an online exam, reading the paper, or a student starting could create an `APPROVED` package with no reviewer. It also ignored the paper deadline and could lock question editing mid-save. | `examPaperService.ensureLegacyPaperApproved` callers | **Fixed** — runtime auto-approval is disabled by default; `EXAM_LEGACY_PAPER_AUTO_APPROVE=true` is a controlled migration escape hatch only. |
| C5 | Students/parents could **fetch the question paper and answer keys-adjacent data before the sitting** via `GET /api/exams/:id/questions`. | `onlineExamRoutes.ts` (`EXAM_READ_ROLES`) | **Fixed** — the route is limited to staff authoring roles. |

### 3.2 High

| # | Defect | Evidence | Status |
| :-- | :--- | :--- | :--- |
| H1 | **No lower bound on grade submission**: grades could be submitted before the exam/assessment even happened (only the deadline was checked). | `lib/gradeAccess.ts`; all upsert paths | **Fixed** — `assertWithinSubmissionWindow` requires the exam/assessment to have ended, enforces the deadline, and freezes released exams. |
| H2 | **Release-gating leak**: `getStudentGrades` returned `ACCEPTED` entries before release, and after release returned *every* status (DRAFT/SUBMITTED/REJECTED). | `examService.getStudentGrades` | **Fixed** — only approved marks, and exam marks only when the exam is released. |
| H3 | **Release was unguarded and not a lock**: a school could release with unreviewed grades, and grades stayed editable after release. | `examService.releaseGrades`; all write paths | **Fixed** — release requires approved grades (force only for SUBMITTED), notifications are idempotent, and grade writes/review/reopen are blocked while released. |
| H4 | Teachers could **edit a grade after submitting it** while review was in progress (`SUBMITTED → SUBMITTED` was allowed). | `examService.upsertGradeEntry` guards | **Fixed** — resubmission of a submitted grade is rejected unless a grant/reopen allows it. |
| H5 | Single-grade upsert looked up the existing row by only `examId/studentId/subjectId/classId`, so a save could **clobber a different component/column**. | `examService.upsertGradeEntry` | **Fixed** — full composite lookup (component + column), with an unambiguous legacy fallback. |
| H6 | **Submission batches could get stuck forever**: a new batch was created on every submit, old batches kept wrong counts, empty batches stayed in the pending queue. | `createSubmissionBatch`, `syncSubmissionBatchStatus` | **Fixed** — open batches are reused, linking is compensated on failure, empty batches are removed, counts/status are recomputed. |
| H7 | **Cross-tenant grade read**: any teacher/registrar from any school could read any student's grades by ID. | `examRoutes.ts`, `examController.getStudentGrades`, `examService.getStudentGrades` | **Fixed** — school membership is required and staff reads are scoped to their own school. |
| H8 | **Grade reads lacked class access checks**: any teacher in a school could read another class's grades/roster; a classroom from another tenant was not validated. | `getAssessmentGrades`, `getComponentGrades` | **Fixed** — teacher class access + classroom tenant checks on reads. |
| H9 | **Cross-tenant grade writes** through unvalidated `classId`/`subjectId`/`examComponentId`. | `upsertGradeEntry`, `upsertComponentGradeEntry` | **Fixed** — classroom, subject, component and exam tenancy validated; admin bypass no longer skips classroom tenancy. |
| H10 | **Review race**: status was read outside the transaction and updated unconditionally, so two reviewers could both approve/reject and duplicate history/notifications. | `updateGradeEntryStatus` | **Fixed** — conditional `updateMany` inside a transaction; the loser gets `409`. Same for reopen. |
| H11 | `enteredBy` was **reassigned to whoever edited** the grade, removing it from the original teacher's "My submissions" and misrouting notifications. | `upsertGradeEntry`, `upsertComponentGradeEntry` | **Fixed** — ownership is preserved on update. |
| H12 | Every upsert **silently cleared `isLocked`**, including admin edits of approved grades. | same | **Fixed** — locked grades must be reopened; lock is never silently removed. |
| H13 | The teacher-facing paper page (route allows `TEACHER`) called a **question API restricted to admins**, so saving failed with 403. | `onlineExamRoutes.ts`, `PaperPage.tsx` | **Fixed** — teachers may author questions; the service already enforces class/subject author scope. |
| H14 | Sittings could be **scheduled for an unapproved paper**, after grades were released, or **shorter than the exam duration** (truncating attempts). | `examScheduleService.createForExam` / `applyAutoSchedule` / `updateFor` | **Fixed** — paper must be approved, released exams are blocked, and sitting length must cover the duration. |
| H15 | `syncExamWindow` could move the exam **past its grade deadline** (or after release) when sittings moved. | `examScheduleService.syncExamWindow` | **Fixed** — deadline is extended when the exam moves later; released exams cannot move; update/create block earlier. |
| H16 | `createExam` **dropped `paperDueAt` for ONLINE exams**, accepted foreign class/subject IDs, and seeded a default sitting that made every later sitting conflict with the exam itself. | `examService.createExam` | **Fixed** — deadline applies to every mode, class/subject are tenant-validated, offline/hybrid require a class, and no implicit sitting is created (`listForExam` synthesizes one). |
| H17 | `updateExam` lacked `createExam`'s **deadline ≥ end** validation and could change the window/audience of a released exam or during live attempts. | `examService.updateExam` | **Fixed** — same deadline rule, release freeze, in-progress attempt guard, class/subject validation. |
| H18 | **Grade-sheet / report-card PDFs leaked unreleased and unreviewed marks**: grade sheets included every status; report cards included ACCEPTED regardless of release; family access had no release gate. | `pdfController`, `features/report-cards/context.ts` | **Fixed** — official sheets show approved marks only; families need the exam released; report-card context is release-filtered for family roles. |
| H19 | Transcripts included `ACCEPTED` grades of unreleased exams. | `transcriptService.buildSnapshot` | **Fixed** — approved marks, exam marks release-gated. |
| H20 | Promotion/results summaries included DRAFT and REJECTED grade entries. | `resultsService.getStudentSummaries` | **Fixed** — drafts and returned grades are excluded. |
| H21 | Pushing online-exam results to the gradebook **bypassed the submission deadline** and could overwrite an approved/locked grade. | `onlineExamService.pushAttemptToGradebook` | **Fixed** — manual pushes respect the window; locked grades are skipped/refused. |
| H22 | A proctor **time extension** could run past the sitting or exam end. | `extendAttemptTime` | **Fixed** — extension is capped to the sitting/exam window. |
| H23 | **Double-finalize race** between the expiry sweep and a student submit duplicated notifications, grade history and auto-posting. | `finalizeAttempt` | **Fixed** — atomic claim; only the winner runs side effects. |
| H24 | Paper package **head races**: concurrent opens created multiple revision-1 heads; review could act on a stale package; review transitions were not atomic. | `examPaperService`, `schema.prisma` | **Fixed** — `@@unique([examId, revision])`, concurrency-safe create, head-only review, conditional updates. |
| H25 | HYBRID students **without a roster flag defaulted to the ONLINE leg**. | `getStudentLeg`, `evaluatePaperStart` | **Fixed** — no leg means “not assigned”, and the student is told so instead of being allowed online. |
| H26 | Any teacher could **claim authorship of a paper just by opening it** (`GET /paper` created the package with them as author), locking out the real teacher. | `getOrCreateDraft`, `examPaperController.getPaper` | **Fixed** — package creation is author-scope checked for teachers. |
| H27 | Paper **PDF download and revision history were not author-scoped**. | `examPaperRoutes.ts` | **Fixed** — `requirePaperAuthor()` added. |
| H28 | Hybrid **roster** could be changed after approval with no audit, could never be cleared (`entries: []` was a no-op), and used a non-existent unique key when checking attempts. | `setRoster` | **Fixed** — full replacement semantics, in-progress attempt guard, author scope; attempt lookup corrected. |
| H29 | The grade-sheet **verification code endpoint** allowed family accounts to mint a code for unreleased grades/another student and exposed student name + exam title publicly. | `gradesheetVerificationController` | **Fixed** — release gate for families, student-school check for staff. |
| H30 | Filtering exams by period **threw a Prisma error (500)** because `Exam` has no `examComponent` relation. | `getExams` | **Fixed** — resolve component IDs first. |

### 3.3 Medium / low (fixed in this pass)

| # | Defect | Fix |
| :-- | :--- | :--- |
| M1 | Grade import under a grant could reset SUBMITTED/ACCEPTED rows to DRAFT while the batch stayed pending. | Batch is detached and re-synced when a grade goes back to DRAFT. |
| M2 | `PATCH /exam-components/:id` wrote `null` for every omitted date/deadline. | True PATCH semantics: only supplied fields are written. |
| M3 | Exam components accepted a deadline before the assessment end (create and update). | Validated in both paths. |
| M4 | Local gradebook draft key omitted `subjectId`, so two subjects in one class collided. | `subjectId` added to the key (read/write/clear/background sync). |
| M5 | Edit grants could target non-teachers or foreign components/subjects. | Recipient and scoped resources validated. |
| M6 | Skips counted as “pending” forever, so an attempt with a skipped question could never become final. | Missing answers count as missed; only ungraded answers are pending. |
| M7 | Holiday with an unknown type was treated as a working day (failing test). | Unknown types are conservatively non-working. |
| M8 | `maxRetakes` behaved as max total attempts (off-by-one). | Retakes are counted after the first attempt. |
| M9 | Concurrent attempt starts returned 500 on the unique constraint. | Loser returns the winner's in-progress attempt. |
| M10 | Families could see exam configuration (`kioskConfig`, `retakePolicy`, `paperStatus`, proctor settings…). | Sensitive fields are stripped from list/detail responses. |

## 4. Fix plan (as applied)

### Phase 1 — Grade submission correctness
1. Validate grade write payloads (status enum, numeric scores, blanks stay blank).
2. Enforce the full window server-side (opens after the exam ends, closes at the deadline, frozen after release).
3. Make single/component upserts use the full uniqueness key, preserve ownership, and never unlock silently.
4. Make submission batches idempotent and self-cleaning.

### Phase 2 — Review and release
1. Serialize review/reopen with conditional writes.
2. Make release an explicit lock with readiness checks and idempotent notifications.
3. Gate every read surface (student grades, transcripts, grade-sheet PDF, report-card PDF, verification QR) on approved + released marks.

### Phase 3 — Paper and scheduling
1. Remove runtime paper auto-approval; keep it behind a migration flag.
2. Scope paper creation/PDF/roster operations to the author; make review head-only and atomic.
3. Require an approved paper to schedule; validate sitting length; keep the exam window, paper deadline and grade deadline consistent.

### Phase 4 — Take/attempt hardening
1. Allow the first attempt without a retake policy; fix retake counting.
2. Cap extensions; serialize finalization; fix pending-count math.

### Phase 5 — Reads, exports and frontend
1. Fix tenant/class scoping on grade reads.
2. Fix report-card/grade-sheet/transcript release filters.
3. Fix the local draft key and family-facing exam fields.

## 5. Verification performed

- `npm run test:exam-schedule` (schedule + rules + hardening) ✅
- `npm run test:online-exam` (scoring, gradebook push, kiosk, screen, live events, math) ✅
- `npm run test:gradebook` (local store, structures, streams, rows, review groups, fork) ✅
- `npm run test:grades-import` ✅
- `npm run test:exam-paper` ✅
- `npm run test:grade-edit-grant` ✅
- `npm run test:exam-author-scope` ✅
- `npm run test:schedule-exam-form` ✅
- `npm run test:parent-grades` ✅
- `npm run test:gradesheet` ✅
- `npm run test:report-card` ✅
- Root `tsc --noEmit` ✅ (0 errors)
- `services/academic` `tsc --noEmit`: still reports the **pre-existing** stale-Prisma-client errors (models/relations from the monolith schema such as `prisma.user`, `GradeEntry.subject`, `ExamSchedule.startAt` inference). No new error was introduced by these changes.

> Database-backed integration tests were not run in this environment (no database). The new `ExamPaperPackage @@unique([examId, revision])` requires a schema push.

## 6. Remaining work / known residual risks

These need a database-backed test setup or a wider API change; they are documented rather than half-fixed:

1. **`GradeEntry` uniqueness with nullable columns** — Postgres does not deduplicate rows when `examId`/`examComponentId`/`structureColumnId` are NULL. A partial unique index (or non-null sentinels) is needed for true idempotency.
2. **Grade read models collapse multiple entries per student** (`getExamGrades`/`getComponentGrades` return one row per student). Supporting multiple columns requires an API-shape change in the gradebook UI.
3. **Auto-posted online-exam grades** are written as SUBMITTED with no submission batch and a `system:online-exam` actor. They appear as orphan review items and never notify the subject teacher.
4. **Release/write race** — release validation and the release write are not serializable against a concurrent grade submit. Short-lived; a `Serializable` transaction or an advisory lock would close it.
5. **Timezone handling** for period boundaries (`new Date(dateOnly)` UTC midnight + local `setHours`) can be off by a day in non-UTC deployments.
6. **Admit-card check-in** has no sitting-time check.
7. **Proctor/attempt administration** is role-gated but not class-scoped.
8. **Paper revision history** now has a unique head but the `ExamPaperRevision.revision` values still reflect package snapshots, not a strictly monotonic audit sequence.
9. **Restored paper revisions** recreate question rows without the normalizer, so malformed saved questions can be restored.
10. **`Exam.status = COMPLETED`** is never written in this repo; the edit guard remains effectively dead unless an external job sets it.
11. **Hybrid roster changes** are not recorded in the paper revision audit.
12. **Exam listing for families** is field-stripped but not yet audience-filtered (a student can still list other classes' exam titles/dates).

## 7. Rollout notes

- **Schema push required** for the paper-package unique index (`npm run db:push` inside `services/academic` or the deployment's migrate strategy).
- **Legacy papers:** set `EXAM_LEGACY_PAPER_AUTO_APPROVE=true` only for a controlled backfill; otherwise legacy online exams will require review before students can start.
- **Behaviour changes operators will notice:**
  - Teachers can no longer self-approve or edit grades that are already submitted.
  - Grade submission opens only after the exam/assessment ends.
  - Release requires approved grades (force only releases SUBMITTED ones that are hidden from families anyway).
  - Released exams are frozen until un-released.
  - Sittings can only be scheduled for an approved paper.
  - Hybrid students must be assigned a leg.
  - Creating an exam no longer creates an implicit sitting row.
