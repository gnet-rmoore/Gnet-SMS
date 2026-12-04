# Parent Access and Exam Operations — Implementation Plan

**Status:** Core implementation is present on this branch. Production rollout remains gated on the Academic SQL migration, configured Finance clearance templates, and deployment validation.
**Scope:** Confirm and complete Parent Access navigation, reset-password authorization, and bounded directory loading; reorganize the Exam Details page; replace Manage Schedule with a professional drawer; prevent schedule/resource conflicts; add reviewed automatic scheduling; and generate financially eligible student seating and admit cards.

## 1. Executive summary

The current Exam Details page combines exam metadata, online/proctoring actions, class selection, grade entry, results, and scheduling controls in a long page. The scheduling dialog is a basic modal containing a schedule list and entry form. Some groundwork exists for seating and admit cards, but the workflow is not connected end-to-end.

This plan covers two related school-admin workstreams. Parent Access is an independent page-level scope; exam scheduling, seating, and admit cards form one coherent exam-operations workflow:

1. Keep the Parent Access sidebar label clear and consistent, permit only School Admin and IT Admin to reset parent passwords, and ensure the directory is paged at the API/database boundary.
2. Reorganize Exam Details into a clear, role-aware information architecture without removing existing grade, paper, online-exam, results, or release workflows.
3. Replace the Manage Schedule modal with a responsive right-side drawer for viewing and editing sittings, assigning venues and proctors, reviewing conflicts, and requesting auto-schedule suggestions.
4. Make the server—not just the UI—the authority for class, student, venue, and proctor conflict checks, including simultaneous submissions.
5. Generate reviewable schedule proposals that fill available slots but do not silently commit a timetable.
6. Connect exam schedule/class rosters to Finance’s authoritative clearance rules, then use an Academic-owned offline-exam engine to allocate seats only to eligible students and issue verifiable admit cards from those allocations.

## 2. Goals and non-goals

### Goals

- Preserve the `/parents` route while making its sidebar name read “Parent Access” in the active locale.
- Restrict parent password resets to School Admin and IT Admin for parent accounts in the actor’s own school, enforced both in the UI and Identity API.
- Keep parent directory reads bounded and searchable; never fetch the entire parent population just to render the first page.
- Make the most important exam information easy to scan and less visually crowded.
- Make schedules easy to inspect, create, adjust, and assign proctors from an accessible drawer.
- Prevent overlapping use of a class/cohort, student, physical room, or proctor.
- Offer safe automatic schedule proposals that respect configured constraints and existing commitments.
- Generate deterministic, unique seat numbers for each student assigned to a specific offline written sitting (including essay papers) or physical hybrid sitting.
- Issue printable individual and batch admit cards only to financially eligible students, with an auditable verification path.
- Preserve existing delivery-mode behavior, exam-paper workflows, online-exam authoring, grading, results, and role protections.

### Non-goals for the first release

- Replacing the school calendar, general timetable, or classroom-service scheduling system.
- Automatically changing exam papers, question content, delivery mode, or exam duration.
- Treating an admit card as a payment, waiver, or mechanism for changing a student’s financial ledger.
- Promising that a web-only card QR can be verified without connectivity unless an offline verification design is separately approved.
- Automatically publishing schedules or issuing cards without staff review and confirmation.

## 3. Verified baseline before implementation

| Area | Current state | Planning implication |
|---|---|---|
| Parent Access navigation | School role navigation uses `items.parentAccess`; the English sidebar catalog already says “Parent Access”. The feature page title is “Parents”, which is separate from the sidebar item. | Preserve the `/parents` URL and capability key. Verify the rendered sidebar for every applicable school role and supported locale; do not rename the page heading unless separately requested. |
| Parent password reset | `ParentAccessPage` already gates its reset form with `canResetParentPassword`. The shared UI policy permits only `SCHOOL_ADMIN` and `IT_ADMIN` for a `PARENT` in the same school. Identity exposes `/api/users/:userId/parent-password/reset`; its route has role/capability checks and its controller calls the authoritative `assertCanResetParentPassword`. | Treat this as a verification-and-gap-closing task, not a new password-reset subsystem. Test direct API calls as well as button visibility, and ensure policy, capability defaults, and school scope agree. Never rely on the client-side gate as authorization. |
| Parent directory pagination | The page requests `search`, `page`, and `pageSize`, defaults to 25 rows, and renders `ListPagination`. Identity filters the school-scoped parent query, counts results, applies stable name/ID ordering, uses database `skip`/`take`, clamps page size to 100, and returns `items`, `total`, `page`, and `pageSize`. | Preserve the server-side page contract and add regression coverage for bounds, search/page resets, empty results, and stale responses. Confirm no adjacent component silently retrieves the full directory. |
| Parent phone-login requests | The page currently fetches all phone-login requests separately from the paged parent directory. | Determine whether this queue needs bounded pagination too. If request volume can grow, add its own filtered/paged endpoint and UI controls rather than treating parent-directory pagination as sufficient for the whole page. |
| Exam Details | The page shows an exam header and multiple actions, an online/proctoring panel, class/submission selection, grade entry, and result workflows. The teacher and admin paths differ. | Redesign the information layout, but preserve class selection, teacher grade entry, review, results, grade release, paper, and online-exam actions. |
| Manage Schedule UI | `src/features/exams/components/ExamScheduleModal.tsx` is a modal based on `FeatureModalShell`. It shows schedule rows, an inline form, and a separate proctor editor. Room and session are free text. | Move this functionality into a true drawer. Keep schedule management on the Exam Details page; do not make a second, disconnected scheduler. |
| Drawer primitive | `DetailDrawerShell` already provides a responsive right drawer, focus handling, Escape/backdrop close, title and subtitle semantics, and a footer slot. | Reuse the established drawer primitive and its accessibility behavior instead of introducing a new overlay system. |
| Schedule data | `ExamSchedule` stores `classId`, free-text `room`, `session`, optional scalar `invigilatorId`, and a time window. `ExamProctorAssignment` stores the actual multi-proctor assignments. The current service recomputes `Exam.startDate/endDate` as a schedule envelope; no separate permitted scheduling window was found. | Establish a single authoritative resource/assignment model and migrate/continue reading legacy scalar invigilators safely. Do not treat the current exam date envelope as a scheduling constraint; define an explicit availability window if the product needs one. |
| Existing conflict checks | `examScheduleService` rejects same-exam/same-class overlaps, exact-room overlaps, and scalar-invigilator overlaps using half-open intervals. It does not check the `ExamProctorAssignment` rows or same-class overlaps across different exams. | Expand conflict detection to all requested resource types and call it from create, update, proctor assignment, and auto-schedule confirmation. |
| Physical rooms | Exam rooms are currently free-text schedule values. A review of service schemas found no general school examination-venue registry; other `room` fields are not a canonical room inventory. | Audit whether Facilities should own reusable venues. If no suitable service exists, introduce a canonical school-scoped exam venue/resource rather than relying on inconsistent text matching. |
| Seating schema | `ExamSeatAllocation` exists with `schoolId`, `examId`, `studentId`, `seatNumber`, and free-text `room`. It is related to an exam, has unique `(examId, studentId)`, but does not enforce unique seat numbers or associate a row with a specific schedule. | Evolve this schema with a migration to represent a particular sitting and one of its venues, enforce student/seat uniqueness at the correct scopes, and capture admit-card issuance state. |
| Seating UI/API | `ExamSeatingModal.tsx` is not currently imported by the Exam Details page. It has no roster-loading implementation, initializes `loading` to false, and calls `/api/exams/:id/seats/generate`; no matching academic route/service was found. | Treat seating as unfinished groundwork. Implement the server workflow and wire it into a deliberate Exam Details/Manage Schedule entry point. |
| Admit-card PDF | `admitCardPdf.ts` fetches `/api/exams/:id/seats` and outputs a roster-style table. The helper is not currently used by the page. It does not create per-student cards or validate clearance. | Replace the stub behavior with individual/batch card generation based on issued allocations, and use the shared PDF download path. |
| Finance clearance | `services/academic/src/lib/financeClient.ts` anticipates a Finance internal `financial-status` endpoint returning `{studentId, outstanding, eligible}`, but no matching route or implementation was found in the Finance service. | Implement a real authenticated Finance-owned clearance contract. Academic must not query Finance tables directly or invent its own balance calculation. |
| Finance calculations | Finance owns invoices and has `invoiceBalance`/`effectiveAmountPaid` helpers. Void and written-off invoices do not contribute a balance; partial invoices can. | Reuse Finance’s canonical math and define which invoice categories/due dates are relevant to exam clearance before implementation. |
| Student roster | Academic has an internal Classroom client including `getClassroomMembers`; class membership is owned by the Classroom service. The current Academic Identity user reference exposes optional role/school fields but no explicit active-account status. | Resolve the roster through Classroom, then use an authoritative Identity contract for student role, active account status, and school scope. Extend that contract if needed; fail closed if those facts cannot be verified. |
| Existing tests | `tests/exam-schedule.test.ts` currently covers pure window validation/envelope helpers; it does not exercise resource conflicts, proctor assignments, seating, or card issuance. | Add focused pure and service/API coverage for new invariants, race conditions, and financial eligibility. |

## 4. Recommended product decisions

These are recommended defaults for implementation. The policy choices in §12 should be confirmed before backend behavior is finalized.

1. **Schedule proposals require review.** Auto-schedule returns a draft with reasons and warnings. Staff review and explicitly confirm before any schedule is written; apply the selected batch atomically.
2. **Financial clearance is a prerequisite, not a card benefit.** Only fees due by the sitting date can block eligibility. A card proves that clearance was checked and admission was issued; it must never change a balance, waive a fee, or bypass Finance’s result. Any exception must be an explicit, permissioned, reasoned, audited override.
3. **Seat and card records belong to one sitting and venue.** One `ExamSchedule` is a time/class sitting that may reserve multiple venues. Each allocation records the specific venue; do not generate exam-wide seats that cannot distinguish class, time, or room. A student may have separate allocations for different sittings in the same exam when the roster/schedule requires it.
4. **Seat generation is idempotent.** Re-running generation preserves issued seats and fills only eligible, unassigned students. Re-seating existing students is a separate, explicit operation with preview and confirmation.
5. **Online-only exams do not receive physical room seats.** Offline and the physical component of hybrid exams use seating. Online-only exams may still use the same financial-admission policy if the school requires it, but should receive a digital admission credential rather than a physical seat.
6. **No silent venue guessing.** Academic owns a school-scoped canonical exam-venue catalog for the initial implementation. A venue must be selected from that catalog before auto-scheduling can reserve it.
7. **Multiple venues per sitting.** A sitting may allocate its class roster across multiple selected venues. Capacity is summed across eligible active venues; each student receives exactly one venue and seat for that sitting.
8. **Availability window and duration.** Staff explicitly choose the auto-scheduling date range. Use `Exam.duration` only when it is present and valid for the paper; otherwise require staff to supply/confirm a duration before proposals can be generated.
9. **Card check-in.** Recheck current Finance clearance at admission/check-in; issuance-time clearance alone does not guarantee entry if the student’s status changes.
10. **Card permissions.** Existing schedule-writing roles (School Admin, Principal, VPI, VPA) may receive the separate card-operation capability; permission to schedule alone does not grant issue/revoke access.

## 5. Target user experience

### 5.1 Exam Details information architecture

Use a compact exam hero plus a small set of explicit, responsive sections or tabs. Avoid repeating the same metadata in multiple cards.

**Hero / persistent exam identity**

- Breadcrumb/back link to Exams.
- Exam title and concise context: exam component/period, subject, target class or cohort, and date range.
- Compact status badges: lifecycle status, delivery mode, paper approval state, grade-release state, and schedule state.
- One primary action determined by role and exam state; place less-frequent actions in a labeled secondary action group.
- Avoid placing every operation as a large top-level button.

**Recommended sections**

1. **Overview:** date range, subject/class coverage, delivery mode, exam component, paper/grade deadlines, and high-level completion/admission counts.
2. **Schedule & admission:** a summary of sittings and a clear entry point to Manage Schedule; show seating/admit-card status only when the user has permission.
3. **Paper & delivery:** paper status, paper deadline, online exam builder/preview/proctor links when applicable, the authoritative exam duration (currently `Exam.duration`; confirm offline/hybrid policy), and relevant delivery settings.
4. **Grades & results:** class/submission selection, grade-entry/review state, processing, and release controls.

Use a tab or section navigation only when it reduces scrolling; do not hide time-critical schedule conflicts or required actions behind an unexplained menu. Teachers should retain the current class-specific grade-entry path. Admins should retain the current submission/class selection and results path.

### 5.2 Manage Schedule drawer

Open a right drawer from the Exam Details page, using `DetailDrawerShell` and its focus/keyboard behavior. On narrow screens the drawer becomes full-screen.

**Drawer header**

- Exam title and delivery-mode badge.
- Current schedule count and high-level conflict/unscheduled status.
- Close control with accessible name and predictable focus return.

**Drawer body layout**

- **Schedule list/calendar:** existing sittings in chronological order, with class/cohort, local date/time plus timezone, venue, session, assigned proctors, and status. Provide list and calendar/time-grid views only if both are usable on mobile.
- **Create/edit sitting:** class/cohort, date, start/end, one or more canonical venues with capacities, proctor assignment, optional session label, and notes. Show which fields are required for the selected delivery mode.
- **Conflict panel:** update as inputs change; identify the conflicting resource and the other exam/sitting, and offer available alternatives where possible.
- **Auto-schedule panel:** choose the subject/paper and target classes, generate proposals, review them, then apply selected/all conflict-free suggestions.
- **Seating and admit cards:** select a concrete sitting, inspect eligible/ineligible roster counts, generate or reconcile seat assignments, then issue/download cards.

Keep the drawer focused on scheduling operations. Do not mount the current page’s entire grade/results workflow inside it. Use a sticky footer for Save/Apply/Close, with destructive operations separated and confirmed.

### 5.3 Manual schedule flow

1. Select the target class/cohort or class group. If an exam has multiple subject rooms, make the subject/class association explicit rather than presenting ambiguous duplicate classroom names.
2. Select a date/time window in the school’s timezone. Show the timezone in the control and stored ISO instant; avoid silently interpreting a browser-local time as school time. Validate against an explicit scheduling-availability window only if one is defined; `Exam.startDate/endDate` currently represent a derived schedule envelope, not that constraint.
3. Select one or more canonical venues with capacities and any relevant accessibility/equipment labels. Allocate the cohort across the selected venues without exceeding any individual venue’s capacity.
4. Assign one or more verified staff proctors with roles.
5. Display a conflict preview before Save.
6. Save only after server validation. If the server returns `409 SCHEDULE_CONFLICT`, preserve the user’s draft and show actionable conflict details instead of resetting the form.
7. When an issued seat plan or card exists, changing the time, class, or venue must clearly explain whether cards will be invalidated and require a deliberate confirmation.

### 5.4 Auto-schedule flow

- Staff selects an existing subject paper/exam and one or more target classes/cohorts.
- Require an explicit search range until the school has a defined scheduling-availability source. Do not infer the allowed range from `Exam.startDate/endDate`, which the current service derives from the existing schedule envelope. Show the range and school-day hours to the user.
- Use `Exam.duration` only after validating it as the authoritative paper duration. If it is absent or invalid, require staff to enter/confirm a duration before proposal generation; never guess or use zero. Apply configured transition/break buffers.
- Suggestions identify date/time, selected venue set and per-venue capacity allocation, proctor assignments, class, and the constraints that were checked.
- Show per-class results: proposed, already scheduled, or unscheduled with a concrete reason (no room, no proctor, no valid time, capacity, or conflict).
- Let the user accept all valid suggestions or select individual suggestions. Require an explicit final confirmation before writing.
- Applying suggestions is idempotent and atomic: if any selected proposal becomes invalid, persist none and return refreshed per-item conflicts. Use the same server-side conflict validation/transaction as manual creation.

### 5.5 Seating and admit-card flow

1. Select a specific physical sitting for an offline written exam (including essay papers) or the physical component of a hybrid exam. Online-only exams must not receive physical seats or printed physical admit cards.
2. Load the authoritative class roster and current financial clearance for that roster.
3. Preview totals: eligible, already seated, newly seatable, ineligible, and any roster/venue capacity mismatch. Show useful non-sensitive reasons such as “balance remains” without displaying invoice details to users who do not have Finance permission.
4. Generate or reconcile seats for eligible, active students only.
5. Preview deterministic seat numbering and venue assignments across the sitting’s selected venues; enforce capacity per venue and confirm issuance.
6. Produce individual cards and a combined print bundle. Cards contain the exam, sitting date/time, venue, seat number, student identity, school branding, card number, and a verifiable QR/code. Do not print balances, fee types, or other sensitive financial data.
7. Provide a staff verification path that checks the card’s signature, sitting, issued/revoked status, and student identity. Re-check clearance at issuance and define whether it is checked again at admission/check-in.
8. Record issue/revoke/reissue events with actor, timestamp, reason, and policy/clearance snapshot.

The seat-numbering and admit-card engine is invoked for a concrete scheduled sitting, not for an exam-wide student list. It uses that sitting’s class roster, venue set/capacities, and delivery mode; the engine returns a reviewable preview before committing allocations or issuing cards.

### 5.6 Parent Access page

The existing page is an administrative access-management surface, not a parent-facing portal. Retain its established route, capabilities, and access-code/phone-login workflows while making the directory safe and efficient at school scale.

**Sidebar and page identity**

- The sidebar item must display “Parent Access” in English through the existing `items.parentAccess` translation key for every role that receives the `/parents` route.
- Keep `/parents` and its nav capability key stable so bookmarks, route guards, and role permissions do not change.
- The page heading may remain “Parents”; the requested rename is the sidebar label. Avoid introducing two competing labels for the same menu item.
- Check locale fallback/custom navigation rendering so a short fallback label such as “Parent” does not override the intended “Parent Access” label.

**Directory and pagination**

- Keep the page’s existing search, 25-row default, page-size selector, total count, and server response (`items`, `total`, `page`, `pageSize`).
- Query only the requested page in Identity using a school-scoped parent filter, bounded page size (maximum 100), and deterministic ordering with a unique tie-breaker. Search belongs in the database query before `count` and page selection, not in a client-side copy of the complete directory.
- Reset to page 1 when the search term or page size changes. If a parent is deleted or results shrink while a user is on a later page, return a valid page and update the displayed controls without loops.
- Preserve the current request-sequence guard so an old search/page response cannot replace newer results. Keep loading, error, empty, retry, and zero-result states distinct.
- Audit the phone-login request queue separately: it is currently fetched as a full list. If it is not guaranteed to remain small, paginate it independently with its own total, deterministic ordering, search/filter, and bounded response. Do not mix request count into the parent-directory count.
- Keep detail drawers and actions scoped to the currently loaded page; opening a row must not trigger an all-parent fetch.

**Parent password reset**

- Render the reset form only when the actor role is `SCHOOL_ADMIN` or `IT_ADMIN`, the target is a `PARENT`, and the target belongs to the actor’s school.
- Enforce the identical rule in Identity for every request, including direct API calls. Resolve the target’s actual school and role server-side; never trust a client-supplied `schoolId` or the fact that the row is visible in the directory.
- Keep the reset endpoint’s existing temporary-password and `mustChangePassword` behavior. Treat returned temporary credentials as secrets: show them only in the authorized one-time result state, avoid logging or analytics payloads, and clear them when the drawer closes.
- Record the reset actor, target, school, timestamp, and outcome in the existing security audit mechanism without recording the password or temporary credential.
- Unauthorized roles (including Principal, Registrar, and other staff), cross-school attempts, non-parent targets, and missing/ambiguous tenant data must fail closed with the established forbidden/error response.

**Page-level presentation and accessibility**

- Keep the parent directory scannable with compact identity/status columns and row actions; avoid increasing the number of loaded rows to make the page feel populated.
- Keep destructive or sensitive actions explicit, keyboard accessible, and labeled. Announce loading and result-count changes to assistive technology; preserve focus when pagination or the parent detail drawer changes.
- Keep access-code reveal, password-reset, and family-link permissions distinct. A user’s ability to view a parent record does not grant password-reset or secret-reveal permissions.

## 6. Scheduling rules and conflict engine

### 6.1 Required invariants

All time comparisons use half-open intervals `[startAt, endAt)`, so back-to-back sittings are allowed while any positive overlap conflicts.

Reject a new or changed sitting when any of the following is true:

- The start or end is invalid, or the end is not after the start. Reject a sitting outside a permitted availability window only when that window is explicitly defined; do not use the derived `Exam.startDate/endDate` envelope as the limit.
- The same class/cohort is assigned overlapping exams, including **different exam records**.
- If `classId` is null, the sitting is school-wide and conflicts with any overlapping school-wide or class-specific sitting, including across exams; do not treat null as an ordinary class ID.
- The same student is present in two overlapping scheduled cohorts (important for students enrolled in multiple subject rooms).
- The same physical venue is reserved for overlapping sittings.
- A proctor is assigned to overlapping sittings, including assignments in `ExamProctorAssignment` and legacy `invigilatorId` values during migration. Verify the person is active, eligible staff for the school, and fail closed when Identity cannot confirm those facts.
- The sum of selected venue capacities cannot serve the proposed eligible roster, or any individual venue assignment exceeds its capacity/equipment requirements.
- A staff identity, room, class, or schedule belongs to a different school. Missing or ambiguous proof of same-school staff membership must fail closed.

Apply the same checks to schedule creation, schedule updates, proctor-set replacement, and auto-schedule confirmation. Deleting a schedule remains tenant-scoped and must also handle seat/card effects.

### 6.2 Conflict preview and authoritative write validation

- Add a server conflict-preview operation that accepts a proposed window, class, venue, and proctor set and returns structured conflicts plus valid suggestions.
- Return stable conflict codes and safe details, for example `CLASS_OVERLAP`, `SCHOOL_WIDE_OVERLAP`, `STUDENT_OVERLAP`, `VENUE_OVERLAP`, `PROCTOR_OVERLAP`, `CAPACITY_EXCEEDED`, and `OUTSIDE_AVAILABILITY_WINDOW` when an explicit availability window applies.
- Include the conflicting exam/sitting ID, label, time, and resource in the response; do not expose unrelated student/finance data.
- The UI preview is advisory. Every mutation re-runs the checks server-side and returns `409` if the resource has become unavailable since the preview.
- Preserve half-open interval semantics and add boundary tests for exactly adjacent slots.

### 6.3 Resource model and race safety

- Academic owns a school-scoped canonical exam-venue catalog for this implementation; no general examination-venue registry was found in the reviewed service schemas.
- Model venues as a one-to-many reservation on an `ExamSchedule` sitting, with explicit per-venue capacity. Preserve one start/end window per sitting; venue allocations do not create independent competing sittings for the same cohort.
- Keep a compatibility path for existing free-text schedule rooms until staff resolve and migrate them to canonical venues; never guess a mapping.
- Treat `ExamProctorAssignment` as the source of truth for multi-proctor assignments; keep reading legacy scalar `invigilatorId` during a defined migration window, then deprecate it.
- Put conflict checks and writes in a transaction with a concurrency strategy. Use serializable transactions with a bounded retry for serialization conflicts, or resource-scoped PostgreSQL advisory locks where needed. A check performed outside the write transaction is insufficient because two users can reserve the same resource concurrently.
- For high-value constraints, add database-enforced uniqueness/exclusion constraints where practical. Do not rely on client-side disabled options as the only protection.
- Keep tenant scoping in every query and test that cross-school room/proctor IDs cannot be used.

### 6.4 Auto-scheduler behavior

The scheduler is a constrained proposal generator, not a best-effort insert loop.

**Inputs**

- Exam/paper ID and its delivery mode, target class/cohorts, authoritative exam duration, and existing schedules.
- A user-selected or explicitly configured date range and the school timezone; the current derived exam date envelope is not a date-range policy.
- School operating hours, holidays, breaks, and preferred slot granularity where available.
- Available canonical venues and their capacities/requirements; each proposal may reserve multiple venues for a split roster.
- Verified proctors and known unavailable periods where an authoritative staff-availability source exists.
- Existing exam sittings, class/student membership, and applicable schedule/resource policies.

**Algorithm**

1. Resolve the roster and required resources for each requested class; fail clearly if the subject/class mapping is ambiguous.
2. Generate candidate windows inside the selected/configured range using the authoritative duration plus configured buffers.
3. Reject candidates violating time, class/student, venue, capacity, proctor, holiday, or policy constraints.
4. Rank remaining candidates deterministically (earliest valid slot by default; optional balancing across days/proctors/venues only when the user chooses it). Allocate roster members to selected venues in stable order without exceeding per-venue capacity.
5. Return proposals, skipped classes, and reasons without writing rows.
6. On confirmation, revalidate the entire batch in a transaction and commit all selected proposals atomically. If any proposal conflicts, commit none and return per-item conflict results.

No candidate may be marked “conflict-free” if the system could not verify a required resource. In particular, if no canonical venue or staff-availability source exists, the UI must say that clearly and avoid claiming those constraints were checked.

## 7. Financial clearance, seating, and admit-card domain

### 7.1 Clearance policy and Finance ownership

- Finance remains the only service that computes invoice balances and financial eligibility. Academic consumes a narrow internal API authenticated with the internal service token.
- The existing Academic `financeClient.ts` anticipates a school financial-status response, but its matching Finance route was not found. Implement and test the Finance endpoint before enabling admission issuance.
- Prefer a bounded batch contract for a specified set of student IDs rather than downloading a whole-school status list. A suitable conceptual contract is `POST /api/internal/schools/:schoolId/exam-clearance` with `{ studentIds, examId, scheduledAt }`, returning one minimal status per requested student plus `checkedAt` and a policy/version identifier.
- Finance computes remaining balances using its existing canonical `effectiveAmountPaid` and `invoiceBalance` rules. Do not duplicate those calculations in Academic or the browser.
- Confirmed policy: only fees marked exam-clearance-required with an unpaid positive balance due on or before that sitting’s scheduled start can block eligibility. Future-due invoices do not block this sitting. Exclude voided and written-off invoices; use Finance’s canonical math for payments, refunds, waivers, and adjustments. Treat a missing due date as due immediately; the current Finance schema requires a due date.
- Responses to Academic should contain only what seating issuance needs: student ID, eligible flag, outstanding total if authorized/needed, reason code(s), checked timestamp, and policy version. Do not return invoice line items or financial history.

### 7.2 Seating/admit-card data model

Evolve the existing `ExamSeatAllocation` model rather than creating duplicate sources of truth, subject to a migration audit:

- Associate each allocation with the concrete `ExamSchedule`/sitting and one of its `ExamScheduleVenue` records.
- Keep school, exam, student, venue IDs and the seat number; keep a venue/name snapshot only where needed for immutable printed-card history.
- Enforce one allocation per student per sitting (`examScheduleId`, `studentId`) and unique seat number per venue allocation. Permit separate allocations for the same student in different sittings of the same exam; replace the current exam-wide `(examId, studentId)` uniqueness constraint.
- Record card lifecycle (`NOT_ISSUED`, `ISSUED`, `REVOKED`), unique card number/opaque identifier, issue/revoke timestamps, issuing actor, and reason.
- Record a minimal clearance snapshot (`eligibleAtIssue`, `checkedAt`, policy version, and non-sensitive result reference) so an issued card is auditable without storing the student’s ledger.
- Keep QR payloads opaque and signed; do not encode a student’s financial balance or other sensitive fields.
- Add indexes for school, schedule, exam, student, card status, and verification lookup.
- Audit/backfill existing allocation rows before making the schedule association mandatory. If rows cannot be confidently mapped to a sitting, preserve them as legacy records and do not silently assign a new schedule.

Seat numbers are unique within each venue allocation; print the venue name with each seat number. Use a separate immutable card number for card-wide uniqueness.

### 7.3 Proposed API surface

Names are illustrative; keep the project’s existing route and controller conventions.

**Scheduling**

- `GET /api/exams/:examId/schedule` — existing list endpoint; extend its DTO only with fields needed by the drawer.
- `POST /api/exams/:examId/schedule/conflicts` — preview proposed resources and return structured conflicts.
- Existing schedule `POST`, `PATCH`, and proctor `PUT` — enforce the complete server-side conflict rules transactionally.
- `POST /api/exams/:examId/schedule/auto-proposals` — return draft proposals and per-class skip reasons.
- `POST /api/exams/:examId/schedule/auto-apply` — accept selected proposal IDs plus an idempotency key; revalidate and apply according to the confirmed atomic/partial policy.

**Seating and cards**

- `GET /api/exam-schedules/:scheduleId/seats` — return the scoped seating plan and counts.
- `POST /api/exam-schedules/:scheduleId/seats/generate` — reconcile eligible roster members with stable seat assignments; idempotent by default.
- `POST /api/exam-schedules/:scheduleId/admit-cards/issue` — recheck Finance clearance and issue cards for eligible unissued allocations.
- `POST /api/exam-schedules/:scheduleId/admit-cards/revoke` — revoke selected/all cards with a required reason and audit record.
- `GET /api/exam-schedules/:scheduleId/admit-cards.pdf` — return a printable batch PDF; individual card download may use the same generator.
- `POST /api/exam-schedules/:scheduleId/admit-cards/check-in` — check one issued card, verify the student/sitting, and re-check current Finance clearance immediately before admission.
- `GET /api/admit-cards/:opaqueId/verify` — return minimal validity and exam/sitting details for an authorized verifier; protect against enumeration and rate-limit if externally reachable.
- `GET/POST /api/exam-venues` — list/create school-scoped canonical examination venues (capacity and active state); writes require the separately authorized venue-management capability.

The final API should follow the repository’s service conventions, tenant resource loaders, validation schemas, and gateway routing requirements. Every endpoint must enforce school scope independently of the frontend.

### 7.4 Admission lifecycle and change handling

- **Generate seats:** fetch current schedule roster; validate the Classroom membership and verify active student/account and school membership through authoritative Identity data; batch-check Finance; preserve existing allocations for that sitting; assign deterministic numbers only to newly eligible, unassigned students; report skipped reasons.
- **Issue cards:** obtain fresh financial clearance and confirm the schedule and all venue allocations are still valid before opening a short Academic transaction to write issue state and audit events. Do not hold an Academic database transaction open across the Finance network call. Record `checkedAt` and policy version and use an idempotency key.
- **Payment after ineligibility:** allow a later seat/card generation run to add newly eligible students without renumbering already issued cards by default.
- **Financial state changes after issue:** recheck current Finance clearance at check-in. If the student is no longer eligible or Finance cannot be reached, block check-in and show a safe reason/retry path; retain the card and its issuance snapshot for audit.
- **Schedule/venue/class changes:** if affected cards have been issued, require explicit confirmation; revoke or mark them stale, retain history, and require reissue with a new verification state.
- **Seat-plan rerun:** never reshuffle issued seats. An authorized reseat action must preview all moves, explain that cards become stale, require confirmation, and generate replacement audit events.

### 7.5 Admit-card document requirements

- Produce a genuine student-specific admission credential, not only the current roster table.
- Support an individual PDF and a print-ready batch bundle with clear page/card boundaries.
- Include school identity, exam and subject, sitting date/time and timezone, assigned venue, student name/identifier/photo only if already authorized and reliably available, seat number, card number, issue status, and a QR/code.
- Display a clear “valid only for this sitting” cue and the check-in/identity instructions.
- Do not display outstanding amounts, invoice names, payment history, or internal clearance reason on the card.
- Use the shared PDF download/filename and error-handling conventions; do not return a `data:` URI as the operational download contract.
- Ensure PDF text/QR is legible in grayscale and on low-quality printers.

### 7.6 Offline exam seat-numbering and admit-card engine

Implement one Academic-owned engine for offline written sittings (for example, essay papers) and physical hybrid sittings. The engine is the authoritative orchestration path from sitting selection through roster validation, seat allocation, financial clearance, card issuance, and printable output; the browser must not invent seat numbers or decide eligibility.

**Inputs**

- School-scoped `ExamSchedule`/sitting ID.
- The associated exam and paper/component, delivery mode, class, time window, and selected venue.
- The authoritative student roster for that sitting’s class.
- Existing seat allocations and card lifecycle for the sitting.
- Finance’s current clearance response for the bounded roster.
- Actor and idempotency key for mutating operations.

**Processing and guarantees**

1. Reject online-only exams from physical seat/card generation. Permit offline exams and the physical component of hybrid exams only.
2. Resolve and verify the schedule, exam, selected venue allocations, class, school, and active student membership server-side. Do not accept client-supplied roster rows, eligibility, venue assignment, or seat numbers as authoritative.
3. Check total and per-venue capacity against the eligible roster and return a preview with eligible, ineligible, already allocated, newly seatable, and capacity counts before commit.
4. Preserve every existing valid allocation during an ordinary rerun. Allocate each eligible, unassigned student to exactly one selected venue in deterministic roster order, using the next available seat numbers within that venue. Never renumber an existing allocation to make the sequence contiguous.
5. Enforce uniqueness in the database for a student per sitting and a seat number per sitting/venue. A collision or stale roster/clearance result must fail safely and require a refreshed preview.
6. Require a separate explicit confirmation to issue cards after preview. Recheck Finance clearance at issuance, persist the policy/check timestamp, and issue only for currently eligible allocations. Recheck again at check-in.
7. Generate an individual card per student and a print-ready batch bundle from persisted issued allocations. Each card is tied to one exam sitting and includes its seat and verification credential; online-only exams use a separately approved digital-admission design, not this physical engine.
8. Make retries idempotent. Do not issue duplicate cards or alter already-issued seats; revocation, reseating, or reissue must be explicit, permissioned, and audited.

One `ExamSchedule` sitting may reserve multiple venues for a split cohort. The venue allocations share the sitting’s time window; each student receives exactly one seat allocation in exactly one of those venues.

## 8. Roles, privacy, audit, and accessibility

### Roles and capabilities

- Parent Access password reset is limited to School Admin and IT Admin by the shared Identity policy; the UI mirrors this policy but never authorizes the operation.
- The Parent Access directory remains protected by its existing school-scoped route and capability. Check capability defaults for IT Admin so the requested role can reach the authorized workflow without broadening password-reset rights to Principal or Registrar.
- Keep access-code reveal, phone-login management, family-link management, and password reset as separate permissions/actions; do not infer one from another.

- Preserve the existing route roles: schedule writes currently allow School Admin, Principal, VPI, and VPA; schedule reads additionally allow teachers.
- Define an explicit capability for admission/seating/card issuance rather than granting it merely because a user can view grades or use the exam page.
- Grant the card-operation capability to the current schedule-writing roles (School Admin, Principal, VPI, VPA) as confirmed; keep it distinct from schedule writing and enforce it on every issue/revoke/check-in operation.
- Define a separate capability for creating/updating canonical venues and grant it only to the appropriate school leaders/operations roles.
- Keep student/parent views read-only and limited to their own schedule/card where such access is later added.
- Enforce capability and tenant checks in the Academic API, not only with hidden buttons.

### Audit and sensitive data

- Audit schedule creation, edits, deletes, proctor changes, auto-apply, seat generation/reseating, card issuance/revocation, clearance overrides, and verification failures at a level appropriate to the existing audit system.
- Capture actor, school, affected exam/sitting, timestamp, operation, reason where required, and before/after resource IDs; do not copy financial ledger contents into Academic audit payloads.
- Use internal service authentication and bounded, tenant-scoped roster/Finance requests.
- Use an unguessable card identifier and signed verification payload. Avoid student IDs or balances in public QR data.

### Accessibility and responsive behavior

- Reuse `DetailDrawerShell` focus trapping, Escape handling, and focus return; provide labeled fields, visible validation, and keyboard-accessible time-grid alternatives.
- Do not convey conflicts or clearance only by color.
- Keep destructive delete/reseat/revoke operations distinct, explained, and confirmed.
- Test large text, narrow screens, RTL locales, loading/empty/error states, and long class/proctor/venue names.
- Localize all new labels, validation, conflict reasons, card copy, and error states through the established i18n catalogs.

## 9. Implementation phases and dependencies

### Phase 0 — Confirm policy and inventory

1. Confirm financial-clearance criteria, override policy, card validity after issue, online/hybrid scope, number format, duration source, and scheduling-window policy (§12).
2. Audit Facilities/Operations for a reusable venue source; confirm whether exam venues belong in Facilities or Academic.
3. Audit school calendar, staff leave/availability, school hours, active student/staff status sources in Identity, and existing seat-allocation data.
4. Confirm gateway service routing, internal service token behavior, and migration/deployment procedure for Academic and Finance.

**Exit:** written decisions, known data sources, migration and rollout approach.

### Phase 1A — Parent Access verification and bounded loading (independent workstream)

1. Confirm the English sidebar value and each role’s nav item resolve to “Parent Access”; preserve `/parents`, page title, and route capability unless verification finds a concrete mismatch.
2. Trace the frontend gate, Identity route middleware, target-parent lookup, and `assertCanResetParentPassword`; align capability defaults and tenant checks so only School Admin/IT Admin can reset same-school parent accounts.
3. Add focused regression tests for allowed School Admin/IT Admin requests and rejected unauthorized-role, cross-school, wrong-target-role, and direct-endpoint requests. Assert temporary passwords are not included in logs/audit payloads.
4. Preserve and test database-level directory pagination, stable ordering, search-before-pagination, bounded page size, valid out-of-range-page handling, and response totals. Test UI search/page-size reset behavior and stale-response protection.
5. Decide whether the phone-login request queue needs independent pagination based on expected volume; bound that endpoint if it can become large.
6. Verify loading/error/empty states, keyboard navigation, page controls, and the parent details/reset drawer at desktop and mobile widths.

**Exit:** only authorized school administrators can reset same-school parent passwords, and rendering the first parent page loads only a bounded server-selected result set.

### Phase 1 — Scheduling domain correctness

1. Extract pure conflict/resource helpers with stable result codes.
2. Add cross-exam class/student, venue, and assigned-proctor conflict detection; include legacy `invigilatorId` until migrated.
3. Add a canonical venue source and capacity validation, or explicitly gate room-aware scheduling until the source is available.
4. Apply conflict checks to create/update/proctor-write paths inside a concurrency-safe transaction. Make schedule deletion tenant-scoped and transactional with any required seat/card invalidation or retention behavior.
5. Add conflict-preview API, request validation, tenant tests, and structured `409` responses.

**Exit:** no schedule mutation can bypass authoritative conflict checks.

### Phase 2 — Manage Schedule drawer

1. Replace the existing `FeatureModalShell` schedule modal with a `DetailDrawerShell`-based responsive drawer.
2. Preserve chronological schedule list, add clear empty/loading/error states, and provide robust staff/venue/class loading errors.
3. Implement accessible create/edit forms and proctor assignment with conflict preview and stable draft preservation on errors.
4. Handle synthetic legacy schedule rows explicitly; do not allow deleting a synthetic row as if it were persisted.
5. Surface issued-seat/card consequences before modifying a sitting.

**Exit:** manual schedule lifecycle works from the drawer across desktop/mobile and remains server-validated.

### Phase 3 — Auto-schedule proposals

1. Implement a deterministic proposal engine using approved constraints and the confirmed authoritative duration.
2. Return proposal/skip reasons without mutating schedule state.
3. Build review, selection, and explicit apply flow in the drawer.
4. Add idempotency and transactionally revalidate all accepted proposals at apply time.
5. Ship behind a feature flag until room, proctor, timezone, and school-window behavior is proven.

**Exit:** users can fill available gaps through reviewable suggestions; stale/conflicting suggestions never silently persist.

### Phase 4 — Finance clearance, seating, and admit cards

1. Implement the Finance-owned batch clearance endpoint using Finance’s current invoice math and tests.
2. Update the Academic finance client to the real contract and return an explicit service-unavailable error if Finance cannot be reached; fail closed for card issuance.
3. Add roster resolution by concrete sitting and validate active/school membership.
4. Migrate/evolve `ExamSeatAllocation` with schedule association, seat uniqueness, card lifecycle, and audit support.
5. Implement the offline-exam engine described in §7.6: preview eligible roster/capacity, deterministically reconcile seats, recheck clearance at issue, and produce persisted card credentials.
6. Implement idempotent seat reconciliation, issue/revoke, and verification APIs.
7. Replace the dead modal/PDF stub with the integrated UI and individual/batch, privacy-safe PDFs.
8. Add any gateway routing, service auth, and observability needed for the new APIs.

**Exit:** only eligible students receive issued cards; allocations and cards are correctly scoped, auditable, and verifiable.

### Phase 5 — Exam Details redesign

1. Introduce the hero/summary hierarchy and section navigation described in §5.1.
2. Move schedule/admission summary and entry points into a dedicated, scannable area.
3. Group paper/delivery actions, schedule actions, and grade/results actions according to role and exam state.
4. Preserve current teacher class-selection/grade-entry behavior and admin grade/result flows.
5. Remove duplicate information and validate empty, loading, error, online, offline, hybrid, released, and unconfigured exam states.
6. Apply a consistent professional visual hierarchy: restrained typography and color, strong alignment/spacing, compact status treatment, deliberate whitespace, responsive content widths, and fewer redundant card borders. Use existing design tokens/components; keep urgent statuses and primary actions prominent without making every action look primary.

**Exit:** all existing exam operations remain available, but users can locate the relevant information/action without scanning one crowded stack of cards.

### Phase 6 — QA and staged rollout

1. Run automated unit, API, integration, and migration tests.
2. Validate across supported screen sizes, browsers, languages, and role combinations.
3. Backfill/verify venue and existing allocation data before enabling new writes.
4. Enable conflict enforcement first, then manual drawer, then auto-schedule and card issuance flags.
5. Monitor conflict rejections, Finance-service failures, capacity errors, issuance/revocation counts, and failed QR verification; provide rollback switches that do not delete records.

## 10. Verification and acceptance criteria

### Scheduling

- Same class and overlapping students cannot be assigned concurrent exams, even across different Exam records.
- Same venue or any assigned proctor cannot be booked in overlapping sittings.
- Proctor checks include `ExamProctorAssignment`, not just the legacy scalar field.
- Back-to-back windows are allowed; invalid/reversed windows are rejected.
- Two simultaneous writes for the same resource cannot both succeed.
- Cross-school class, venue, and proctor IDs are rejected.
- Conflict responses identify the relevant resource and existing sitting without exposing unrelated private data.
- Auto-schedule proposals are deterministic, show skipped reasons, and do not write until confirmed.
- Applying a stale proposal revalidates and returns conflicts rather than overwriting another staff member’s schedule.
- Repeated generation/apply requests are idempotent.

### Parent Access

- The English sidebar renders “Parent Access” for every applicable school-admin role; the `/parents` route, capability key, and page title remain unchanged.
- The directory’s initial request returns no more than the configured page size (25 by default, hard-capped at 100) and never loads all parent rows into the browser.
- Search is applied before pagination, ordering is stable across page requests, totals reflect the filtered query, and changing search/page size resets to page 1.
- Empty results, an out-of-range page after data changes, loading failures, and retry are handled without stale rows or repeated requests.
- Parent password reset is visible and callable only by School Admin/IT Admin for a parent account in the same school; API authorization rejects unauthorized roles and tenant/target mismatches even when called directly.
- Password reset audit records contain actor/target/outcome metadata but never the submitted password or generated temporary password.
- If phone-login requests are paginated, their result count and controls are independent of the parent directory’s pagination.

### Seating and clearance

- Finance returns consistent clearance for paid, unpaid, partial, voided, written-off, waived/discounted, future-due, and payment-plan cases according to the agreed policy.
- If Finance is unavailable or returns incomplete status, no new card is issued; the user gets an explicit retryable error.
- Roster membership is checked against the selected schedule’s class and school.
- Ineligible students are not assigned/issued; staff receive counts and safe, actionable reasons.
- Seat numbers are unique within their documented scope and stable across ordinary reruns.
- One student may have separate seat allocations for separate sittings in the same exam, but never duplicate allocations within one sitting.
- Issued cards become stale/revoked according to the schedule-change and financial-revalidation policy, with history retained.
- QR/card verification rejects forged, unknown, revoked, wrong-sitting, or cross-school identifiers.
- PDFs contain only approved card fields and work for both an individual student and a batch.
- The physical engine accepts offline written/essay and physical hybrid sittings, and rejects online-only sittings.
- The engine derives its roster and seat assignments from the selected sitting, preserves existing seats across retries, and never accepts client-provided eligibility or numbering as authoritative.

### Exam Details and accessibility

- Existing admin, teacher, paper, online exam, grade-entry, review, result-processing, and release actions remain reachable and authorized.
- Details are grouped by exam identity, schedule/admission, delivery/paper, and grades/results with responsive layouts.
- Drawer focus, Escape/backdrop close, focus return, keyboard navigation, validation, and screen-reader labels work.
- New copy is translated and no meaningful status relies only on color.

### Suggested automated coverage

- Add/extend Parent Access tests for sidebar label resolution, password policy/UI gating, Identity route authorization, tenant scope, page-bound enforcement, deterministic ordering, search totals, out-of-range pages, and frontend stale-response/page-reset behavior. Include phone-login request pagination tests only if that queue is made paged.
- Extend `tests/exam-schedule.test.ts` with conflict intersection, same-class across exams, school-wide/class-specific overlap, student overlap, room normalization, proctor assignment, capacity, deterministic proposal, and back-to-back boundary cases.
- Add service tests for transactional conflict checks, proctor-set replacement, idempotent auto-apply, and concurrent same-resource writes.
- Add Finance tests for policy and balance semantics using the canonical Finance math.
- Add seating/card integration tests for tenant scope, roster eligibility, retries, stable numbering, issuance, revocation, and verification.
- Add UI tests for the drawer’s loading/error/conflict/suggestion/seat/card states and the reorganized Exam Details page.
- Run the repository’s relevant exam, Finance, i18n, accessibility, and type-check suites; run migration tests against the supported PostgreSQL configuration.

## 11. Data migration, compatibility, and rollout safeguards

- Keep the existing `ExamSchedule` rows readable during migration. Backfill normalized venue IDs only where a room string maps unambiguously; report unresolved names for staff review.
- Preserve the existing `invigilatorId` value as a legacy conflict source until proctor assignments are migrated and verified.
- Audit existing `ExamSeatAllocation` rows before adding required schedule/card fields. Do not invent a class/sitting association when the mapping is ambiguous. Replace the existing `(examId, studentId)` unique constraint with sitting-scoped uniqueness only after duplicate and legacy-allocation handling is defined.
- Make migrations additive first; deploy readers that tolerate old rows, backfill, then enforce required/unique constraints in a later migration.
- Do not mutate historical Exam dates or grades as part of this feature.
- Add feature flags separately for auto-scheduling and admit-card issuance. Conflict validation should not be flaggable off once the new scheduling write path is adopted without an explicit rollback plan.
- Ensure Finance endpoint failure is surfaced as unavailable, not converted into “eligible” or an empty-balance success fallback.
- Keep Parent Access pagination and password authorization backward compatible: preserve the route and response shape, and make any response-contract change additive.

## 12. Confirmed policies and rollout gates

The implementation follows these confirmed policies:

1. Parent phone-login requests are paginated independently from the parent directory; parent directory pagination stays server-side with a 25-row default and 100-row maximum.
2. Finance clearance applies only to configured `examClearanceRequired` fee templates that are due on or before the sitting start. The sitting date is an inclusive cutoff; future-due invoices do not block admission. Finance scope/cohort rules and canonical balance helpers remain authoritative.
3. There is no financial override path. Finance failures and missing clearance configuration fail closed with an actionable error. Clearance is rechecked at check-in, even after a card was issued.
4. The School Admin, Principal, VPI, and VPA schedule-writing roles receive the separate `action.exam_admission.manage` capability. Venue creation and editing use `action.exam_venues.manage`; the same roles receive this capability by default.
5. Academic owns the canonical venue catalog. One sitting may reserve multiple venues, and the engine distributes one class roster across their capacities.
6. Auto-scheduling returns proposals; staff choose and apply them. Applying a batch is atomic and revalidates resources to reject stale/conflicting proposals.
7. Physical seating and printed cards apply to offline sittings and the offline leg of hybrid exams. Online-only exams do not receive physical seats. Staff provide a date range and confirm a valid duration when one is not available.

Before production rollout:

1. Review and apply `services/academic/prisma/manual/2026-12-05_exam-venues-admit-cards.sql` against the deployed Academic PostgreSQL schema. The migration is additive and idempotent, but it does not guess which new sitting owns a historical exam-wide seat row; those rows remain unassociated until an administrator reviews them.
2. Configure at least one valid active Finance fee template with exam clearance enabled for each school that will issue cards. No matching configuration intentionally blocks issuance and check-in.
3. Deploy Academic and Finance with the internal service credentials and URLs configured, then verify the Finance outage/fail-closed behavior and the new capability claims with real school-role sessions.
4. Run database-backed concurrency/migration tests and browser-level checks for the drawer, PDF output, QR scanning workflow, responsive layouts, and screen-reader behavior. Pure helper tests and the repository type-check do not replace these environment-specific checks.
5. Email delivery and digital credentials for online-only exams are not part of this implementation. Add them only as separate workflows with their own delivery, verification, and permission policies.

## 13. Key files and service boundaries

- Parent Access page and reset UI: `src/features/parent-access/Page.tsx`, `src/lib/passwordResetPolicy.ts`
- Parent Access navigation, labels, and translations: `src/constants/navByRole.ts`, `src/lib/capabilities.ts`, `src/i18n/catalogs/en.ts`, `src/i18n/catalogs/translations.ts`
- Parent Access Identity policy, routes, controller, service, and tests: `services/identity/src/domain/passwordResetPolicy.ts`, `services/identity/src/routes/parentAccessRoutes.ts`, `services/identity/src/controllers/parentAccessController.ts`, `services/identity/src/services/parentAccessService.ts`, `tests/password-reset-policy.test.ts`
- Exam Details: `src/features/exam-details/Page.tsx`
- Existing schedule UI: `src/features/exams/components/ExamScheduleModal.tsx`
- Existing drawer primitive: `src/components/ui/DetailDrawerShell.tsx`
- Schedule controller/routes/service: `services/academic/src/controllers/examController.ts`, `services/academic/src/routes/examRoutes.ts`, `services/academic/src/services/examScheduleService.ts`
- Schedule schema/helpers/tests: `services/academic/prisma/schema.prisma`, `services/academic/src/validation/schemas.ts`, `services/academic/src/lib/examSchedule.ts`, `tests/exam-schedule.test.ts`
- Seating groundwork: `src/features/exam-details/components/ExamSeatingModal.tsx`, `src/features/exam-details/components/admitCardPdf.ts`
- Finance boundary: `services/academic/src/lib/financeClient.ts`, `services/finance/src/routes/financeRoutes.ts`, `services/finance/src/services/financeService.ts`, `services/finance/src/lib/feePaymentMath.ts`
- Student roster boundary: `services/academic/src/lib/classroomClient.ts`, `services/academic/src/lib/identityClient.ts` (extend/use an authoritative active-status contract if needed)
- Finance endpoint implementation: `services/finance/src/routes/financeRoutes.ts`, `services/finance/src/controllers/financeController.ts`, `services/finance/src/services/financeService.ts`, `services/finance/src/validation/schemas.ts`, `services/finance/src/lib/feePaymentMath.ts`

