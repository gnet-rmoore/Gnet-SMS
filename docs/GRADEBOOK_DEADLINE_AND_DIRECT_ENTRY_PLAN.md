# Gradebook Deadline Enforcement & Direct Entry Plan

> **Status:** Proposed (plan only, no behavior changed)
> **Date:** 2026-12-11
> **Scope:** Lock teacher gradebooks when the effective grade-submission window is closed; block opening assessments that do not exist; keep staff able to extend deadlines; make Exam Details subject cards deep-link straight into the exact exam/assessment + subject gradebook.
> **Owning services:** Academic (grade windows, grade writes, exam deadlines), frontend-spa (Gradebook, Exams, Exam Details), API gateway (no change needed).
> **Supersedes/extends:** `docs/GRADEBOOK_DEADLINE_LOCK_PLAN.md` (window derivation + read payloads). This plan adopts its resolver design but tightens the product decision: a closed window **blocks opening** the teacher gradebook instead of opening it read-only, and adds the three other requirements.
>
> **Implementation note (2026-12-11):** Phases 0–4 are implemented: pure window helper (service + SPA mirror), server resolver on the assessment read, DRAFT + SUBMIT write guards, period validation, locked surface/hub states, staff deadline extension (Exams card and Gradebook exam hub) with audit, and direct entry from Exam Details with `subjectId`. Two decisions were resolved during implementation: (a) the effective window uses the **strictest bound** (latest `opensAt`, earliest `closesAt`) so a stale source can never widen the window, and (b) when a component has several linked Exams, the **current cycle** is used (class-specific exam first, then newest `endDate`) so an old exam's deadline cannot lock the gradebook forever. The optional R2 policy that requires a scheduled Exam is implemented in the pure helper (`examRequired`/`examScheduled`) but not wired: it needs a school setting, and enabling it unconditionally would block CA-only grading. Focus/visibility refetch after a staff extension remains a follow-up.

---

## 0. Requirements (as given)

| # | Requirement | Interpretation used in this plan |
| :-- | :-- | :-- |
| **R1** | If the "Grade submission deadline" passes, a teacher must not be able to open any subject Gradebook. | Opening (hub card, resume, deep link, Exam Details card) is refused for teachers once the effective window is `CLOSED`. Grades stay visible through the family/staff grade views, not the editable gradebook. A matching `GradeEditGrant` or a reviewer reopen is the only exception (otherwise those features would be unusable). |
| **R2** | If the exam (specific assessment) has not been created yet, a teacher must not be able to open the Gradebook for that assessment. | Two layers, both planned: **(A)** the `ExamComponent` (the "assessment" created in Academic Calendar → Step 3) must exist, belong to the school, and be part of the selected period; **(B)** a scheduled `Exam` linked to that component must exist for the teacher's class (or school-wide) before the gradebook opens. Layer B is a school policy switch that defaults to ON per this request, so CA-only grading can still be enabled where a school does not schedule an Exam per assessment. Stale deep links and stale resume sessions are rejected with a clear message. |
| **R3** | If the deadline passes, school staff must still be able to extend the deadline from the exams card. | `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI` can edit `gradeSubmissionDeadline` on an Exam card even when the deadline has passed (and even when the exam is `COMPLETED`), from both the Exams page card and the Gradebook exam hub card. |
| **R4** | A teacher on Exams → Details → any subject card goes directly to that exam's (specific assessment and specific subject) gradebook, without the Class/Subject/Assessment dropdowns. | Deep link carries `classId`, `periodId`, `assessmentId` and `subjectId`; the Gradebook resolves the assessment from the URL (not from hub state) so it opens even when the hub has not loaded that room/period. Staff subject cards get the same direct link. |

---

## 1. Current state review (verified)

### 1.1 Where the dates live

| Model | Field | Set from |
| :-- | :-- | :-- |
| `Exam` (`services/academic/prisma/schema.prisma`) | `gradeSubmissionDeadline` (required), `startDate`, `endDate`, `examComponentId`, `isGradesReleased`, `status` | Schedule Exam / Edit Exam (`src/features/exams/components/ScheduleExamModal.tsx`, `EditExamModal.tsx`) |
| `ExamComponent` | `examStartDate`, `examEndDate`, `gradeSubmissionDeadline` (optional), `isGraded` | Academic Calendar → Step 3 (`src/features/academic-calendar/components/SetupStep3Exams.tsx`) |
| `ExamSchedule` | `examId`, `classId`, `startAt`, `endAt` | Exam seating/schedule |
| `GradeScopeRelease` | `scopeType`, `scopeId`, `status` | Release panel |
| `GradeEditGrant` | teacher/class/subject/component, `expiresAt` | Grade access grants |
| `GradeEntry` | `status`, `isLocked`, `reviewedBy` | Gradebook / review |

### 1.2 What is enforced today

- **Server, submit only:** `assertWithinSubmissionWindow` (`services/academic/src/lib/gradeAccess.ts:140`) runs only when `status === "SUBMITTED"` in `examService.upsertGradeEntry` and `upsertComponentGradeEntry`. It checks exam end/sitting end, `Exam.gradeSubmissionDeadline`, `ExamComponent.examEndDate` and `ExamComponent.gradeSubmissionDeadline`, plus active release.
- **No draft guard:** DRAFT autosaves are accepted after the deadline (documented gap L1).
- **No read-side window state:** `getAssessmentGrades` returns only the raw component `gradeSubmissionDeadline`; `getExams`/`getExamById` return raw dates only and `getTeacherClassrooms` returns no window state at all.
- **No lock in the SPA:** the Gradebook hub, sheets and resume card never check a window. A teacher can open and edit the sheet after the deadline; only the final submit fails.
- **Bulk writes hide failures:** both bulk endpoints collect per-entry errors; after the recent fix they throw only when *nothing* saved, and the submit buttons report `failed[]`. Draft sync now keeps retryable failures pending.

### 1.3 How the Gradebook is opened today

| Entry point | Code | Current behavior |
| :-- | :-- | :-- |
| Assessment hub (class / term / assessment dropdowns) | `src/features/gradebook/Page.tsx` → `AssessmentHub` → `openAssessment` | Opens any listed assessment; no window or existence check beyond the calendar payload |
| Exam hub (exam card → classroom card) | `Gradebook Page` → `ExamHub` → `openExamClass` | Opens any exam/class; deadline is displayed on the exam card but not enforced |
| Resume last session | `AssessmentHub` "Continue grading" → `openAssessment` | No window check; a stale session can reopen a closed assessment |
| Deep link `?mode=assessment&classId&periodId&assessmentId` | `Page.tsx` deep-link effect | Requires `calendar` and the classroom/period/component to exist in hub state; otherwise a toast and nothing opens |
| Deep link `?examId&classId&mode=exam` | Same effect | Teachers are redirected to assessment mode when the exam has a component; no window check |
| Exam Details → teacher subject card | `src/features/exam-details/Page.tsx` (teacher branch) | **Already navigates** to `/{slug}/gradebook?mode=assessment&classId=…&periodId=…&assessmentId=…` (no `subjectId`) |
| Exam Details → staff subject card | Same file (admin branch) | Opens the inline exam-sheet table inside Exam Details (`handleSelectClassroom`) |

### 1.4 Staff deadline editing today

- Exams page cards show the deadline and, for `SCHOOL_ADMIN | PRINCIPAL | VPI`, an **Edit Exam** button that opens `EditExamModal` with the deadline field (`src/features/exams/Page.tsx`, `EditExamModal.tsx`).
- `examService.updateExam` rejects edits when `Exam.status === "COMPLETED"` and requires `gradeSubmissionDeadline >= endDate`. Extending a past deadline is otherwise allowed.
- The Gradebook exam hub card shows the deadline but has **no** edit/extend affordance.
- Nothing re-surfaces the extension to the teacher beyond a page reload.

### 1.5 "Assessment not created" today

- The assessment dropdown only lists `ExamComponent`s that exist in the calendar payload, so the happy path cannot select a missing assessment.
- Deep links and the resume card are **not** validated against the period: a stale `assessmentId`/`periodId` can be attempted, and `openAssessment` fails only with a generic "load period failed" toast.
- `getAssessmentGrades` validates that the component exists for the school (`404` otherwise), but does not validate that it belongs to the requested period (the API has no `periodId`).
- Nothing requires a scheduled **Exam** linked to the component: a teacher can open and grade an assessment that has no Exam sitting yet, if the component exists in the calendar.

---

## 2. Gap list

| ID | Req | Severity | Gap | Evidence |
| :-- | :-- | :-- | :-- | :-- |
| **G1** | R1 | P1 | Teacher can open and edit the gradebook after the deadline. | Hub/sheet have no window check; only submit is guarded. |
| **G2** | R1 | P1 | No effective window is resolved on reads, so the SPA cannot show or enforce it. | `getAssessmentGrades`/`getExams` return raw dates only. |
| **G3** | R1 | P1 | DRAFT writes are not window-guarded. | `gradeAccess.assertWithinSubmissionWindow` only called for `SUBMITTED`. |
| **G4** | R1 | P1 | Bulk endpoints can return 200 with partial failures; the SPA keeps a local draft for retryable failures but the sheet can still be edited past the deadline. | Recent partial fix; no window preflight. |
| **G5** | R2 | P1 | Deep link / resume can target a period or assessment that does not exist or is not in the active calendar. | `openAssessment` depends on hub state; no server validation of period. |
| **G6** | R3 | P1 | Deadline cannot be extended when the exam is `COMPLETED`; no quick extend on the Gradebook exam card. | `examService.updateExam` completed guard; ExamHub card has no action. |
| **G7** | R4 | P2 | Deep link is gated on hub state and does not carry `subjectId`; staff cards do not navigate to the Gradebook. | `openAssessment` requires `myClassrooms`/`periods`; Exam Details URLs. |
| **G8** | R1/R4 | P2 | Resume card can reopen a closed assessment; no lock badge. | `AssessmentHub` last-session block. |
| **G9** | R1 | P2 | Exam Details teacher card has no lock indication before navigating. | `exam-details/Page.tsx` subject cards. |
| **G10** | R1/R3 | P2 | Exam and component deadlines can diverge with no warning; the binding source is not shown to staff. | Two independent date editors. |

---

## 3. Target behavior

### 3.1 Window state machine (shared, pure)

```text
NOT_CREATED   the assessment (ExamComponent) does not exist / is not in the period,
              or (policy ON) no Exam is scheduled for the class
NOT_GRADED    component.isGraded === false
RELEASED      an active GradeScopeRelease covers exam/component/period
INVALID       opensAt > closesAt, or an unparseable date
UPCOMING      now < opensAt
CLOSED        closesAt != null && now > closesAt
OPEN          otherwise (no bounds also means OPEN)
```

Boundary rule: `now === closesAt` is still `OPEN` (matches the server's `now > deadline` check today).

### 3.2 Effective dates per class / subject / assessment

| Bound | Exam-linked scope | Component-only scope |
| :-- | :-- | :-- |
| `opensAt` | latest `ExamSchedule.endAt` for that class, else `Exam.endDate` | `ExamComponent.examEndDate` (null = no start gate) |
| `closesAt` | `Exam.gradeSubmissionDeadline` | `ExamComponent.gradeSubmissionDeadline` (null = no end gate) |

Precedence: class-specific Exam > component-wide Exam > `ExamComponent` dates. When several exams remain at the same specificity, the earliest `closesAt` binds and all sources are reported. If both an Exam deadline and a component deadline exist and differ by more than a threshold (e.g. 1 day), staff surfaces show a warning badge "Exam deadline differs from calendar deadline".

### 3.3 Who can open what

| Actor | State | Can open gradebook? | Sheet mode |
| :-- | :-- | :-- | :-- |
| Teacher | `OPEN` | Yes | Editable (subject to review locks) |
| Teacher | `CLOSED` / `UPCOMING` / `INVALID` / `RELEASED` / `NOT_CREATED` | **No** (R1/R2) | Locked surface with reason, dates, back link |
| Teacher | any blocked state **with** a matching `GradeEditGrant` or a reviewer-reopened cell | Yes, for the allowed cells only | Editable only where the grant/reopen matches |
| School Admin / Principal / VPI | any state | Yes (administration/review) | Window banner; writes follow existing admin rules; "Extend deadline" action visible |

---

## 4. Design

```text
Exam.gradeSubmissionDeadline ─┐
Exam.endDate / ExamSchedule ──┤
ExamComponent.examEndDate ────┼─► resolveGradeSubmissionWindow(now)   [pure]
ExamComponent.gradeDeadline ──┤        │
GradeScopeRelease ────────────┘        ├─► read APIs: submissionWindow on assessment/exam/classroom
                                      ├─► write guard: assertWithinSubmissionWindow(DRAFT|SUBMIT)
                                      └─► SPA: open lock, hub badges, staff extend, direct-entry guard
```

### 4.1 Backend (Academic)

1. **New pure helper** `services/academic/src/lib/gradeWindow.ts` (no Prisma import):
   ```ts
   export type GradeWindowState =
     | "NOT_CREATED" | "NOT_GRADED" | "RELEASED" | "INVALID" | "UPCOMING" | "CLOSED" | "OPEN";
   export type GradeSubmissionWindow = {
     state: GradeWindowState;
     opensAt: string | null;
     closesAt: string | null;
     sources: Array<"EXAM" | "COMPONENT">;
     isReleased: boolean;
     reason:
       | "OPEN" | "NO_DEADLINE" | "NOT_STARTED" | "DEADLINE_PASSED"
       | "GRADES_RELEASED" | "NOT_GRADED" | "INVALID_WINDOW"
       | "NOT_CREATED" | "EXAM_NOT_SCHEDULED";
   };
   export function resolveGradeSubmissionWindow(
     inputs: Array<{ source: "EXAM" | "COMPONENT"; opensAt?: Date | string | null; closesAt?: Date | string | null }>,
     opts: { released?: boolean; graded?: boolean; exists?: boolean; now?: Date }
   ): GradeSubmissionWindow;
   ```

2. **One server resolver** `resolveSubmissionWindow(...)` in `gradeAccess.ts` (or `gradeWindowService.ts`):
   - loads the Exam (if `examId`) and its class sitting,
   - loads the `ExamComponent` (and its linked Exams matching class/subject when no exam id was passed),
   - loads the active release for the scope,
   - calls the pure helper.
   `assertWithinSubmissionWindow` uses the same resolver (single source of truth).

3. **Write enforcement** (R1):
   - `upsertGradeEntry` / `upsertComponentGradeEntry`: run the window guard for **both** `DRAFT` and `SUBMITTED`, with `allowAfterDeadline = Boolean(matchedGrant) || wasReopened`; never bypass `RELEASED`.
   - `bulkUpsertGradeEntries` / `bulkUpsertComponentGrades`: resolve the scope once; if blocked and no possible grant/reopen exists, fail the whole request with the window error before the loop. Include `code` in each `failed[]` row. Keep the current "throw when nothing saved" rule.
   - `gradesImportService.commitImport`: preflight unique scopes and fail with the window error instead of row-by-row "saved 0".
   - Error envelope: `{ error, code: "DEADLINE_PASSED" | "WINDOW_NOT_OPEN" | "GRADES_RELEASED" | "NOT_CREATED", details: { state, opensAt, closesAt } }` from `examController`.

4. **Read payloads** (R1/R2/R4):
   | Endpoint | Addition |
   | :-- | :-- |
   | `GET /api/schools/:schoolId/gradebook/assessment-grades` | `assessment.submissionWindow`, keep `gradeSubmissionDeadline` as alias of `closesAt`; `isReopened` per cell |
   | `GET /api/exams/:id/teacher-classrooms` | `submissionWindow` per classroom (class sitting applied) |
   | `GET /api/schools/:schoolId/exams` | `submissionWindow` per exam item |
   | `GET /api/exams/:id` | `submissionWindow` |
   | `GET /api/schools/:schoolId/calendar?includeGradeWindows=1` | optional `submissionWindow` per exam component (only the Gradebook asks) |

5. **Requirement 2 server checks (existence):**
   - `getAssessmentGrades` / `getComponentGrades`: return `404 NOT_CREATED` (code) when the component does not exist for the school.
   - Accept an optional `periodId` on the assessment read/write endpoints and reject `400 ASSESSMENT_PERIOD_MISMATCH` when it does not match the component's period.
   - When the school policy `gradebookRequiresScheduledExam` is ON (default per R2), resolve an `Exam` linked to the component for the class (class-specific first, then component-wide) and return `409 EXAM_NOT_SCHEDULED` with `{ state: "NOT_CREATED" }` when none exists. Staff are exempt (they must still be able to review/extend), and existing DRAFTs remain readable through staff surfaces.

6. **Requirement 3 backend:**
   - `updateExam`: allow a deadline-only patch (`title`, `startDate`, `endDate`, `duration`, etc. omitted) when `status === "COMPLETED"`; keep rejecting structural edits. Always allow extending a past deadline. Write a `GradeAudit`/exam audit row with old/new deadline and actor (add a reason field to the quick-extend payload).
   - Keep the existing `gradeSubmissionDeadline >= endDate` rule.
   - Route access stays `SCHOOL_ADMIN | PRINCIPAL | VPI` for the card edit (matches the Exams page).

### 4.2 Frontend (SPA)

1. **Window derivation**
   - `src/features/gradebook/lib/gradeWindow.ts`: types + helpers (`isBlockedForTeacher`, `describeWindow`), mirroring the server contract but always preferring the server-provided `submissionWindow`.
   - `src/features/gradebook/hooks/useGradeWindowNow.ts`: a `Date` refreshed every 30 s and on focus/visibilitychange, so a deadline crossing locks the UI without a reload.

2. **Lock UI**
   - `GradeWindowNotice` banner (`OPEN` emerald with closing time, `UPCOMING` amber, `CLOSED` rose with lock, `RELEASED` slate, `NOT_GRADED`/`INVALID` amber, `NOT_CREATED` slate).
   - `GradebookLockedSurface`: replaces the sheet when a teacher deep-links into a blocked assessment; shows the reason, `closesAt/opensAt`, "Back to Gradebook", and for staff an "Extend deadline" button.
   - Both use i18n keys with English fallbacks.

3. **Hub enforcement (R1/R2)**
   - `AssessmentHub`: for each assessment option show a state badge and disable "Open gradebook" when blocked (unless grant/reopen). Show "Next grade entry opens …" when all are closed. The resume card is validated and disabled with a lock badge when blocked.
   - `ExamHub`: badge each exam card (`Open until`, `Closed`, `Upcoming`, `Released`), disable classroom cards when blocked. Staff see an inline **Extend deadline** action on the exam card.
   - Show the effective deadline as date **and time**, with the source (`Exam card` vs `Calendar`).

4. **Deep-link entry (R2/R4)**
   - The deep-link effect calls the assessment API directly using `classId`, `assessmentId`, `subjectId?` and optional `periodId`; hub data is used only for labels. A `404`/window error renders `GradebookLockedSurface` instead of a generic toast.
   - Carry `subjectId` in the URL from Exam Details and use it for the scope instead of deriving it from the classroom.
   - Validate `periodId` server-side (4.1.5).

5. **Exam Details direct entry (R4)**
   - Teacher subject card already navigates; add `subjectId` to the URL, a lock badge/deadline hint, and keep the direct navigation.
   - Staff subject card: navigate to the same Gradebook deep link (with `teacherId` preserved as a query hint if useful for scoping) instead of opening the inline table; keep the inline review table behind an explicit "Review inline" action if it must stay.
   - Guard the card when `examComponentId`/`periodId` are missing (show the existing "not linked" message).

6. **Staff extend deadline (R3)**
   - Reusable `ExtendDeadlineModal` (datetime-local, reason optional, shows current deadline + teacher lock state).
   - Entry points: Exams page card (next to Edit) and Gradebook `ExamHub` exam card (staff only). Calls `examsApi.updateExam(examId, { gradeSubmissionDeadline })`.
   - On success refresh exams/calendar; teachers unlock automatically because the state is derived.

---

## 5. API contract additions

```ts
export type GradeSubmissionWindow = {
  state: "OPEN" | "UPCOMING" | "CLOSED" | "RELEASED" | "NOT_GRADED" | "INVALID" | "NOT_CREATED";
  opensAt: string | null;   // ISO instant
  closesAt: string | null;  // ISO instant
  sources: Array<"EXAM" | "COMPONENT">;
  isReleased: boolean;
  reason: "OPEN" | "NO_DEADLINE" | "NOT_STARTED" | "DEADLINE_PASSED" | "GRADES_RELEASED"
        | "NOT_GRADED" | "INVALID_WINDOW" | "NOT_CREATED" | "EXAM_NOT_SCHEDULED";
};
```

All additions are additive; existing consumers of `gradeSubmissionDeadline`, `startDate`, `endDate` keep working.

---

## 6. Edge cases

| Case | Behavior |
| :-- | :-- |
| Deadline exactly now | Still open at the boundary; closes one millisecond later |
| No Exam, no component deadline | `OPEN`, no lock (preserves CA-only grading) |
| No Exam, component deadline set | Component window binds |
| Exam rescheduled after calendar deadline | Exam is authoritative; stale component deadline does not lock |
| Exam and component deadlines diverge | Exam binds; staff UI warns |
| Exam not created (R2) | Teacher blocked with "assessment not created" (missing component) or "exam not scheduled" (component exists, no linked Exam, policy ON); staff still see the calendar entry |
| Teacher with an active grant after deadline | Allowed to open/edit only the granted cells; banner explains |
| Reopened cell after deadline | Allowed for that cell only |
| Grades released | Blocked for everyone's writes; teacher read-only, staff can revoke release first |
| Deadline passes while sheet is open | Clock flips to locked: inputs disable, autosave stops, pending draft stays local, lock banner appears |
| Staff extends deadline while teacher page is open | Focus/visibility refresh (or the 30 s clock + refetch) unlocks |
| Exam `COMPLETED` and staff extends | Allowed for deadline-only patch; structural edits still rejected |
| Deep link to another year's period | `404 NOT_CREATED` with a clear message |

---

## 7. Phased implementation

| Phase | Deliverable | Estimate |
| :-- | :-- | :-- |
| **0. Rules** | `gradeWindow.ts` pure helper + unit matrix; agree precedence and boundary rules | 0.5–1 day |
| **1. Server resolver + reads** | `resolveSubmissionWindow`; `submissionWindow` on assessment/exam/classroom payloads; `isReopened`; optional calendar flag; period validation | 1.5–2 days |
| **2. Write enforcement** | Guard DRAFT + SUBMIT; bulk preflight/fail-fast; import preflight; error envelope | 1–1.5 days |
| **3. Gradebook lock UI** | `useGradeWindowNow`, `GradeWindowNotice`, `GradebookLockedSurface`, hub badges/disabled actions, resume + deep-link guards | 1.5–2 days |
| **4. Staff extend + Exam Details** | `ExtendDeadlineModal` on Exams and Gradebook cards; `updateExam` completed-patch rule; direct entry with `subjectId` for teachers and staff | 1.5 days |
| **5. Tests + docs** | Unit/wiring/service tests, manual QA matrix, update `TEACHER_GRADEBOOK_PLAN.md` and `IMPLEMENTATION_STATUS.md` | 1 day |

**Total:** ~7–9 engineering days.

---

## 8. Test plan

### Unit (pure)
`tests/grade-window.test.ts` (add to `npm run test:gradebook`):
- state matrix: exists/not-created, graded/not-graded, released, no dates, opens only, closes only, both;
- boundaries one millisecond before/at/after `opensAt` and `closesAt`;
- invalid window (`opensAt > closesAt`, unparseable date);
- precedence: class Exam > component-wide Exam > Component; multiple exams → earliest close + all sources;
- SPA mirror parity with the service helper.

### Wiring / source tests
- Assessment/Exam hub disables open when `state !== "OPEN"` and shows the notice.
- Deep link does not require hub state and renders the locked surface on window errors.
- Exam Details subject card includes `subjectId` and `assessmentId`.
- `ExtendDeadlineModal` is rendered for staff on both cards and calls `updateExam` with `gradeSubmissionDeadline`.
- Autosave `enabled` includes the window check.

### Service behavior (DB-backed / manual)
- DRAFT after deadline → `409 DEADLINE_PASSED`; before exam end → `409 WINDOW_NOT_OPEN`; released → `409 GRADES_RELEASED`; missing assessment → `404 NOT_CREATED`.
- Matching grant/reopen → write succeeds after deadline; no grant → fails.
- Bulk: all blocked → 409 (never 200); partial grant → saved rows + coded failures.
- Staff extends deadline on a `COMPLETED` exam → teacher can open again.
- Deep link to a period that does not own the component → 400.

### Manual QA matrix
| Role | Scenario | Expected |
| :-- | :-- | :-- |
| Teacher | Deadline passed, open hub | Assessment cards locked with closing time |
| Teacher | Deep link into closed assessment | Locked surface, no sheet, back link |
| Teacher | Exam not created for the period | "Assessment not created" message |
| Teacher | Grant issued after deadline | Allowed cells editable, banner shown |
| Teacher | Exams → Details → subject card | Opens that assessment + subject gradebook directly |
| Staff | Deadline passed, Exam card | Extend deadline available; extension unlocks teachers |
| Staff | Exam COMPLETED | Deadline can still be extended; other edits rejected |
| Staff | Open gradebook after deadline | Allowed with window banner |

---

## 9. Acceptance criteria

- [ ] A teacher cannot open a gradebook (hub, resume, deep link, Exam Details) when the effective window is closed, upcoming, released, invalid, or the assessment does not exist.
- [ ] With the R2 policy ON, a teacher also cannot open an assessment whose component has no scheduled Exam for their class; staff still can.
- [ ] A teacher with a matching grant or a reopened cell can still open and edit only the allowed cells.
- [ ] Deadline crossing while the sheet is open locks the UI and keeps the pending draft local.
- [ ] No DRAFT or SUBMITTED write is accepted outside the window (grant/reopen excepted); released scopes are never writable.
- [ ] A bulk request that saved nothing never returns 200; partial failures carry codes.
- [ ] Staff can extend the deadline from the Exams card and the Gradebook exam card, including for past deadlines and COMPLETED exams, and teachers unlock without logging out.
- [ ] Exam Details subject cards deep-link to the exact assessment + subject gradebook (teachers, and staff consistently).
- [ ] Exam/Component deadline divergence is visible to staff.
- [ ] Existing gradebook, grade-review, grant, import and release tests still pass.

---

## 10. Decisions and open questions

| # | Decision | Recommendation |
| :-- | :-- | :-- |
| D1 | Closed window = block opening vs read-only | **Block for teachers** per R1; staff keep read/admin access. Members with grants/reopens still open. |
| D2 | Exam vs Component deadline precedence | Exam authoritative when linked; component only when no applicable Exam |
| D3 | Multiple linked Exams | Most specific class match; otherwise earliest close, all sources shown |
| D4 | R2 stricter reading: require a scheduled Exam, not only the ExamComponent? | Covered by the `gradebookRequiresScheduledExam` policy, **default ON** per R2; schools that grade CA-only assessments can turn it off. |
| D5 | Should staff be able to write grades after the deadline without a grant/reopen? | Keep current admin behavior for now; revisit with an audited override |
| D6 | Where should the quick extend live? | Both Exams card and Gradebook exam hub card; same modal and API |
| Q1 | Should the teacher see past released grades after lock? | Yes, via the family/staff grade views; the gradebook surface stays locked. |
| Q2 | Should the lock apply to VPA/Registrar? | They cannot write grades today; keep them read-only and out of the extend action. |
