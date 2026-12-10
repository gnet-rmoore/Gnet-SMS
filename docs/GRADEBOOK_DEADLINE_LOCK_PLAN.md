# Gradebook Deadline Lock and Submission-Window Availability

> **Status:** Proposed (plan only, no behavior changed)
> **Date:** 2026-12-10
> **Scope:** Teacher gradebook lock when a grade-submission deadline is reached, derived from the Exam window (Exam card / scheduling) or the Academic Calendar ExamComponent, and auto-unlock when another assessment's submission window is open/eligible
> **Owning services:** Academic (grade windows, grade writes), frontend-spa (Gradebook, Exam Details, Exams list)
> **Companion:** `docs/EXAM_GRADE_LIFECYCLE_PRODUCTION_READINESS_PLAN.md` (§3.2 W5, §4.3, §8.3), `docs/TEACHER_GRADEBOOK_PLAN.md`, `docs/GRADE_EDIT_ACCESS_GRANT_PLAN.md`, `docs/GRADE_REVIEW_PLAN.md`

---

## 0. Executive summary

The app already stores both deadline sources:

- `Exam.gradeSubmissionDeadline` (set when an exam is scheduled; shown on the Exam card), and
- `ExamComponent.gradeSubmissionDeadline` (set in Academic Calendar → Step 3; returned by `GET /api/schools/:schoolId/calendar`).

Today those dates are mostly **display-only**:

- The server enforces the window only when a grade is **submitted** (`status === "SUBMITTED"`), not when a draft is autosaved.
- The gradebook sheet, the hub, Exam Details, and the Exams list do not disable editing when the window is closed.
- Bulk grade endpoints swallow window failures into a per-entry `failed` array with HTTP 200, so the SPA marks an unsaved draft as synced.
- There is no read-side window state, so the UI cannot explain why something is locked or when it will open again.

This plan adds **one derived submission-window state** (no new database columns), exposes it on gradebook read APIs, enforces it on every teacher grade write (draft and submit), and uses it to lock the gradebook UI read-only until a scope is open or otherwise eligible (grant/reopen). Because the state is derived from `now`, the gradebook **auto-unlocks** when the next assessment window opens; nothing has to be flipped in the database.

---

## 1. Requirement interpretation

> "If the deadline for grades submission is reached (according to Exam card or when the exam was created), the teacher's gradebook should lock until there is an available exam with eligible or open grade submission period available."

| Term | Interpretation in this plan |
| :--- | :--- |
| **Deadline reached** | `now > closesAt`, where `closesAt` is the effective grade-submission deadline for that class/subject/assessment. Exactly at the deadline is still allowed, matching today's `now > deadline` check. |
| **Exam card deadline** | `Exam.gradeSubmissionDeadline` (the value shown on the Exams list card and set in Schedule/Edit Exam). |
| **Exam created / calendar deadline** | `ExamComponent.gradeSubmissionDeadline` set in Academic Calendar Step 3. When a scheduled Exam is linked to the component, the Exam is authoritative (see §3.3). |
| **Gradebook locks** | No teacher edits, no autosave to server, no submit, no incomplete toggle for that assessment. Grades remain **visible read-only**; the book is never hidden. |
| **Eligible / open submission period** | The window is open (`opensAt <= now <= closesAt`), the scope is not released, and the teacher is assigned to the class. A matching grade-edit grant or a reviewer-reopened entry makes a closed scope eligible again for the allowed cells only. |
| **Until there is an available exam** | The lock is derived at read time from dates, never persisted. A background clock re-renders the UI when `opensAt` passes, and a focus/visibility refresh picks up newly created or edited exams. |
| **Teacher** | `TEACHER` (and co-teachers). Admin review/reopen and admin gradebook surfaces keep their existing powers and are only made aware of the window. |

**Per-assessment, not one global switch.** A teacher can have one closed assessment and another open one. The closed sheet locks; the open one stays usable. The hub shows an aggregate "no grade entry available" state only when every assessment is locked.

---

## 2. Current implementation review (verified)

### 2.1 Where the dates live

| Model | Field | Notes |
| :--- | :--- | :--- |
| `Exam` (`services/academic/prisma/schema.prisma:88`) | `gradeSubmissionDeadline` (required), `startDate`, `endDate`, `examComponentId`, `isGradesReleased` | The Exams list card shows the deadline (`src/features/exams/Page.tsx:632-639`). |
| `ExamComponent` (`:61`) | `examStartDate`, `examEndDate`, `gradeSubmissionDeadline` (optional), `isGraded` | Set by Academic Calendar Step 3 (`src/features/academic-calendar/components/SetupStep3Exams.tsx:461-466`). |
| `ExamSchedule` (`:153`) | `examId`, `classId`, `startAt`, `endAt` | Per-class sitting; the real opening time when present. |
| `GradeScopeRelease` (`:1253`) | `scopeType`, `scopeId`, `status` | Active release freezes the scope. |
| `GradeEditGrant` (`:639`) | teacher, class, subject, component, `expiresAt` | Explicit after-deadline edit access. |
| `GradeEntry` | `status`, `isLocked`, `reviewedBy` | `reviewedBy` on a `DRAFT` row marks a reviewer reopen. |

### 2.2 What already works

- `services/academic/src/lib/gradeAccess.ts:140` `assertWithinSubmissionWindow` resolves the exam/sitting end and checks the exam and component deadlines. It also refuses a released scope.
- `assertWithinSubmissionWindow` is called on **submit** in both write paths:
  - `examService.upsertGradeEntry` (`examService.ts:1546-1557`)
  - `examService.upsertComponentGradeEntry` (`examService.ts:2332-2343`)
- `allowAfterDeadline` is already wired for a matching grant or a reviewer-reopened entry; `assertScopeNotReleased` still runs for those.
- The assessment read payload already returns `assessment.gradeSubmissionDeadline` (`examService.getAssessmentGrades`, `examService.ts:2118`), and `src/features/gradebook/api.ts:54` types it.
- The Gradebook page already loads everything needed for a client-side view: `exams` (with deadlines), `calendar` periods/components (with deadlines), and `mineGrants` (`src/features/gradebook/Page.tsx:113-167`).
- Grants already have a UI banner and per-cell matcher (`src/lib/gradeEditGrant.ts`).

### 2.3 Gaps found

| ID | Severity | Gap | Evidence |
| :--- | :--- | :--- | :--- |
| **L1** | P1 | Draft autosave is not window-guarded; a teacher can keep writing after the deadline (only submit fails). | `examService.ts:2332` and `:1546` guard only `status === "SUBMITTED"`. |
| **L2** | P1 | Bulk endpoints return HTTP 200 even when every entry failed (deadline, lock, etc.), so the SPA treats the draft as synced. | `examService.bulkUpsertComponentGrades` `:2515-2578`; `bulkUpsertGradeEntries` `:1735-1804`; `syncGradebookDraftToServer` `gradebookBackgroundSync.ts:86-127`. |
| **L3** | P1 | No window state on reads; the UI cannot disable cells or explain a lock. | `getAssessmentGrades` returns only the raw deadline; `getExams` returns raw dates. |
| **L4** | P1 | No lock in the sheets. Inputs, incomplete toggle, submit, and Sync Now stay enabled after the deadline. | `GradebookAssessmentSheet.tsx:345-494`, `GradebookSheet.tsx:42-47`, `GradebookToolbar.tsx:82-91`. |
| **L5** | P1 | The hub shows a deadline date (exam mode) or nothing (assessment mode) but no open/locked/upcoming state. | `Page.tsx:1010-1015`, `AssessmentHub` `:1066-1335`. |
| **L6** | P2 | Exam Details inline grade inputs ignore the exam deadline. | `src/features/exam-details/Page.tsx:720-727`. |
| **L7** | P2 | Calendar validation allows a component deadline before its exam end, creating an impossible window. | `src/features/academic-calendar/utils.ts:396-400` checks only the exam start. |
| **L8** | P2 | Reopened cells are not identifiable in the assessment payload, so a UI lock would hide a cell the server still allows. | `getAssessmentGrades` `:2032-2042` omits `reviewedBy`/reopened state. |
| **L9** | P2 | No time-based refresh: if the deadline passes (or the next window opens) while the page is open, nothing changes until a reload. | No clock in `gradebook/Page.tsx`. |
| **L10** | P3 | Deadline is displayed as a date only, not date+time, so "locked today" is ambiguous. | `Page.tsx:1013`. |

The broader lifecycle plan already records the same UI gap as **W5** and the write-path gaps as **W1-W8** (`docs/EXAM_GRADE_LIFECYCLE_PRODUCTION_READINESS_PLAN.md`). This plan is the focused, shippable slice for the teacher gradebook lock.

---

## 3. Target behavior

### 3.1 Derived state machine

```text
NOT_GRADED   component.isGraded === false
RELEASED     an active GradeScopeRelease covers the scope (or legacy Exam.isGradesReleased)
INVALID      opensAt > closesAt, or an unparseable date
UPCOMING     now < opensAt
CLOSED       closesAt != null && now > closesAt
OPEN         otherwise (opensAt <= now <= closesAt, or missing bounds)
```

| State | Editable by teacher? | Sheet | Hub |
| :--- | :--- | :--- | :--- |
| `OPEN` | Yes (subject to per-cell review locks) | Normal, green/neutral banner "Closes {date time}" | "Open" badge |
| `UPCOMING` | No | Read-only, amber banner "Opens {date time}" | "Opens {date}" badge |
| `CLOSED` | No, unless a grant/reopened cell | Read-only, rose banner "Submission closed {date time}" + lock icon | "Locked" badge |
| `RELEASED` | No (grant cannot bypass release) | Read-only, slate banner "Grades released" | "Released" badge |
| `NOT_GRADED` | No | Read-only notice | Hidden or "Not graded" |
| `INVALID` | No | Read-only, amber banner "Window misconfigured — contact admin" | Warning badge |

`canEnter` is deliberately not a single server boolean for the whole sheet: a grant may allow only CA columns or only Incomplete cells. The window exposes `state`, `opensAt`, `closesAt`, `sources`, `isReleased`; the existing grant matcher decides per cell.

### 3.2 Eligibility rules

1. Never editable when `RELEASED`, `NOT_GRADED`, `INVALID`.
2. Never editable before `opensAt`; a grant does not bypass the start (matches today's guard).
3. Editable when `OPEN`, except cells already `SUBMITTED`/`ACCEPTED`/`isLocked`.
4. When `CLOSED`, editable only when:
   - a matching `GradeEditGrant` allows that cell (CA / Incomplete scope), or
   - the cell is a reviewer reopen (`status === "DRAFT" && reviewedBy`).
5. Admin review, reopen, and release are not governed by this lock.

### 3.3 Effective dates and precedence

Resolve per class/subject/assessment:

| Bound | Exam window | Component window (no applicable Exam) |
| :--- | :--- | :--- |
| `opensAt` | latest `ExamSchedule.endAt` for this class, else `Exam.endDate` | `ExamComponent.examEndDate` (null = no start gate) |
| `closesAt` | `Exam.gradeSubmissionDeadline` | `ExamComponent.gradeSubmissionDeadline` (null = no end gate) |

**Precedence:** a class-specific linked Exam > a component-wide linked Exam > the ExamComponent's planned dates. A scheduled Exam is the real sitting and is already treated as authoritative by the calendar service (`calendarService.ts:174-180, 219-222`). If several exams remain at the same specificity, the **earliest `closesAt`** wins and every contributing source is reported; the UI shows the binding one.

> **Rejected alternative:** taking `min()` of Exam and Component deadlines. It is safe, but a stale calendar deadline would keep the gradebook locked even after the Exam was rescheduled, which contradicts "unlock when an available exam exists". The trade-off is documented and the admin UI should warn when the two deadlines diverge (see Phase 4).

If there is no Exam and no Component deadline, the state is `OPEN` with `closesAt = null` (no lock). This preserves current behavior for ungraded/undated activities.

### 3.4 Auto-unlock

The lock is computed from `now` on every render/request. No `isLocked` flag is written for the deadline. When `now` crosses the next `opensAt`, a client clock re-renders the hub and sheet. When an admin changes a deadline or creates an exam, a focus/visibility refetch picks it up. The teacher's page therefore unlocks without a logout or manual refresh.

---

## 4. Design overview

```text
Exam.gradeSubmissionDeadline ─┐
Exam.endDate / ExamSchedule ──┤
ExamComponent.examEndDate ────┼─> resolveGradeSubmissionWindow(now)
ExamComponent.gradeDeadline ──┤        (pure, shared rules)
GradeScopeRelease ────────────┘
        │
        ├─> read APIs: assessment.submissionWindow / exam.submissionWindow
        │        └─> SPA: hub badges, sheet lock banner, disabled cells, aggregate lock
        │
        └─> write guard: assertWithinSubmissionWindow (draft + submit)
                 └─> 409 { code: DEADLINE_PASSED | WINDOW_NOT_OPEN | GRADES_RELEASED }
```

**No schema migration.** The existing dates, releases, grants, and `reviewedBy` are enough. A persisted deadline-lock column is explicitly rejected: it would need a cron job to flip both ways and could get stuck.

---

## 5. Backend changes

### 5.1 New pure helper

`services/academic/src/lib/gradeWindow.ts` (new, no Prisma import):

```ts
export type GradeWindowState =
  | "NOT_GRADED" | "RELEASED" | "INVALID" | "UPCOMING" | "CLOSED" | "OPEN";

export type GradeWindowInput = {
  source: "EXAM" | "COMPONENT";
  opensAt?: Date | string | null;
  closesAt?: Date | string | null;
  released?: boolean;
  graded?: boolean;
};

export type GradeSubmissionWindow = {
  state: GradeWindowState;
  opensAt: string | null;
  closesAt: string | null;
  sources: Array<"EXAM" | "COMPONENT">;
  isReleased: boolean;
  reason:
    | "OPEN" | "NO_DEADLINE" | "NOT_STARTED" | "DEADLINE_PASSED"
    | "GRADES_RELEASED" | "NOT_GRADED" | "INVALID_WINDOW";
};

export function resolveGradeSubmissionWindow(
  inputs: GradeWindowInput[],
  now?: Date
): GradeSubmissionWindow;
```

Rules: released wins, then not-graded, then parse dates, then `opensAt > closesAt` = `INVALID`, then compare to `now`. Boundary: `now === closesAt` is `OPEN`; `now === opensAt` is `OPEN`.

### 5.2 One server resolver in `gradeAccess.ts`

Refactor `services/academic/src/lib/gradeAccess.ts`:

```ts
export async function resolveSubmissionWindow(opts: {
  prisma: any;
  schoolId?: string | null;
  examId?: string | null;
  examComponentId?: string | null;
  classId?: string | null;
  subjectId?: string | null;
  now?: Date;
}): Promise<GradeSubmissionWindow>;
```

It loads:

1. The `Exam` (if `examId`) and its class sitting (`ExamSchedule` where `examId` + `classId`, latest `endAt`).
2. The `ExamComponent` (if `examComponentId`) and any linked Exams matching the context:
   - `examComponentId = component.id`,
   - `classId = classId` first, then `classId = null`,
   - `subjectId` match preferred but not required,
   - also include exams referenced by existing `GradeEntry.examId` for this class/subject/component.
3. `activeReleaseForScope()` (export it from this module or move it to `gradeReleaseService`).
4. Calls `resolveGradeSubmissionWindow()`.

`assertWithinSubmissionWindow` then:

- uses the same resolver (single source of truth),
- keeps `allowAfterDeadline` for grant/reopen,
- always calls `assertScopeNotReleased`,
- throws `{ status: 409, code: "WINDOW_NOT_OPEN" | "DEADLINE_PASSED" | "GRADES_RELEASED", details: { state, opensAt, closesAt } }`.

Add `intent: "DRAFT" | "SUBMIT"` for logging/audit, but the window rule is the same for both. The intent is useful when the UI message differs ("saving draft" vs "submitting").

### 5.3 Read payloads

| Endpoint | Addition |
| :--- | :--- |
| `GET /api/schools/:schoolId/gradebook/assessment-grades` | `assessment.submissionWindow`; keep `assessment.gradeSubmissionDeadline` as an alias for `closesAt` for one release cycle; add `isReopened` to each cell. |
| `GET /api/schools/:schoolId/gradebook/component-grades` | Keep the array shape; add the window to a sibling endpoint or response envelope only if a caller needs it (no SPA caller today). |
| `GET /api/schools/:schoolId/exams` | `submissionWindow` per exam item (class-agnostic: `Exam.endDate` + deadline + release). |
| `GET /api/exams/:examId` | `submissionWindow` (class-agnostic) and keep raw dates. |
| `GET /api/exams/:examId/teacher-classrooms` | Optional `submissionWindow` per classroom (uses that class's sitting). Recommended so the exam hub can badge each class. |
| `GET /api/schools/:schoolId/calendar?includeGradeWindows=1` | Optional `submissionWindow` on each `examComponents[]` item, batched. Only the Gradebook requests this flag, so other calendar consumers pay nothing. |

`getAssessmentGrades` already loads the component; add the linked-exam/release resolution once per request.

### 5.4 Write enforcement

In `services/academic/src/services/examService.ts`:

| Path | Change |
| :--- | :--- |
| `upsertGradeEntry` (`:1410+`) | Call the window guard for **both** `DRAFT` and `SUBMITTED`, after grant/reopen resolution. Keep `allowAfterDeadline = Boolean(matchedGrant) || wasReopened`. |
| `upsertComponentGradeEntry` (`:2189+`) | Same change at `:2332-2343`. |
| `bulkUpsertGradeEntries` (`:1735+`) | Preflight the scope window once. If it is closed/upcoming/released and no potentially matching grant exists, throw 409 before the loop. If grants exist, proceed per entry. If nothing was saved and every failure is a window error, throw the first window error instead of returning 200. |
| `bulkUpsertComponentGrades` (`:2515+`) | Same preflight/fail-fast. Include `code` in each `failed[]` row. |
| `gradesImportService.commitImport` | It calls `upsertComponentGradeEntry` with `DRAFT`; after this change an import after the deadline fails per row unless a grant applies. Add a preflight over unique scopes and a top-level error so the UI does not report "saved 0" row by row. |
| `onlineExamService.pushAttemptToGradebook` | Manual pushes already call the guard; auto-posts intentionally remain system writes (see §12). |

Grant/reopen exceptions are preserved exactly: they may bypass the deadline, never the release, never the start.

### 5.5 Error envelope

`services/academic/src/controllers/examController.ts` currently drops `err.code` on the grade endpoints (`:264-279`, `:281-333`). Add:

```json
{ "error": "Grade submission deadline has passed for Mid-Term Exam", "code": "DEADLINE_PASSED",
  "details": { "state": "CLOSED", "opensAt": "2026-12-01T08:00:00.000Z", "closesAt": "2026-12-08T23:59:00.000Z" } }
```

so `src/services/api.ts` can populate `ApiError.code` and the SPA can map it to the lock UI instead of a generic toast.

---

## 6. API contract

```ts
export type GradeSubmissionWindow = {
  state: "OPEN" | "UPCOMING" | "CLOSED" | "RELEASED" | "NOT_GRADED" | "INVALID";
  opensAt: string | null;   // ISO instant
  closesAt: string | null;  // ISO instant
  sources: Array<"EXAM" | "COMPONENT">;
  isReleased: boolean;
  reason: "OPEN" | "NO_DEADLINE" | "NOT_STARTED" | "DEADLINE_PASSED"
        | "GRADES_RELEASED" | "NOT_GRADED" | "INVALID_WINDOW";
};
```

Backward compatibility: all new fields are additive. Existing consumers of `gradeSubmissionDeadline`, `startDate`, `endDate` are untouched.

---

## 7. Frontend changes

### 7.1 Types and API

- `src/features/gradebook/api.ts`: add `GradeSubmissionWindow`, `submissionWindow` to `AssessmentGradesPayload.assessment`, and `isReopened` to `AssessmentGradeCell`.
- `src/features/exams/types.ts`: add `submissionWindow` to the exam types.
- Keep optional fields so an older API cannot crash the SPA.

### 7.2 Clock hook

`src/features/gradebook/hooks/useGradeWindowNow.ts` (new):

- returns a `Date` updated every 30 seconds,
- also updates on `focus` and `visibilitychange`,
- used by the hub and sheets so a deadline crossing or window opening re-renders immediately.

### 7.3 Lock notice component

`src/features/gradebook/components/GradeWindowNotice.tsx` (new):

- `state`, `opensAt`, `closesAt`, optional `grantBanner`, `className`.
- Icon + tone per state (`OPEN` emerald, `UPCOMING` amber, `CLOSED` rose with `Lock`, `RELEASED` slate, `INVALID` amber).
- Always renders a date **and time** (`toLocaleString`), with a `title` of the full ISO instant.
- For `CLOSED`, says when the next window opens if known: "Next grade entry opens {date}" (passed in from the hub).
- All copy through i18n.

### 7.4 Assessment sheet (`GradebookAssessmentSheet.tsx`)

New props: `submissionWindow`, `now`, `nextOpeningAt?`.

- Render `GradeWindowNotice` above the toolbar.
- `cellEditable` (from `Page.tsx`) returns false when the window is not `OPEN`, unless the grant matcher or `cell.isReopened` allows that cell.
- `onToggleIncomplete` disabled unless a grant covers INCOMPLETE and the window allows it.
- Pass `submitDisabled` to `GradebookToolbar` when not editable.
- Hide/disable **Sync Now** while locked; show "Saved on this device" if a pending draft exists.

### 7.5 Exam sheet (`GradebookSheet.tsx`) and toolbar

- Add `submissionWindow`, `now` to `GradebookSheet`; same notice and `readOnlyAll` behavior (the prop already exists at `:39`).
- `GradebookToolbar`: add a `windowNotice?: ReactNode` slot; keep `submitDisabled`; disable Sync Now when the window is closed and there is nothing eligible to sync.
- `ExamGradeEntryPanel`: pass the exam window (fetch from the exam payload) and disable autosave when locked.

### 7.6 Gradebook page (`Page.tsx`)

- Fetch exams/calendar as today; derive windows from the API fields (server-provided) and `useGradeWindowNow`.
- `openAssessment` / `openExamClass`: keep opening locked assessments read-only (teachers still need to see past grades); do not clear the selected scope.
- `assessmentCellEditable`: add the window check before the existing grant check.
- `assessmentAutosave.enabled`: `Boolean(assessmentScope) && hubMode === "assessment" && windowEditable`.
- `handleAssessmentSubmit` / `handleExamSubmit`: early return with a lock toast if not editable.
- `AssessmentHub`:
  - badge each assessment (`Open until …`, `Locked`, `Opens …`, `Released`),
  - aggregate notice when no assessment is open: "Grade entry is locked. Next window opens {date}." or "No grade-entry window is currently available.",
  - keep the select fields usable; the Open button label becomes "View gradebook" when locked.
- `ExamHub`: badge each exam card with its state and show date+time; classroom cards inherit the exam state.
- Resume/last session: if the saved session is locked, show it with a lock badge and open it read-only.

### 7.7 Autosave and background sync

`useGradebookAutosave`:

- keep the latest `enabled` in a ref; `flush()` checks it at call time and cancels a pending debounce when it flips to false,
- add `"locked"` to `SyncStatus` (or a separate `lockReason`) so the chip says "Locked" rather than "Error",
- on a `DEADLINE_PASSED` / `WINDOW_NOT_OPEN` / `GRADES_RELEASED` error, keep the local draft pending, do not retry in a loop, and surface the window notice.

`gradebookBackgroundSync`:

- throw when a bulk response has `saved === 0 && failed.length > 0` (see L2),
- keep failed drafts pending instead of marking them synced,
- do not clear local storage on lock.

### 7.8 Exam Details and Exams list

- `src/features/exam-details/Page.tsx`: show the window notice and disable the inline grade inputs when locked/released (`:720-727`).
- `src/features/exams/Page.tsx`: show a lock/open/upcoming badge on each exam card next to the deadline (`:632-639`), using date+time.

### 7.9 i18n

Add under `pages.gradebook` in `src/i18n/catalogs/en.ts` (other locales fall back to English):

```text
window.open: "Grade entry open · closes {{date}}"
window.upcoming: "Grade entry opens {{date}}"
window.closed: "Grade submission closed {{date}}"
window.released: "Grades released · editing is disabled"
window.notGraded: "This assessment is not graded"
window.invalid: "The grade window is misconfigured · contact your administrator"
window.noDeadline: "Grade entry open · no deadline set"
window.nextOpening: "Next grade entry opens {{date}}"
window.noOpenAssessment: "No grade-entry window is currently available."
window.readOnlyHint: "You can still view grades, but edits are locked."
window.pendingDraft: "Your unsaved draft is stored on this device and will sync when grade entry reopens."
window.grantOverride: "Special edit access is active for this assessment."
```

---

## 8. Edge cases

| Case | Behavior |
| :--- | :--- |
| Deadline exactly now | Open at the boundary (`now > closesAt` is the close test), matching the server today. |
| No Component deadline, linked Exam has one | Exam deadline applies. |
| No deadline at all | Open, `closesAt: null`, no lock. |
| Component deadline before exam end | `INVALID`, locked, admin message. Tighten Calendar validation (§ Phase 4). |
| Exam rescheduled after Component deadline | Exam is authoritative, so the new Exam deadline governs. |
| Exam has no sitting for the class | Use `Exam.endDate`. |
| Sitting exists for another class only | Do not use it; fall back to `Exam.endDate`. |
| Released scope | Locked regardless of dates or grants. |
| Grant active after deadline | Cells allowed by the grant remain editable; banner says so. |
| Reopened entry after deadline | That cell remains editable (`isReopened`), others stay locked. |
| Deadline passes while typing | Clock flips the sheet to locked; pending edits stay local, autosave stops. |
| Offline draft from before the deadline | Kept locally; sync fails with a lock reason after the deadline; it syncs when the window reopens or a grant is issued. |
| New exam created while page open | Focus/visibility refresh reloads the hub; the clock unlocks at `opensAt`. |
| Multiple linked Exams | Most specific class match wins; otherwise the earliest close is shown as binding and all sources are listed. |
| Admin editing after deadline | Same window guard as today; admins can reopen a grade (which sets `reviewedBy`) or issue a grant. Release/revoke is unchanged. |

---

## 9. Phased implementation

| Phase | Deliverable | Estimate |
| :--- | :--- | :--- |
| **0. Rules + helper** | `gradeWindow.ts` pure state machine; unit matrix; agree precedence (§3.3). | 0.5–1 day |
| **1. Server resolver + read payloads** | `resolveSubmissionWindow` in `gradeAccess.ts`; `assessment.submissionWindow`; `isReopened`; `submissionWindow` on exam list/detail; optional calendar flag. | 1.5–2 days |
| **2. Write enforcement** | Guard drafts and submits; bulk preflight/fail-fast; import preflight; controller error envelope. | 1–1.5 days |
| **3. Sheet lock UI** | `useGradeWindowNow`, `GradeWindowNotice`, Assessment/Exam sheets, toolbar, autosave lock handling. | 1.5–2 days |
| **4. Hub + adjacent surfaces** | AssessmentHub/ExamHub badges and aggregate lock, resume, Exam Details inputs, Exams list badge, calendar validation fix. | 1.5–2 days |
| **5. Tests, docs, rollout** | Full matrix, wiring tests, manual QA, update `TEACHER_GRADEBOOK_PLAN.md` and `IMPLEMENTATION_STATUS.md`. | 1 day |

**Total:** ~7–10 engineering days.

---

## 10. Test plan

### Unit (pure)

`tests/grade-window.test.ts` (new; add to `npm run test:gradebook`):

- state matrix: graded/not graded, released, no dates, opens only, closes only, both;
- boundaries: one millisecond before/at/after `opensAt` and `closesAt`;
- invalid window (`opensAt > closesAt`, unparseable date);
- precedence: class Exam > component-wide Exam > Component; multiple exams → earliest close + all sources;
- parity: the SPA mirror and the service helper return the same result for the same matrix (if the logic is duplicated).

### Wiring / source tests

- `GradebookAssessmentSheet` receives and renders the window notice; score inputs and submit are disabled when locked.
- `Page.tsx` autosave `enabled` includes the window check; `assessmentCellEditable` checks the window before grants.
- `gradebookBackgroundSync` throws on `saved === 0 && failed.length`.
- Exam Details inputs are disabled when the exam window is closed.

### Service behavior (manual or DB-backed)

- DRAFT write after deadline → 409 `DEADLINE_PASSED`; before exam end → 409 `WINDOW_NOT_OPEN`; released → 409 `GRADES_RELEASED`.
- Matching CA/Incomplete grant → write succeeds after deadline; without grant → fails.
- Reopened entry → write succeeds after deadline.
- Bulk: all entries after deadline → 409 (not 200); partial grant → saved rows and coded failures.
- Import after deadline → top-level lock error, no partial silent save.
- `assessment-grades` returns the expected `state` for open/upcoming/closed/released and the correct `closesAt` source.

### Manual QA matrix

| Role | Scenario | Expected |
| :--- | :--- | :--- |
| Teacher | Open an assessment before `opensAt` | Read-only, "Opens …", no autosave |
| Teacher | Grade inside the window, let the deadline pass while open | Inputs lock, draft kept, "Closed …" |
| Teacher | Open another assessment whose window is open | Fully editable; aggregate lock not shown |
| Teacher | All assessments closed | Hub says "No grade-entry window…"; sheets read-only |
| Teacher | Grant issued | Allowed cells editable; banner visible |
| Teacher | Reopened cell | Only that cell editable |
| Admin | Release grades | Teacher sheet says Released; grant cannot bypass |
| Admin | Extend the Exam deadline | Teacher unlocks after refresh |
| Admin | Create a later exam/component | Teacher auto-unlocks when its window opens |

---

## 11. Acceptance criteria

- [ ] A teacher can never write a DRAFT or SUBMITTED grade outside the effective window, except via a matching grant or a reviewer reopen.
- [ ] Released scopes are never writable, even with a grant.
- [ ] The gradebook sheet is read-only (inputs, incomplete toggle, submit, sync) whenever the window is not open/eligible, and shows why plus when it will open.
- [ ] The hub shows per-assessment state and an aggregate lock when nothing is open.
- [ ] The lock/unlock is derived from `now`; no manual action is needed when the next window opens.
- [ ] A bulk request that saved nothing never returns 200.
- [ ] Exam Details and the Exams list show the same state as the Gradebook.
- [ ] No schema migration is required.
- [ ] Existing gradebook, grade-review, grant, and release tests still pass.

---

## 12. Out of scope / follow-ups

- **Release workflow overhaul** (first-class `GradeScopeRelease` UI, readiness, revoke): `docs/EXAM_GRADE_LIFECYCLE_PRODUCTION_READINESS_PLAN.md`.
- **Timezone normalization** of `datetime-local` inputs: that plan's W2. This plan compares ISO instants; it does not change input parsing.
- **Reminder notifications** before the deadline (email/in-app). Could reuse Comms later.
- **Online auto-post**: intentionally a system write at attempt finalization; it must not touch a released scope (already handled). It is not a teacher edit and is not blocked by the teacher window.
- **Admin override with a reason/audit** beyond grants and reopen. If the school wants admins to edit after the deadline without reopening, add an audited override in a follow-up.
- **Persisting a deadline-lock flag**: rejected; derived state avoids stuck locks.

---

## 13. Decisions and open questions

| # | Decision | Recommendation |
| :--- | :--- | :--- |
| D1 | Lock = read-only vs hidden | **Read-only.** Teachers must still see past grades and feedback. |
| D2 | Exam vs Component deadline precedence | **Exam authoritative when linked**; component only when no applicable Exam (§3.3). |
| D3 | Multiple linked Exams | Most specific class match; otherwise earliest close, all sources listed. |
| D4 | Grants after deadline | **Keep** the existing CA/Incomplete grant and reopen behavior; they make a scope "eligible" again. |
| D5 | Locked hub actions | Keep navigation; the sheet opens read-only and the CTA changes to "View gradebook". |
| Q1 | Should admins bypass the window for their own grade entry? | Current behavior blocks them too; they can reopen or grant. Decide before Phase 2 if an audited admin override is wanted. |
| Q2 | Should the hub hide closed assessments by default? | Recommendation: no; show them with a lock badge and an "Only open" filter later. |
