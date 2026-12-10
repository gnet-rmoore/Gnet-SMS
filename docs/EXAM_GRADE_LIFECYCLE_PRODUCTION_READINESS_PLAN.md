# Exam → Grades → Review → Release → Gradesheet/Report Card: Production-Readiness Plan

> **Status:** Proposed (plan only, no behavior changed)  
> **Date:** 2026-12-10  
> **Scope:** The whole teacher-grading lifecycle: exam + paper authoring deadline, paper review/approval, exam scheduling, grade-entry window, grade review, grade release, and family-facing gradesheet/report-card visibility  
> **Companion:** `docs/EXAM_PAPER_APPROVAL_PLAN.md`, `docs/GRADE_REVIEW_PLAN.md`, `docs/ACADEMIC_GRADING_PLAN.md`, `docs/GRADESHEET_INTEGRATION_PLAN.md`, `docs/EXAM_SCHEDULING_AND_EXAM_MODE_INTEGRATION_PLAN.md`, `docs/TEACHER_GRADEBOOK_PLAN.md`, `docs/ONLINE_EXAMS_PLAN.md`  
> **Owning services:** Academic (exams, papers, grades, review, release), Identity (students/parents/teachers), Classroom (class membership), Comms (notifications), SPA, API gateway

---

## 0. Executive summary

The product flow the school expects is:

1. School creates an exam and sets the deadline for the teacher to submit the exam paper.
2. School reviews/approves the paper, then schedules when the exam is administered.
3. After the exam (online, offline or hybrid), the teacher can submit grades only inside the window set by the school.
4. School reviews submitted grades and approves or rejects them.
5. When grades are in (or the school is satisfied), the school releases the grades; then students and parents can see the gradesheet report.

Gradesheets are periodic (term / period / semester) progress documents; report cards are end-of-year documents that may also be generated early.

Most of the machinery exists, but the flow is **not trustworthy end to end**:

- The family-facing grades API exposes accepted **component** grades before any release (only exam-linked grades are gated).
- The family-facing grades page **crashes** when it receives a grade with no exam (which is the normal component-grade shape).
- Release is a single boolean on `Exam`; there is no release concept for periodic/component grades, no release readiness check, no audit, and no transaction against review.
- The grade window uses exam-level dates rather than actual sittings and is bypassed by grants/reopens/imports in several paths.
- The student/parent report-card and transcript queries inherit the same "examId null always visible" leak.
- Paper approval, scheduling and grade windows are implemented in separate places with no single lifecycle state.

This plan defines one lifecycle and one visibility resolver, closes the leaks, hardens the window, and adds the missing release workflow for both gradesheets and report cards.

---

## 1. Goals and non-goals

### Goals

| # | Goal |
| :-- | :--- |
| G1 | A grade is visible to a student/parent **only** after it has been approved **and** its scope has been explicitly released. |
| G2 | No family-facing page crashes or silently drops component/period grades. |
| G3 | The grade-entry window is enforced consistently on every write path (single, bulk, import, online auto-post, review, reopen, grants), using correct school-local time. |
| G4 | Release is a first-class, auditable, transactional workflow with readiness checks and a force/exclude path. |
| G5 | Gradesheets (periodic) and report cards (annual/on-demand) use the same release/visibility rules and can be independently released/revoked. |
| G6 | Review is safe: no self-review, no review after release, no race with release, full audit. |
| G7 | Every state is explainable in the UI: why a teacher cannot submit, why a student cannot see a grade, what is missing before release. |

### Non-goals

- Redesigning exam scheduling itself (covered by the exam-scheduling plan; this plan only defines how the grade window derives from sittings).
- Changing the grading formula or gradebook structure.
- Adding email/SMS delivery; in-app notifications only (Comms templates can be added later).
- Generating report-card content/templates (covered by the report-card plans).

---

## 2. Current implementation map (verified)

### 2.1 Data model (`services/academic/prisma/schema.prisma`)

```text
Exam
  startDate, endDate
  gradeSubmissionDeadline          required
  schedulingWindowStartAt/EndAt    optional
  duration, status, isGradesReleased boolean default false
  paperStatus NONE|DRAFT|SUBMITTED|APPROVED|RETURNED
  paperDueAt, deliveryMode ONLINE|OFFLINE|HYBRID, isOnline
  showResultsImmediately boolean default true
  autoPostGrades, proctorLevel, kioskConfig

ExamComponent
  periodId, componentType, maxScore, weightPct
  examStartDate, examEndDate, gradeSubmissionDeadline
  gradebookStructure...

ExamPaperPackage
  examId, authorId, status DRAFT|SUBMITTED|APPROVED|RETURNED, revision,
  deliveryMode, pdf..., feedback, submittedAt, reviewedBy/At

ExamPaperRevision   immutable snapshots/actions
ExamSchedule        sittings (class, room, session, startAt, endAt, proctors, venues)
GradeEntry
  studentId, subjectId, classId, examComponentId?, examId?, structureColumnId?,
  score, status DRAFT|SUBMITTED|ACCEPTED|REJECTED, isLocked, reviewedBy/At,
  submissionBatchId, source, provenance...
GradeSubmissionBatch  SUBMITTED|ACCEPTED|REJECTED|MIXED
GradeHistory
PeriodGradeSummary / AnnualGradeSummary   (models exist, not computed by app code)
```

### 2.2 Backend flow

| Step | Code |
| :--- | :--- |
| Exam create/update | `examService.createExam` / `updateExam` (`examService.ts` 790–1130) |
| Paper authoring/submit | `examPaperService` (`submit` 620+, `review` 718+) |
| Paper approval | `examPaperService.review` → `syncExamDenorm` (paperStatus, deliveryMode, isOnline, duration) |
| Scheduling | `examScheduleService` (requires `paperStatus === "APPROVED"` when creating/updating sittings) |
| Grade window | `lib/gradeAccess.ts` `assertWithinSubmissionWindow` |
| Grade writes | `examService.upsertGradeEntry` (1410+), `upsertComponentGradeEntry` (2143+), `bulkUpsertComponentGrades` (2450+) |
| Online auto-post | `onlineExamService.pushAttemptToGradebook` (window bypassed for `auto`) |
| Grade import | `gradesImportService.commitImport` → `upsertComponentGradeEntry` (DRAFT) |
| Review | `examService.updateGradeEntryStatus` (2564+), `reopenGradeEntry` (2671+) |
| Release | `examService.releaseGrades` (2754+) |
| Family grades API | `examService.getStudentGrades` (2515+) |
| Transcripts/report cards | `transcriptService`, `features/report-cards/context.ts` |
| PDFs/verification | `pdfController`, `gradesheetVerificationController` |

### 2.3 Frontend flow

| Screen | Code |
| :--- | :--- |
| Exams list (create, schedule, release toggle) | `src/features/exams/Page.tsx` |
| Exam details (release toggle, process results) | `src/features/exam-details/Page.tsx` |
| Paper authoring | `src/features/exam-paper/PaperPage.tsx` |
| Paper review | `src/features/exam-paper/ReviewPage.tsx`, route `/exam-paper-review` |
| Gradebook / grade entry | `src/features/gradebook/*` |
| Grade review | `src/features/grade-review/*` |
| Gradesheet (staff) | `src/pages/School/GradeSheet.tsx` |
| Family grades | `src/pages/School/StudentGrades.tsx` (`/grades`, `/grades/:studentId`) |
| Report card | `src/pages/School/ReportCard.tsx` |

---

## 3. Findings register

Severity: **P0** breaks the flow or leaks unreleased data; **P1** wrong behavior/blocker; **P2** significant gap; **P3** polish.

### 3.1 Family visibility and release (the core of the reported flow)

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **V1** | **P0** – Accepted **component** grades (`examId = null`) are returned to students/parents before any release. The query allows `{ examId: null, status: ACCEPTED|RELEASED }`. | `examService.getStudentGrades` 2515–2527 | Term/period grades, which are the main gradesheet grades, leak as soon as a reviewer approves them. |
| **V2** | **P0** – The family grades page crashes on a grade whose `exam` is null: `grade.exam.title` is unguarded. Component grades are exactly that shape. | `src/pages/School/StudentGrades.tsx` 89–101; its local `GradeEntry` type declares `exam`, `classroom` and `score` non-null although the API returns nulls | Students/parents with component grades get a broken page. |
| **V3** | **P1** – Release is one boolean on `Exam`. There is no release state at all for `ExamComponent` / period / semester grades, even though gradesheets are periodic. | `Exam.isGradesReleased`; no equivalent on `ExamComponent`/`AcademicPeriod` | There is no correct gate to apply to the majority of grades; either they leak (today) or would be hidden forever if we only gate on exam. |
| **V4** | **P1** – `releaseGrades` only inspects entries with `examId` and only counts statuses; component-only entries are ignored. | `releaseGrades` 2771–2808 | An exam can be released while its component grades are still unapproved. |
| **V5** | **P1** – `force` release permits `SUBMITTED` entries but does not change their status. | `releaseGrades` 2793–2797 | After release, those grades remain invisible (status filter), with no way for the family to know they exist. |
| **V6** | **P1** – Release has no guard on exam end, paper approval, sittings, or attempts; it can release before the exam happens. | `releaseGrades` | Premature release; the notification tells families results are available. |
| **V7** | **P2** – Un-release is an unaudited boolean flip; it can hide grades families already saw and sends no notification. | `releaseGrades`; `exam-details/Page.tsx` 243–276 | Confusing, unauditable state change. |
| **V8** | **P2** – No `releasedAt`/`releasedBy`, no audit record, no reason, no per-scope release. | `Exam` model; `releaseGrades` | Cannot investigate or partially release. |
| **V9** | **P2** – Release notification link `/grades/:studentId` is ignored by the parent grades page, which always uses the currently selected child. | `StudentGrades.tsx` 44–45 vs notification in `releaseGrades` 2839–2848 | Parent may open the wrong child. |
| **V10** | **P2** – `GradeEntry.status = "RELEASED"` is filtered/counted everywhere but **never written**. | search: no writer of `RELEASED` | Dead state; release semantics live in a boolean instead of the grade. |
| **V11** | **P2** – `showResultsImmediately` defaults to `true`, so online-exam students see their score right after the attempt even before release. | `Exam.showResultsImmediately`; `onlineExamService` 1392, 2145, 2589 | Contradicts "students see grades only after release" (if the school considers the attempt score a grade). Needs an explicit policy. |

### 3.2 Grade-entry window

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **W1** | **P1** – The window start uses `Exam.endDate` / `ExamComponent.examEndDate`, not the actual sitting or attempt end. | `gradeAccess.ts` 90–95, 111–116 | A class that sat early must wait for the last exam date; a class sitting late can be graded while its exam is still running. |
| **W2** | **P1** – Datetime handling is timezone-naive: the browser sends `datetime-local` strings and the server does `new Date(...)` in server time. | `ScheduleExamModal` `toDateTimeLocal`; `examService` 795–805, 954–967 | Deadlines/windows shift by the server–school offset; can open/close hours early or late. |
| **W3** | **P1** – Release freeze is only checked when `examId` is passed. `assertWithinSubmissionWindow` checks `isGradesReleased` only in the exam branch, and review/reopen only when `existing.examId` is set. | `gradeAccess.ts` 72–103; `examService` 2593–2604, 2691–2702 | Component grades can be edited/reviewed after release (no component release exists). |
| **W4** | **P1** – Grants and reopened entries bypass the whole window, including the release check and the "not before exam ends" check. | `examService` 1511, 2272 (`!matchedGrant && !wasReopened`) | An edit grant issued after release can still change released grades. |
| **W5** | **P2** – The UI does not disable or explain submission outside the window; the deadline is shown on the gradebook hub but not enforced client-side on the sheet. | `gradebook/Page.tsx` 1011; no handling of `WINDOW_NOT_OPEN`/`DEADLINE_PASSED` | Teachers discover the problem only when a save fails. |
| **W6** | **P2** – The legacy `assertWithinSubmissionDeadline` is dead code with weaker checks. | `gradeAccess.ts` 127–167 | Future callers could pick the wrong helper. |
| **W7** | **P1** – Grade import writes `DRAFT` rows with no release/window check. | `gradesImportService.commitImport` 1034–1060 | Accepted rows are protected by the lock check, but draft/rejected rows can still change after release, and new draft rows can be created after the deadline. |
| **W8** | **P2** – Online auto-post bypasses the window by design, but also bypasses release. | `onlineExamService` 585–595 | A late attempt can create `SUBMITTED` rows after release; review is then blocked by the release guard, leaving orphaned grades. |
| **W9** | **P2** – No completeness gate on submit: a teacher can submit with empty/incomplete cells (only a confirmation count exists). | `Page.tsx` submit confirm; `isIncomplete` flag | Released gradesheets can contain holes. |

### 3.3 Review

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **R1** | **P1** – No self-review guard: the reviewer can be the teacher who entered the grade. | `updateGradeEntryStatus`; route/controller role check only | A user with admin + entry rights can approve their own grade. |
| **R2** | **P1** – Release and review can race: release reads entries, review writes them, both outside one transaction/lock. | `releaseGrades` 2766–2814 vs `updateGradeEntryStatus` 2611–2645 | A grade reviewed after the release check can end up released without approval, or approved after release. |
| **R3** | **P2** – No per-class/subject review dashboard or completeness summary; release readiness cannot be seen. |
| **R4** | **P2** – Reopen has no batch UI and no reason requirement (reason is optional). | `reopenGradeEntry` 2704 | Weak audit trail. |
| **R5** | **P2** – Rejection feedback is free text only; no reason codes. |

### 3.4 Gradesheet vs report card

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **D1** | **P1** – Both documents read the same leaky `/api/students/:id/grades`; `examId: null` accepted grades are always included. | `GradeSheet.tsx` 70–102; `ReportCard.tsx` 72–110; `report-cards/context.ts` 227–231 | Unreleased grades can appear on family-facing documents. |
| **D2** | **P2** – There is no explicit document-release state. The PDF controllers gate exam-linked grades, but the on-screen gradesheet/report card and the verification flow have different gates. | `pdfController` 288–300, 360–375; `gradesheetVerificationController` 30–40 | Inconsistent "is this document released?" answer. |
| **D3** | **P2** – Report cards can be generated any time (intended) but carry no indication of which underlying assessments were released. |
| **D4** | **P2** – `PeriodGradeSummary` / `AnnualGradeSummary` exist but are never computed; periodic totals are recomputed in the SPA, so backend documents and frontend can disagree. | schema models; no service usage |
| **D5** | **P2** – Gradesheet verification codes are issued per exam, not per periodic document. |

### 3.5 Paper and scheduling (steps 1–2)

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **E1** | **P1** – Paper deadline is enforced only on submit; no reminders and no admin-visible overdue list. | `examPaperService` 639–644 | Papers can silently be late; nothing escalates. |
| **E2** | **P1** – Paper approval does not check that the exam window/schedule is set or that the approved duration fits a sitting. | `examPaperService.review` 718–828 | Approval can set a duration that cannot fit the scheduled window. |
| **E3** | **P2** – Scheduling trusts the denormalized `Exam.paperStatus` only; it does not cross-check the latest `ExamPaperPackage.status`. | `examScheduleService` 1159, 1376; `paperApproval.ts` exists but is not used there | Stale denormalization could allow scheduling an unapproved revision. |
| **E4** | **P2** – Exam dates/delivery mode can be edited after paper approval and after scheduling without re-approval. | `examService.updateExam` | Approved paper and actual sitting can diverge. |
| **E5** | **P2** – `Exam.status` is not a real state machine (default `SCHEDULED`; display status is derived from dates; release does not change it). | `examService.ts` 44–52 | Hard to reason about gates and UI. |

### 3.6 Access, notifications, audit

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| **A1** | **P2** – Parent grades page ignores the `studentId` route param (report card honors it). | `StudentGrades.tsx` 44–45 | Wrong child, inconsistent UX. |
| **A2** | **P2** – Release notification failures are swallowed (`console.warn`); no retry. |
| **A3** | **P2** – No notification on un-release or on release rejection; notification text is hard-coded English. |
| **A4** | **P2** – No audit for release/un-release/window changes/paper status changes beyond package revisions. |
| **A5** | **P3** – Family grades page and gradesheet pages use raw `fetch` instead of the shared API client (no error envelope handling). |

---

## 4. Target state

### 4.1 Canonical lifecycle

Use **derived state** from facts rather than a single mutable status string:

```text
Exam created (DRAFT)
  → paper required?  (paperDueAt set)
  → PAPER_SUBMITTED        ExamPaperPackage SUBMITTED
  → PAPER_APPROVED         latest package APPROVED
  → SCHEDULED              at least one ExamSchedule (or exam window)
  → IN_PROGRESS            now within a sitting
  → AWAITING_GRADES        sittings ended, grades not all in
  → GRADES_SUBMITTED       all expected teacher batches submitted
  → UNDER_REVIEW           some SUBMITTED
  → APPROVED               all entries ACCEPTED (or force exclusions)
  → RELEASED               release record active
  → RELEASED_PARTIAL       some scopes released
  → REVOKED                release revoked (audited)
```

For periodic gradesheets, the same states are computed per **ExamComponent / period** scope.

### 4.2 One visibility resolver

Every read path (family grades API, transcript, report card context, gradesheet PDF, verification) must call:

```ts
isGradeVisibleToFamily(entry): boolean
  = entry.status in ("ACCEPTED", "RELEASED")
    && hasActiveRelease(entry)     // exam / component / period / class / subject / student scope
```

`hasActiveRelease` is backed by a `GradeScopeRelease` table (see §5). Exam-level `isGradesReleased` remains as a denormalized mirror only.

### 4.3 One mutation guard

Every write path calls:

```ts
assertGradeMutationAllowed({
  entryId?, examId?, examComponentId?,
  intent: "DRAFT" | "SUBMIT" | "REVIEW" | "REOPEN" | "IMPORT" | "AUTO_POST",
  actor: { id, role, capabilities },
  override?: { reason: string },   // explicit, audited
})
```

Rules:

1. If the scope has an active release → reject `SUBMIT`, `REVIEW`, `REOPEN`, `IMPORT`, `AUTO_POST` and any edit to non-draft rows. Only `REVOKE` reopens it. A grant cannot bypass release; only an explicit admin override with a reason can.
2. `SUBMIT` requires `examEnd (sitting/attempt) <= now <= deadline` (resolved in school-local time).
3. `REVIEW`/`REOPEN` require the entry to be `SUBMITTED`/`ACCEPTED` and the scope unreleased.
4. `AUTO_POST` writes provisional rows without the teacher window but must not run after release; queue and flag otherwise.
5. Admin overrides are recorded in `ScheduleAudit`/`GradeAudit` with before/after and reason.

### 4.4 Effective date/time

- Store all exam/grade deadlines as `timestamptz` in UTC; the UI sends ISO instants with the school's timezone offset (or the server interprets `datetime-local` in the school timezone).
- The school timezone comes from the school settings (already available in identity/SPA).
- Define end-of-day semantics explicitly for date-only inputs.
- The grade window start is `max(exam sitting end for the student, exam.endDate fallback)`; for online exams, the attempt end.

### 4.5 Release readiness

`getReleaseReadiness(scope)` returns:

```ts
{
  scope: { type: "EXAM" | "COMPONENT" | "PERIOD", id, classId?, subjectId? },
  totals: { expected, draft, submitted, accepted, rejected, missing, incomplete },
  students: [{ studentId, name, expected, accepted, pending, missing, visibleIfReleased }],
  teachers: [{ teacherId, name, submitted, pending, lastSubmittedAt }],
  blockers: [{ code, message, count }], // unsubmitted, unreviewed, rejected, missing roster
  canRelease: boolean,
  forceOptions: { canForce: true, excludedStudentIds: [] }
}
```

Release is blocked unless `canRelease`, or the caller passes `force: true` plus `excludeStudentIds` and a reason. The confirmation lists exactly who will see what.

---

## 5. Data model changes (Academic schema)

```prisma
/// One release decision for a scope. Multiple rows allow partial releases.
model GradeScopeRelease {
  id            String    @id @default(uuid())
  schoolId      String
  /// EXAM | COMPONENT | PERIOD
  scopeType     String
  scopeId       String
  /// Optional narrowing (a class/subject/student)
  classId       String?
  subjectId     String?
  studentId     String?
  /// RELEASED | REVOKED
  status        String    @default("RELEASED")
  reason        String?
  releasedById  String
  releasedAt    DateTime  @default(now())
  revokedById   String?
  revokedAt     DateTime?
  revokeReason  String?
  /// Snapshot of readiness at release time (JSON)
  snapshot      Json?

  @@index([schoolId, scopeType, scopeId])
  @@index([schoolId, studentId])
  @@schema("academic")
}

/// Audit for grades, releases and window changes.
model GradeAudit {
  id          String   @id @default(uuid())
  schoolId    String
  actorId     String
  action      String   // RELEASE | REVOKE | REVIEW | REOPEN | OVERRIDE | WINDOW_CHANGE
  entityType  String   // GradeEntry | Exam | ExamComponent | GradeScopeRelease
  entityId    String?
  before      Json?
  after       Json?
  reason      String?
  createdAt   DateTime @default(now())

  @@index([schoolId, createdAt])
  @@schema("academic")
}
```

Additions to existing models:

```prisma
Exam:
  releasedAt DateTime?
  releasedById String?

ExamComponent:
  releasedAt DateTime?
  releasedById String?

GradeEntry:
  releasedAt DateTime?   // optional denormalized cache, written only by release
```

`PeriodGradeSummary` / `AnnualGradeSummary` should be populated by a summary service (or removed) so backend documents and the SPA share one number.

---

## 6. API changes

### Release / readiness

```http
GET  /api/exams/:examId/release-readiness
     -> ReleaseReadiness

POST /api/exams/:examId/release
     { scopeType: "EXAM"|"COMPONENT"|"PERIOD", scopeId?, classId?, subjectId?,
       force?: boolean, excludeStudentIds?: string[], reason?: string }
     -> { release, readinessAfter }

POST /api/exams/:examId/release/revoke
     { releaseId, reason }
     -> { release }

GET  /api/schools/:schoolId/grade-releases?...   (admin audit/list)
```

### Grades

```http
GET  /api/students/:studentId/grades
     -> only released+accepted entries, grouped by exam/component, with
        { pending: { exams: n, components: n } } counts (never scores)
```

- Keep the response shape backward compatible: entries as today, but with `exam` nullable in the type and *only* released rows.
- Add `GET /api/students/:studentId/gradesheets` if the family view needs a document list.

### Review

```http
PATCH /api/grade-entries/:id        { status: ACCEPTED|REJECTED, feedback }
POST  /api/grade-entries/:id/reopen { reason }
```

Both must reject after release with `409 GRADES_RELEASED` regardless of `examId`.

### Window

- Expose `GET /api/exams/:examId/grade-window?classId=&studentId=` returning `{ opensAt, closesAt, state, source }` for the UI.

---

## 7. Service changes

1. **`lib/gradeAccess.ts`**
   - Replace `assertWithinSubmissionWindow` and the dead `assertWithinSubmissionDeadline` with one `assertGradeMutationAllowed`.
   - Resolve timezone from the school; resolve the sitting/attempt end for the student/class.
   - Check active `GradeScopeRelease` first for every scope.
2. **`examService.getStudentGrades`**
   - Join/filter releases; drop `examId: null` from the unconditional visible branch.
   - Return only `ACCEPTED` + released; never return `SUBMITTED`/`DRAFT`/`REJECTED`.
   - Keep `exam` nullable in the response and include `examComponent`/period info.
3. **`examService.releaseGrades`**
   - Delegate to `gradeReleaseService.release()` inside a transaction with an exam row lock.
   - Compute readiness, reject unapproved entries unless force + exclusions.
   - Set `Exam.releasedAt/By`, create `GradeScopeRelease`, write audit, notify after commit.
   - Revoke path with reason + audit.
4. **`examService.updateGradeEntryStatus` / `reopenGradeEntry`**
   - Assert release guard for both exam and component scopes.
   - Block self-review (`enteredBy === userId`) unless a super-admin capability is present.
   - Write `GradeAudit`.
5. **`gradesImportService` / auto-post**
   - Call the guard; after release, refuse or queue.
6. **`transcriptService`, `report-cards/context.ts`, `pdfController`, `gradesheetVerificationController`**
   - Use the same visibility resolver. No ad-hoc `examId: null` OR clauses.
7. **Period summaries**
   - Populate `PeriodGradeSummary` when a component is released/finalized; report cards read the summary instead of recomputing.

---

## 8. Frontend changes

### 8.1 Family grades page (`StudentGrades.tsx`)

- Fix the null-exam crash and group by `exam` **or** `examComponent`/period.
- Respect the route `studentId` for parents (and keep `ChildSwitcher`).
- Show only what the API returns; add an "Awaiting release" section with counts, no scores.
- Show a clear empty state when nothing is released yet.
- Use the shared API client.

### 8.2 Exam details / exams list

- Replace the boolean release toggle with a **release panel**:
  - readiness table (per class/subject/teacher),
  - “Release all” / “Release selected scope”,
  - force with exclusions (checkbox list of students),
  - reason for override,
  - revoke with reason,
  - audit list.
- Show window state and paper status in one lifecycle header.

### 8.3 Teacher gradebook

- Banner with window state (`opens at …`, `closes at …`, `closed`, `released`) and a disabled Submit when not allowed.
- Map server codes to clear messages; offer “Request grade edit grant” where applicable.
- Show per-student missing/incomplete before submit.

### 8.4 Review

- Batch completeness header, self-review disabled with explanation, release state banner, and per-entry audit.

### 8.5 Gradesheet / report card

- Document header badge: `Released`, `Not released`, `Partial`.
- Family-facing routes show only released scopes; staff see a preview watermark.
- Verification page uses the same release state.

---

## 9. Phased implementation

### Phase 0 — P0 containment (0.5–1 day)

- Fix `StudentGrades.tsx` null-exam crash + parent route param.
- Gate `getStudentGrades` component grades behind an explicit release check (temporarily: hide all `examId: null` grades until a release model exists? Better: add `GradeScopeRelease` in phase 1; for the immediate fix, only return graded entries whose component/period is marked released if such a marker exists, else hide from family).
- Add a regression test for both.

### Phase 1 — Release model + visibility resolver (3–5 days)

- `GradeScopeRelease`, `GradeAudit`, releasedAt/By columns, migration.
- `gradeReleaseService` with readiness, release, revoke, list.
- Single `isGradeVisibleToFamily` used by the family API, transcripts, report cards, PDFs, verification.
- Release/revoke endpoints + audit.
- Keep `Exam.isGradesReleased` as a mirror for backward compatibility.

### Phase 2 — Window hardening (2–4 days)

- One mutation guard; all write paths use it.
- School timezone; sitting/attempt-based start.
- Grants/reopens/imports/auto-post cannot bypass release.
- UI window banner and disabled actions.
- Tests for every write path.

### Phase 3 — Review hardening (2–3 days)

- Self-review guard, transactional release-vs-review, audit, batch completeness, reason codes.
- Review dashboard per class/subject.

### Phase 4 — Release workflow UI + notifications + documents (3–5 days)

- Release panel, readiness table, force/exclude, revoke.
- Gradesheet/report-card release badges and same resolver.
- Notification templates (in-app), localized, retry/observability.
- Parent/student "awaiting release" experience.

### Phase 5 — Summaries, audit, polish (2–3 days)

- Populate PeriodGradeSummary/AnnualGradeSummary.
- Release/grade audit viewer.
- i18n, CSV export, documentation updates.
- Remove dead code (`assertWithinSubmissionDeadline`, dead `RELEASED` status or make it real).

---

## 10. Testing strategy

### Unit (pure)

- Visibility matrix: status × release scope × exam/component/period × class/subject/student.
- Window boundaries: exactly at open, exactly at close, before, after; DST/timezone cases; date-only input.
- Readiness computation: missing, draft, submitted, accepted, rejected, incomplete; force exclusions.
- Time overlap for sittings.

### Service integration (Postgres test DB)

- Release is transactional with review: concurrent review + release → one wins, no released-unapproved row.
- Release with force excludes the listed students.
- Revoke restores draft visibility for staff but not family.
- Grants/import/auto-post after release are rejected.
- Self-review rejected.
- Un-release audited.

### API/contract

- Family grades API never returns `SUBMITTED`/`DRAFT`/`REJECTED` or unreleased accepted entries.
- Null exam and component-only shapes serialize correctly.
- Release readiness response golden JSON.
- 409 codes: `GRADES_RELEASED`, `WINDOW_NOT_OPEN`, `DEADLINE_PASSED`, `NOT_READY_TO_RELEASE`.

### End-to-end (Playwright)

1. Teacher authors paper → admin approves → admin schedules → teacher submits inside window → admin reviews → admin releases → student/parent sees the gradesheet; before release they see "awaiting release".
2. Deadline expired → submit disabled/rejected.
3. Release with a missing grade → blocked, force with exclusion → only the included student sees it.
4. Parent with two children opens the release notification link → correct child.
5. Report card generated before year end uses only released grades.

### Regression matrix

- `test:gradebook`, `test:grade-review` (if present), `test:exam-hardening`, `test:exam-paper`, `test:gradesheet`, `test:report-card`, `test:parent-grades`, `test:parent-access`, `test:pdf-download`, `test:spa`.

---

## 11. Acceptance criteria

- [ ] Family grades API and every document path use one visibility resolver; no `examId: null` shortcut remains.
- [ ] Student/parent grades page never crashes and never shows an unreleased score.
- [ ] Component/period grades have an explicit release scope, readiness, and revoke.
- [ ] Release is transactional against review and audited with actor/reason/snapshot.
- [ ] Force release lists exactly who becomes visible; no silent hidden `SUBMITTED` rows.
- [ ] Every grade write path enforces release and window (grants/reopens/imports/auto-post included).
- [ ] Window dates are timezone-correct and based on the student's sitting/attempt.
- [ ] Self-review is impossible; review after release is impossible.
- [ ] Gradesheet and report card show the same release state and can be generated on demand.
- [ ] Tests above pass; `tsc` and the production build pass.

---

## 12. Risks and open decisions

| # | Decision / risk | Recommendation |
| :-- | :--- | :--- |
| 1 | Should `showResultsImmediately` show online scores before release? | Treat it as attempt feedback only; default `false` for graded exams, and never label it as an official grade. Decide with the school. |
| 2 | Release scope granularity | Start exam + component/period; class/subject/student narrowing is supported by the model and can be exposed later. |
| 3 | Force release semantics | Require exclusions (not a blanket force) and show the resulting visibility list. |
| 4 | Grants after release | Only an explicit admin override with reason may reopen; grants alone never bypass release. |
| 5 | Timezone source | School settings timezone; never the server's local zone. |
| 6 | Component release vs period release | Prefer period/component release because gradesheets are periodic; exam release remains for exam-specific documents. |
| 7 | Existing data migration | Backfill `GradeScopeRelease` for already-released exams; leave component grades unreleased until the school releases them (with a communication notice). |
| 12 | Dead `RELEASED` status | Either write it during release or remove it from all filters; do not keep a state that never occurs. |
| 13 | Period summaries unused | Populate them or remove the models to avoid two sources of truth. |
| 14 | Exam dates edited after approval | Require re-approval or at least a warning + audit when the paper is approved and dates/duration change materially. |

---

## Appendix A — Grade visibility matrix (target)

| Grade shape | Status | Release | Family visible? |
| :--- | :--- | :--- | :--- |
| Exam-linked | SUBMITTED | any | No |
| Exam-linked | ACCEPTED | none | No |
| Exam-linked | ACCEPTED | exam RELEASED | Yes |
| Component-linked | SUBMITTED | any | No |
| Component-linked | ACCEPTED | none | No |
| Component-linked | ACCEPTED | component/period RELEASED | Yes |
| Any | REJECTED | any | No |
| Any | DRAFT | any | No |
| Any | ACCEPTED | release REVOKED | No |
| Legacy `examId:null`, `examComponentId:null` | ACCEPTED | none | No (unless explicitly released as a "classroom mark" scope) |

## Appendix B — Error codes

```text
GRADES_RELEASED        scope has an active release; un-release/revoke first
WINDOW_NOT_OPEN        exam/sitting has not ended yet
DEADLINE_PASSED        submission deadline passed
NOT_READY_TO_RELEASE    unapproved/draft/missing grades remain
SELF_REVIEW_FORBIDDEN  reviewer == enteredBy
STALE_RELEASE_STATE    concurrent release/review changed the state
PAPER_NOT_APPROVED     release/grade attempt before paper approval
SITTING_NOT_OPENED / SITTING_ENDED   online attempt window
```

---

## 13. Implementation log (2026-12-10)

### Shipped in this pass

| Finding | Fix |
| :--- | :--- |
| V1 / V3 / D1 | New `GradeScopeRelease` + `GradeAudit` models and one family-visibility resolver (`isGradeVisibleToFamily`). The student grades API, transcripts and report-card context now include only approved grades covered by an active release. `Exam.isGradesReleased` is kept as a mirror. |
| V2 | Family grades page handles null `exam`, `classroom` and `score`; groups periodic grades by assessment; honours the `studentId` route param for parents. |
| V4 / V5 / V6 | Release readiness service (`GET /exams/:examId/release-readiness`), scoped release (`POST /exams/:examId/release`), revoke (`POST /exams/:examId/release/revoke`), audit list. Readiness reports drafts, unreviewed, rejected and per-teacher pending counts. Force requires a reason and supports student exclusions. |
| W3 / R2 | Review and reopen now lock the same advisory keys as release and re-check release inside the transaction, regardless of `examId`. |
| W4 | Grants/reopens may extend the deadline but never bypass a release. |
| W1 | Window start uses the student's sitting (or seat allocation) end, falling back to the exam end date. |
| R1 | Self-review is rejected (`SELF_REVIEW_FORBIDDEN`). |
| W7 / W8 | Grade import and online auto-post check release; auto-post skips with `GRADES_RELEASED` instead of writing orphaned rows. |
| W6 | Dead `assertWithinSubmissionDeadline` removed. |
| W2 | Timezone-naive form values are converted to absolute ISO instants at the boundary (`src/lib/dateTime.ts`) for exam create/edit and academic-calendar component deadlines. |
| V6 | Release before the exam ends is rejected unless forced with a reason (`EXAM_NOT_ENDED`). |

Backfill: `services/academic/prisma/manual/2026-12-10_grade_release_backfill.sql` (run after `db push`).

### Still open

- Full release panel UI (readiness table, exclusions, revoke history) and periodic/period release management screens.
- Populating `PeriodGradeSummary` / `AnnualGradeSummary`.
- Per-document verification codes and a unified document release state.
- Notification templates/i18n and retry.
- Integration tests against a Postgres test database for the exclusion/transaction paths.
