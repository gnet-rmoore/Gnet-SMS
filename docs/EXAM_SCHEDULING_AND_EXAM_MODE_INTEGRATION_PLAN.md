# Exam Scheduling & Exam Mode Integration — Comprehensive Implementation Plan

> **Status:** In progress · **Date:** 2026-12-09 · P0 + P1 core implemented (see §18)
> **Scope:** Exam sittings/scheduling, conflict and rest rules, override policy, auto-scheduling ("Auto Fill"), proctoring, exam locations/venues, and the unified Exams ↔ Exam Mode ↔ Scheduling workflow.
> **Companions:** `docs/exam-details-and-scheduling-implementation-plan.md`, `docs/EXAM_SYSTEM_OVERHAUL_PLAN.md`, `docs/ONLINE_EXAMS_FIXES_AND_GAPS_PLAN.md`, `docs/CLASS_SCHEDULE_SLOT_AVAILABILITY_PLAN.md`, `docs/EXAM_PAPER_APPROVAL_PLAN.md`, `EXAM_MANAGEMENT_IMPLEMENTATION_PLAN.md`
> **Supersedes (scheduling parts only):** §6 of `docs/exam-details-and-scheduling-implementation-plan.md` and the exam-schedule items of `docs/EXAM_SYSTEM_OVERHAUL_PLAN.md` Phase 5.
> **Owners:** Academic service (backend) · SPA · Product (policy values, override rules)

---

## 0. Executive summary

Exam scheduling exists end-to-end (sittings, venues, proctors, seating, admit cards, auto-proposal/auto-apply), but it is **not production-ready** as a scheduling system:

1. **The conflict engine only compares exam sittings with exam sittings.** It never checks the teacher's timetable, staff leave, the school calendar, rest gaps, or daily load. A proctor can be placed in an exam while teaching a class, right after another 3-hour sitting, four times in one day, and the system reports "no conflicts".
2. **Conflicts are absolute.** There is no reasoned, permissioned, audited override, although the product requires one.
3. **Auto Fill is a naive 15-minute scan** for one class: it returns five near-identical slots, ignores school hours/weekends, teacher availability, proctor availability, rest, and fairness, and performs no batch planning.
4. **Exam Mode, Exams, and Scheduling are separate worlds.** Delivery mode does not drive scheduling requirements; paper approval does not gate scheduling; the proctor console is exam-scoped rather than sitting-scoped and is authorized by subject teaching, not by the proctor assignment; the per-student online window is computed as a **union of all sittings**, so a student can sit in the wrong window.
5. **Locations are split between a canonical venue catalog and a legacy free-text room**, with no cross-matching, no per-venue allocation, and no venue attributes.

This plan fixes the verified defects, defines one scheduling rule engine (shared by manual, preview, proctor assignment and auto-scheduling), adds a formal override policy, rebuilds Auto Fill as a deterministic constrained planner, and unifies Exams / Exam Mode / Exam Scheduling into one sitting-centric workflow.

---

## 1. Current state (verified in code)

### 1.1 Backend

| Area | File | What exists |
| :--- | :--- | :--- |
| Sitting CRUD | `services/academic/src/services/examScheduleService.ts` | `createForExam` (875–1000), `updateFor` (1003–1154), `deleteFor` (1157–1173) |
| Conflict engine | same, `findScheduleConflicts` (163–257), `assertNoScheduleConflict` (259–293) | Half-open overlap; class, school-wide, student roster, room string, venue IDs, legacy `invigilatorId` + `ExamProctorAssignment` |
| Pure rules | `services/academic/src/lib/examSchedule.ts` | `getScheduleConflictReasons` (17–60), `windowsOverlap` (206–218), `resolveStudentWindow` (225–243), `computeExamEnvelope` (188–203), `validateScheduleWindow` (153–166), `isOutsideAvailabilityWindow` (168–182) |
| Auto Fill | `examScheduleService.ts` `proposeAutoSchedule` (554–693), `applyAutoSchedule` (695–872) | 15-minute scan, first five conflict-free windows, single class, all-or-nothing apply |
| Proctors | same, `setProctors` (1724–1803) | Replaces the set; overlap-checked |
| Venues | same, `listVenues`/`createVenue` (346–377), `getSelectedVenues` (62–79) | School-scoped catalog with capacity |
| Seating / cards | same (1175–1693) | Sitting/venue scoped, Finance clearance, admit-card lifecycle |
| Models | `services/academic/prisma/schema.prisma` 88–289 | `Exam` (mode fields 104–128), `ExamSchedule` (150–178), `ExamVenue` (181–195), `ExamScheduleVenue` (198–211), `ExamProctorAssignment` (215–229), `ExamSeatAllocation` (232–265) |
| Online attempt | `services/academic/src/services/onlineExamService.ts` | `startAttempt` audience + sitting window (1881–1940); proctor actions; kiosk/violations; live SSE/Socket.IO |
| Proctor console API | `services/academic/src/routes/onlineExamRoutes.ts` | `/api/exams/:id/live-attempts` (182), `/live-stream` (190), warn/flag/force-submit/extend (326–356), screen frames (360–397) |

### 1.2 SPA

| Area | File | What exists |
| :--- | :--- | :--- |
| Sitting scheduler | `src/features/exams/components/ExamScheduleModal.tsx` | List, add sitting, venues, proctor editor, auto-slot finder, debounced conflict preview (176–204) |
| Create exam | `src/features/exams/components/ScheduleExamModal.tsx` + `src/features/exams/scheduleExamValidation.ts` | Period/component window, delivery mode, paper deadline, availability window |
| Exam metadata | `src/features/exams/components/EditExamModal.tsx` | Title, dates, delivery mode, paper deadline, availability window |
| Exam details | `src/features/exam-details/Page.tsx` | Schedule & admission, paper/delivery, grades/results, seating |
| Proctor console | `src/features/online-exam/ProctorPage.tsx` | Live attempts, filters, feed, warn/flag/extend/force-submit, push to gradebook |
| Class timetable | `src/features/class-schedule/Page.tsx` | Slot availability, rest/workload panel, Auto-fill that only fills empty cells |

### 1.3 What the rest-gap engine already does (timetable only)

`services/academic/src/lib/availabilityHelpers.ts` already owns the concepts we need: `SchedulingPrefs` (restGapMinutes 10, maxConsecutive 3, maxLessonsPerDay 6, maxTeacherDayLoad 8), `gapMinutes`, `teacherDayProfile`, `computeTeacherSlotAvailability`, `computeWorkloadWarnings`, `computeClassroomOccupancy`, `suggestAssignments`. **Exam scheduling does not use any of it.** The plan below moves the shared rules into one place used by both.

---

## 2. Findings — verified defects, bugs and production risks

Severity: **P0** = wrong/unsafe behavior in production, **P1** = missing required rule or data-integrity risk, **P2** = UX/performance/hardening.

### 2.1 Conflict detection correctness

| ID | Sev | Finding | Evidence |
| :-- | :-- | :--- | :--- |
| **S1** | P0 | **Teachers/proctors are never checked against the class timetable.** A proctor can be assigned while teaching. | `findScheduleConflicts` (163–257) queries only `examSchedule`; no `timetableEntry` access anywhere in the service. |
| **S2** | P0 | **No rest gap, consecutive-sitting or daily-load rule.** Back-to-back and marathon invigilation is always allowed. | No reason codes beyond overlap; `getScheduleConflictReasons` (17–60) has no rest/load concept. |
| **S3** | P0 | **No override path.** Any conflict is a hard 409; product requires flagging with override. | `assertNoScheduleConflict` (259–293) always throws. |
| **S4** | P1 | **Room string and venue catalog can double-book the same physical space.** A sitting with `room: "Main Hall"` does not conflict with one reserving venue "Main Hall". | `getScheduleConflictReasons` compares `room` only to `room`, venues only to venues (`lib/examSchedule.ts` 50–55). |
| **S5** | P1 | **Capacity is only summed across venues.** No per-venue headcount, no equipment/accessibility fit. | `examScheduleService.ts` 934–946, 1084–1096. |
| **S6** | P1 | **Holidays / non-instructional days / weekends are not checked.** Sittings can land on a holiday. | `checkInstructionalDay` exists in `calendarService.ts` (430–447) but is never called from scheduling. |
| **S7** | P1 | **Staff leave is not checked.** No client to the staff service exists in Academic. | Only `identityClient`, `classroomClient`, `financeClient`, `summaryClients`, `mailClient` in `services/academic/src/lib`. |
| **S8** | P1 | **Concurrent overlapping writes rely on application checks only.** No DB exclusion constraint; SERIALIZABLE without predicate guarantees can miss insert-vs-insert. | `createForExam` transaction (928–990); only row-level uniques on child tables. |
| **S9** | P2 | **Legacy scalar `invigilatorId` never migrated.** Two sources of proctor truth: it is written on create/update, still merged into conflict checks, never returned by `listProctors`, and never cleared by `setProctors`. | `ExamSchedule.invigilatorId` (schema 159); merged at 205–208; `setProctors` 1779–1790. |
| **S10** | P2 | **Conflict scan is O(all overlapping school sittings) + N roster HTTP calls.** | Loads every overlapping row (184–190) and fetches rosters per row (223–238). |
| **S11** | P1 | **Conflict preview cannot include proctors.** The preview schema only carries `invigilatorId`; the multi-proctor set is validated only after assignment. | `examScheduleBaseSchema` (`validation/schemas.ts` 143–152); SPA preview sends no proctor list. |
| **S12** | P1 | **Scheduling is not gated by paper approval or Exam Mode readiness.** An unapproved paper or ONLINE exam with no proctor can be scheduled. | `createForExam` (875–1000) checks the window, class, roster, venues, capacity, conflicts only. |
| **S13** | P2 | **No sitting lifecycle status.** No PLANNED/CONFIRMED/IN_PROGRESS/COMPLETED/CANCELLED, no lock. | `ExamSchedule` schema 150–178. |
| **S14** | P2 | **Hybrid legs are not considered.** Capacity counts the full class roster even for students sitting online; offline legs are not filtered. | Roster from `getClassroomMembers` only; `ExamPaperRosterFlag.leg` is not read by scheduling. |

### 2.2 Auto Fill ("Auto Scheduling")

| ID | Sev | Finding | Evidence |
| :-- | :-- | :--- | :--- |
| **A1** | P0 | **No school-hours awareness.** Candidates step every 15 minutes from range start, including nights and weekends. | `proposeAutoSchedule` 608–610, 634–683. |
| **A2** | P0 | **The five proposals are near-duplicates** (08:00, 08:15, 08:30…), not meaningful alternatives. | Loop stops at `proposals.length < 5` (634–683). |
| **A3** | P0 | **Only one class at a time**; there is no multi-class exam-week planning. | `classId` is a single required input (557–564). |
| **A4** | P0 | **No teacher/proctor availability, rest, leave, or load** in candidate filtering. | Only `getScheduleConflictReasons` + student roster (641–673). |
| **A5** | P1 | **No global optimization or fairness.** First valid slot wins; no balancing across days, proctors, rooms. | Greedy scan. |
| **A6** | P1 | **No per-venue allocation** in proposals. | `venueIds` echoed, capacity only checked in aggregate (604–607). |
| **A7** | P1 | **Stale proposals in the SPA.** Changing class/range/duration does not clear proposals; only venue toggles do. | `ExamScheduleModal.tsx` 287–292 vs 320–349. |
| **A8** | P1 | **No idempotency key** on auto-apply; retries depend on incidental conflict errors. | `applyAutoSchedule` 695–872. |
| **A9** | P2 | **No explanation of rejected candidates.** Only `NO_CONFLICT_FREE_SLOT`. | 690–692. |
| **A10** | P2 | **N+1 roster lookups** per busy sitting. | 630–633. |
| **A11** | P1 | **No automatic proctor assignment.** Staff must pick proctors before Auto Fill. | 595–599. |
| **A12** | P1 | **No plan-level preview/diff**; applying is all-or-nothing with no per-class alternatives. | `applyAutoSchedule` 695–872. |

### 2.3 SPA / UX

| ID | Sev | Finding | Evidence |
| :-- | :-- | :--- | :--- |
| **U1** | P0 | **No edit-sitting path.** The update API is unused; only add/delete/proctors/venues. | `ExamScheduleModal.tsx` rows 446–513; `examsApi` has no update wrapper used. |
| **U2** | P0 | **No override UI** (conflicts hard-block the submit). | 216–219, 866–896. |
| **U3** | P1 | **Stale conflict-preview race.** In-flight preview responses are not discarded when inputs change. | Debounced effect 176–204 (no request token/abort). |
| **U4** | P1 | **The proctor editor silently drops existing non-TEACHER proctors** (e.g. VPI, IT support); saving then deletes them. | 255–265 filters to `teacherStaff`, then `setProctors` replaces the set. |
| **U5** | P1 | **Saving proctors has no conflict preview**; conflicts only appear as a server error. | 382–396. |
| **U6** | P1 | **No timezone shown** in sitting inputs; browser-local time is silently submitted. | `datetimeLocal` 63–67; sitting form 841–853. |
| **U7** | P2 | **No calendar/time-grid view** of sittings; list only. | 446–513. |
| **U8** | P2 | **Venue-manage capability read from `user.capabilities`**, but capabilities live on the auth store root; custom-role grants are ignored. | 80–85 vs `useAuthStore((s) => s.capabilities)` elsewhere. |
| **U9** | P2 | **Preview failures collapse to `PREVIEW_FAILED`**, losing server detail. | 197–198. |
| **U10** | P2 | **Session is free text**; no canonical Morning/Afternoon sessions. | Schema 158; form 829–840. |
| **U11** | P1 | **No sitting status, lock, or check-in entry** from the schedule drawer. | Rows 446–513. |

### 2.4 Exam Mode ↔ Scheduling integration

| ID | Sev | Finding | Evidence |
| :-- | :-- | :--- | :--- |
| **M1** | P0 | **Per-student online window is the union of all matching sittings.** With Arts 08:00–10:00 and Science 10:00–12:00, a student can start at 08:00 with an end extended to 12:00. | `resolveStudentWindow` (lib/examSchedule.ts 225–243) takes min start / max end; used at `onlineExamService.ts` 1909 and capping the attempt at 1940. |
| **M2** | P0 | **Proctor console is exam-scoped, not sitting-scoped.** With multiple sittings, a proctor cannot tell who belongs to which sitting/room. | `ProctorPage.tsx` loads `/api/exams/:id/live-attempts` (113–116). |
| **M3** | P0 | **Proctor access is authorized by subject teaching, not by `ExamProctorAssignment`.** An assigned proctor who does not teach the subject is denied; an unassigned teacher who teaches it gets in. | `ProctorPage.tsx` 119–129. |
| **M4** | P1 | **Delivery mode does not drive scheduling requirements.** ONLINE can be scheduled with no computer lab/proctor; OFFLINE/HYBRID do not require per-leg planning. | `createForExam` 917–946; only "not ONLINE requires venue". |
| **M5** | P1 | **Paper approval does not gate scheduling.** | Same (no `paperStatus` read). |
| **M6** | P1 | **Hybrid online/offline legs are disconnected from sittings.** `ExamPaperRosterFlag.leg` is not used by schedule, seating, or attempt windows. | Schema 343–359; scheduling never reads it. |
| **M7** | P1 | **Exam Mode configuration is fragmented** across `ScheduleExamModal`, `EditExamModal`, and `PATCH /api/exams/:id/online-config` with no single readiness view. | SPA files above; `onlineExamRoutes.ts` 113–118. |
| **M8** | P2 | **No unified exam lifecycle.** Exam status, paper status, schedule state, mode readiness, seat/card state and release state are independent fields with no single pipeline. | `Exam` schema 100–128. |
| **M9** | P2 | **No collaboration surface.** Notes exist only per sitting; no change log, no notifications for schedule changes, no handoff between author → reviewer → scheduler → proctor. | `ExamSchedule.note` (162). |
| **M10** | P2 | **Proctor warnings and flags are ephemeral.** They only emit events; nothing is persisted, so the 30-second refresh in the console loses flag state. | `onlineExamService.ts` 1480–1506; `ProctorPage.tsx` 211–218. |
| **M11** | P2 | **Students never receive live proctor warnings or extensions.** The attempt room is supported server-side, but the take page does not subscribe. | `server.ts` 125–146; `TakePage.tsx` never calls `useExamSocket`; extensions only arrive on the next answer save (`TakePage.tsx` 216–219). |
| **M12** | P2 | **Duplicate SSE route.** The first `/live-stream` route returns 410 and shadows the real handler; the SPA consumes Socket.IO anyway. | `onlineExamRoutes.ts` 94–103 vs 189–195. |
| **M13** | P1 | **`School.examDeliveryDefault` is dead.** It is not in `schoolUpdateSchema`, no SPA reads it, and Academic defaults every exam to ONLINE. | `schoolService.ts` 376–384; `validation/schemas.ts` 225–312; `examService.ts` 616–619. |
| **M14** | P1 | **Three mode sources can diverge:** `Exam.deliveryMode`, `Exam.isOnline`, `ExamPaperPackage.deliveryMode`. Direct exam edit writes one, online config can flip `isOnline` alone, paper review syncs all. | `examService.ts` 781–786, 819–841; `onlineExamService.ts` 803–806; `examPaperService.ts` 726–730. |
| **M15** | P2 | **`kioskConfig.allowReconnect` is stored but never read** by finalize/socket logic. | `onlineExamKiosk.ts` 111–114; `AuthorPage.tsx` 451–460. |
| **M16** | P1 | **A proctor extension is not reflected in the running student timer.** The heartbeat returns `endsAt` but the takeover ignores it; the student only picks it up on the next answer save or reload. | `TakePage.tsx` 379–392 vs `onlineExamService.ts` 2261–2266. |

### 2.5 Proctor and location

| ID | Sev | Finding | Evidence |
| :-- | :-- | :--- | :--- |
| **P1** | P0 | Proctor availability/rest/load is not part of assignment (see S1/S2). | `setProctors` 1724–1803 checks overlap only. |
| **P2** | P0 | The proctor console is disconnected from proctor assignment (see M2/M3). | |
| **P3** | P1 | No staff-leave source for proctor availability (see S7). | |
| **P4** | P2 | No role requirements per exam (e.g. IT support for online, lead invigilator for large venues); any validated staff member can take any role. | `normalizeProctors` 81–106. |
| **P5** | P2 | No proctor check-in/attendance or replacement flow in the console. | `ExamProctorAssignment` has no status fields (schema 215–229). |
| **P6** | P1 | Auto Fill does not propose proctors (see A11). | |
| **P7** | P2 | No fairness/rotation across proctors. | |
| **P8** | P2 | **`ExamProctorAssignment.role` has no authorization effect.** LEAD / IT_SUPPORT / INVIGILATOR are stored but console access and actions use only broad roles. | `examRoutes.ts` 208–223; `liveExamEvents.ts` 70–75. |
| **P9** | P2 | **Role inconsistencies.** VPA can manage schedules/proctors but cannot open the proctor console; SUPER_ADMIN receives socket auth but is not a proctor role. | `examRoutes.ts` 32–34; `App.tsx` 572–595; `server.ts` 53–65, 110–146. |
| **V1** | P1 | Legacy free-text `room` not migrated to canonical venues. | `ExamSchedule.room` (156); UI 458–462. |
| **V2** | P1 | Room ↔ venue cross-matching missing (see S4). | |
| **V3** | P1 | No per-venue roster split preview at scheduling time (only at seat generation). | `previewSeats` 1175–1274 is separate. |
| **V4** | P2 | Venues have no type/accessibility/equipment metadata. | `ExamVenue` 181–195. |
| **V5** | P2 | No venue-usage calendar view. | |
| **V8** | P2 | **Venue capacity snapshots go stale.** `ExamScheduleVenue.capacity` is copied at assignment and never refreshed when the venue capacity changes. | `updateVenue` 379–401; snapshots at 981, 1134, 814. |
| **V9** | P1 | **School-wide sittings (`classId = null`) cannot generate seats/admit cards** because a class is required. | `examScheduleService.ts` 1185–1187. |
| **V10** | P2 | **Admit-card verification has no UI and students have no admit-card view**; printing exists only inside the admin seating modal. | `examRoutes.ts` 270–275; `ExamSeatingModal.tsx` 107–155. |
| **V11** | P2 | **Online exams have no location/seat/admit-card path** (seating is explicitly blocked for ONLINE). Decide whether online students need a lab/room or a purely digital credential. | `examScheduleService.ts` 1188–1190; `ExamScheduleModal.tsx` 490. |

---

## 3. Target model and invariants

### 3.1 Principles

1. **One rule engine.** Manual create/update, preview, proctor assignment, auto-plan and apply all call the same pure conflict evaluator. The UI renders its output; it never re-implements rules.
2. **Advisory in the UI, authoritative on the server.** The preview explains; the write re-validates in a transaction.
3. **Flag, explain, then allow a reasoned override** (per the product requirement) — except for the non-overridable data-integrity class.
4. **Sitting-centric.** `ExamSchedule` is the unit of time/place/people. Attempts, proctors, venues, seats and cards hang from a sitting.
5. **Mode-aware.** ONLINE / OFFLINE / HYBRID change what a sitting requires; the same pipeline validates it.
6. **Deterministic and explainable auto-planning.** No "AI" claims; every proposal lists checked constraints and a score breakdown.
7. **Fail closed.** If a required fact cannot be verified (Identity, staff, roster, calendar), the operation is blocked or downgraded to an explicit warning, never silently assumed safe.
8. **Half-open intervals** `[startAt, endAt)` everywhere; back-to-back is allowed unless a rest rule says otherwise.

### 3.2 Resource model

A sitting reserves these resources:

| Resource | Key | Source |
| :--- | :--- | :--- |
| Class / cohort | `classId` (null = school-wide) | Classroom service |
| Every rostered student | student IDs (roster intersection) | Classroom membership + Identity active flag |
| Canonical venue | `ExamScheduleVenue.venueId` | `ExamVenue` |
| Physical room (legacy) | normalized `room` | migrated to venue |
| Proctors / invigilators / IT | `ExamProctorAssignment.userId` (+ legacy `invigilatorId`) | Identity + Staff |
| Proctor's teaching time | teacher timetable entries | `TimetableEntry` (same DB) |
| Proctor's leave | staff leave rows | Staff service (new client) |
| Student's other exams | other sittings | `ExamSchedule` |
| Instructional day | school calendar | `SchoolCalendarEvent` + `checkInstructionalDay` |

### 3.3 Severity and override policy

Each conflict carries `code`, `severity` (`BLOCK | WARN | INFO`), `overridable` (boolean), `resource`, `conflictingScheduleId`, `message`, and safe details.

| Conflict | Default | Overridable | Notes |
| :--- | :--- | :--- | :--- |
| `INVALID_WINDOW` (end ≤ start, invalid date) | BLOCK | **No** | Bad data |
| Cross-tenant / unknown class, venue, proctor | BLOCK | **No** | Security |
| `VENUE_CAPACITY_EXCEEDED` (sum or per venue) | BLOCK | **No** | Physically impossible |
| `CLASS_OVERLAP` (same class, any exam) | BLOCK | Yes, with reason | Admin may intentionally combine |
| `SCHOOL_WIDE_OVERLAP` | BLOCK | Yes, with reason | |
| `STUDENT_OVERLAP` | BLOCK | Yes, with reason | |
| `VENUE_OVERLAP` | BLOCK | Yes, with reason | |
| `PROCTOR_OVERLAP` | BLOCK | **Yes** | Explicit product requirement |
| `PROCTOR_TEACHING_OVERLAP` (timetable) | BLOCK | **Yes** | |
| `PROCTOR_REST_GAP` (< configured gap) | WARN | Yes (warn already) | Default gap **15 min** |
| `PROCTOR_CONSECUTIVE_LIMIT` (> 2 in a row) | WARN | Yes | |
| `PROCTOR_DAILY_LOAD` (> 3 sittings or > 300 min/day) | WARN | Yes | |
| `PROCTOR_LEAVE` | BLOCK | **Yes** | Leave can change |
| `PROCTOR_NOT_ELIGIBLE` (inactive, wrong school) | BLOCK | **No** | |
| `OUTSIDE_AVAILABILITY_WINDOW` | BLOCK | Yes for admins | |
| `OUTSIDE_COMPONENT_WINDOW` | WARN | Yes | Calendar template is advisory |
| `HOLIDAY` / `NON_INSTRUCTIONAL_DAY` | WARN | Yes | Schools do run holiday exams |
| `OUTSIDE_SCHOOL_HOURS` | WARN | Yes | |
| `PAPER_NOT_APPROVED` | WARN | Yes | Until paper workflow completes |
| `MODE_REQUIREMENT_MISSING` (e.g. online without proctor) | WARN | Yes | Readiness is surfaced |
| `DURATION_EXCEEDS_WINDOW` | BLOCK | Yes | Exam duration > sitting window |
| `STUDENT_BACK_TO_BACK` (same day, < rest) | WARN | Yes | Info-level option |

Override mechanics:

- Requires capability `action.exams.schedule.override` (default: School Admin, Principal, VPI; configurable).
- The override dialog states each conflict, the reason, and the consequence; the reason is mandatory (≥ 10 chars) and stored per conflict.
- The sitting stores `overrideReason`, `overriddenById`, `overriddenAt`, and an immutable `ExamScheduleOverride` row with a JSON snapshot of the conflicts at override time.
- Overrides are **per sitting**, never a permanent rule change. They do not suppress future re-checks (a later proctor change re-flags rest).
- Non-overridable conflicts cannot be bypassed by anyone, including Super Admin (except tenant-scoping, which is simply never allowed).
- Audited through `SystemLog` (`exam_schedule_override`).

Rest/load values are school-configurable (`School.examSchedulingPrefs` JSON) with the defaults above.

---

## 4. Data model changes (additive)

`services/academic/prisma/schema.prisma` (plus idempotent SQL in `prisma/manual/`):

```prisma
model ExamSchedule {
  // ...existing...
  status            String    @default("PLANNED") // PLANNED | CONFIRMED | IN_PROGRESS | COMPLETED | CANCELLED
  source            String    @default("MANUAL")  // MANUAL | AUTO
  locked            Boolean   @default(false)
  overrideReason    String?
  overriddenById    String?
  overriddenAt      DateTime?
  autoPlanId        String?
  overrides         ExamScheduleOverride[]
  reservations      ExamResourceReservation[]
  @@index([schoolId, status, startAt])
  @@index([autoPlanId])
}

model ExamScheduleOverride {
  id              String   @id @default(uuid())
  schoolId        String
  examScheduleId  String
  conflictCode    String
  reason          String
  conflictsJson   String   // snapshot at override time
  createdById     String
  createdAt       DateTime @default(now())
  schedule        ExamSchedule @relation(fields: [examScheduleId], references: [id], onDelete: Cascade)
  @@index([schoolId, examScheduleId])
  @@schema("academic")
}

model ExamProctorAssignment {
  // ...existing...
  status      String    @default("ASSIGNED") // ASSIGNED | CHECKED_IN | NO_SHOW | REPLACED
  checkedInAt DateTime?
  note        String?
}

model ExamVenue {
  // ...existing...
  venueType     String? // HALL | CLASSROOM | LAB
  accessibility String? // JSON or comma labels
  equipment     String? // JSON: projectors, computers, etc.
}

/// Generic resource reservation so the database can enforce overlap.
/// Written with normal Prisma fields; the exclusion constraint is added in SQL.
model ExamResourceReservation {
  id             String   @id @default(uuid())
  schoolId       String
  examScheduleId String
  resourceType   String   // CLASS | STUDENT | VENUE | PROCTOR
  resourceId     String
  startAt        DateTime
  endAt          DateTime
  schedule       ExamSchedule @relation(fields: [examScheduleId], references: [id], onDelete: Cascade)
  @@index([schoolId, resourceType, resourceId, startAt])
  @@index([examScheduleId])
  @@schema("academic")
}
```

Manual SQL adds (half-open range matches every other rule in this plan):

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE academic."ExamResourceReservation"
  ADD CONSTRAINT exam_reservation_no_overlap
  EXCLUDE USING gist (
    "resourceType" WITH =,
    "resourceId" WITH =,
    tstzrange("startAt", "endAt", '[)') WITH &&
  );
```

> **Review note (rev 2):** an earlier draft used a Prisma `Unsupported("tstzrange")` column. That would force raw SQL for every reservation write and could not be read through the Prisma client. Expression-based exclusion over ordinary `DateTime` columns is simpler and fully supported.

Rationale: serializable transactions alone do not guarantee insert-vs-insert protection for predicate overlaps. Reservations make double-booking impossible at the database level, regardless of concurrency. The application still performs the rich check (rest, timetable, leave) before writing; the constraint is the last line of defense. If the extension cannot be enabled in the target environment, use PostgreSQL advisory locks keyed by `(schoolId, resourceType, resourceId, day)` plus bounded retries and document the weaker guarantee.

School settings:

```prisma
model School {
  /// JSON: { restGapMinutes, maxConsecutiveSittings, maxSittingsPerDay, maxProctorMinutesPerDay, overrideRoles }
  examSchedulingPrefs String?
}
```

Identity schema gets `examSchedulingPrefs` only if Settings edits it there; otherwise keep it in Academic's own `School`-adjacent config table. **Recommendation:** put it on Academic's own settings table so Identity stays the tenant/identity owner:

```prisma
model ExamSchedulingConfig {
  schoolId           String   @id
  restGapMinutes     Int      @default(15)
  maxConsecutive     Int      @default(2)
  maxSittingsPerDay  Int      @default(3)
  maxProctorMinutes  Int      @default(300)
  overrideRoles      String?  // JSON array; defaults to admin/principal/VPI
  updatedById        String?
  updatedAt          DateTime @updatedAt
  @@schema("academic")
}
```

---

## 5. The unified rule engine

### 5.1 Pure library (new)

`services/academic/src/lib/examSchedulingRules.ts`:

```ts
export type ExamResourceSet = {
  classId: string | null;
  rosterIds: Set<string> | null;      // null = school-wide / unknown (fail closed)
  venueIds: string[];
  proctorIds: string[];
  room?: string | null;
};
export type ExamSittingRef = {
  id: string; examId: string; schoolId: string;
  classId: string | null; room: string | null;
  startAt: Date; endAt: Date;
  venueIds: string[]; proctorIds: string[];
  rosterIds: Set<string> | null;
  status?: string;
};
export type ConflictContext = {
  prefs: ExamSchedulingPrefs;
  proctorBusy: Array<{ userId: string; startAt: Date; endAt: Date; kind: "EXAM" | "TIMETABLE" | "LEAVE"; label?: string }>;
  existingSittings: ExamSittingRef[];
  holidays?: Array<{ date: string; title?: string | null }>;
  schoolHours?: Array<{ dayOfWeek: number; start: string; end: string }>;
  mode?: "ONLINE" | "OFFLINE" | "HYBRID";
  paperApproved?: boolean;
};
export function evaluateSittingConflicts(
  proposed: { startAt: Date; endAt: Date; durationMinutes?: number; resources: ExamResourceSet },
  context: ConflictContext
): ExamConflict[];   // code, severity, overridable, message, details, conflictingScheduleId
```

`reasons` from the existing `getScheduleConflictReasons` become codes inside this richer result (keep it as the overlap primitive). Rest/load helpers reuse `gapMinutes` and `teacherDayProfile` from `availabilityHelpers.ts` (move shared pieces to `schedulingHelpers.ts` if needed).

### 5.2 Service integration

- `findScheduleConflicts` becomes a loader that builds `ConflictContext` and calls the pure evaluator.
- `assertNoScheduleConflict` becomes `assertNoBlockingConflicts(..., { allowOverridden: true })`: it returns `{ blocking, warnings }`. Blocking conflicts throw `409 SCHEDULE_CONFLICT` with the full array; the SPA can resubmit with `overrides: [{ code, reason }]`.
- Create, update, proctor replacement, and auto-apply all use it.
- `previewConflicts` accepts the full proposed payload (class, start/end, venueIds, proctors, mode) and returns `{ ok, conflicts, suggestions, checked: [...] }`. `checked` explicitly lists the constraints that could be verified so the UI never claims more than the server did.
- Proctor assignment (`setProctors`) runs the same evaluator and supports overrides.
- Holidays/instructional days call `checkInstructionalDay` / `getInstructionalDays`.
- Staff leave: new `services/academic/src/lib/staffClient.ts` calling a bounded internal endpoint `GET /api/internal/schools/:schoolId/staff-availability?from&to&userIds=` in the staff service, returning approved leave intervals + active status. Fail closed (block with `PROCTOR_LEAVE_UNVERIFIED`) when unavailable, with an override.

### 5.3 Performance

- Load overlapping sittings once, join child tables, batch rosters (`getClassroomMembers` per unique class, cached).
- Batch proctor leave and timetable entries in one query window.
- Cache within the request; keep the whole evaluation O(sittings in window + roster size).

---

## 6. Auto Fill / Auto Scheduling v2

### 6.1 Product behavior

- Entry points: **per exam** (plan all sittings for one exam) and **exam week** (plan many exams/classes together, optional).
- Staff chooses: date range, school-day hours (default from bell schedule), candidate classes, venues (or "auto-pick"), proctors (or "auto-assign"), and whether to respect streams/subject-room constraints.
- The planner returns a **plan preview**:
  - one card per requested sitting with date/time, assigned venue(s) + per-venue headcount, proctor(s), score breakdown and warnings;
  - per-class alternatives (top 3) with reasons;
  - skipped items with a concrete reason (`NO_VENUE`, `NO_PROCTOR`, `NO_VALID_TIME`, `CAPACITY`, `TEACHER_UNAVAILABLE`, `HOLIDAY`, `REST_RULE`);
  - a summary of resource utilization.
- Nothing is written until the user selects items and confirms. Apply is atomic and idempotent.

### 6.2 Algorithm (deterministic, explainable)

Inputs: exam(s), delivery mode, duration, range, school timezone, bell periods/school hours, calendar (holidays, exam window, availability window), classes + rosters + streams, venues + capacities + attributes, eligible proctors + their timetable/leave/load, existing sittings, config thresholds.

> **Duration authority:** `Exam.duration` defaults to 60 and the schema documents it as a placeholder until the paper is approved. The planner must treat a placeholder/unconfirmed duration as missing and require staff to confirm it before generating proposals (same rule as `docs/exam-details-and-scheduling-implementation-plan.md` §4 decision 8).

**Proctor staffing rule (configurable):** at least 1 proctor per sitting, 1 per venue, 1 LEAD for large sittings, and 1 proctor per N students (default N = 30); ONLINE sittings additionally require IT_SUPPORT when the kiosk requires screen share. The planner must be able to satisfy or explicitly report each requirement.

1. **Candidate generation**
   - Days in range that are instructional (configurable), aligned to the school timezone.
   - Slots per day = bell period starts (or school-hour grid at a configurable step, default 15 min), each window = `duration + buffer`.
   - Deduplicate candidates per (day, start).
2. **Hard-constraint filter** (same rule engine): window bounds, class/student overlap, venue overlap/capacity, proctor overlap/timetable/leave, holiday if configured as hard, rest gap if configured as hard.
3. **Soft scoring** per candidate:
   - `+` earliest days (exam-week spreading), `+` preferred periods (morning for core subjects), `+` proctor rest surplus, `+` proctor load balance, `+` venue utilization fit, `+` student day concentration (fewer exam days), `+` proctor-subject familiarity; `−` consecutive sittings, `−` long invigilation blocks.
   - Weights are configurable and returned with the proposal.
4. **Assignment across classes**: most-constrained-first ordering (fewest candidates), greedy assignment, then bounded local search (swap/reassign) to improve the objective; deterministic seed and a time/iteration budget (e.g. 2 s / 5 000 iterations). No randomness across runs.
5. **Proctor matching** per slot: greedy/bipartite matching maximizing eligibility and fairness, honoring per-venue minimum proctor counts, IT support requirement for online sittings, and rest/load rules.
6. **Venue allocation** per slot: choose the fewest venues whose summed capacity ≥ roster, respecting venue type/equipment; split the roster deterministically (roster order) across venues; report per-venue headcount.
7. **Return top-N plans** (default 3) with full explanations.

No candidate is marked conflict-free if a required resource could not be verified; the plan says `UNVERIFIED: staff availability` instead.

### 6.3 Apply

- `POST /api/exams/:id/schedule/auto-plan/apply` with `{ planId, selectedKeys[], overrides[], idempotencyKey }`.
- Re-validate the entire batch with the rule engine inside one transaction, write reservations, and commit all-or-none (same policy as today, now with explanations).
- `planId` is stored on created sittings (`ExamSchedule.autoPlanId`) for traceability.
- Duplicate apply with the same idempotency key returns the original result.

### 6.4 Pure functions to test

`generateCandidateSlots`, `filterByHardConstraints`, `scoreCandidate`, `assignSittings`, `matchProctors`, `allocateVenues`, `buildPlan`, `explainPlan`. Deterministic golden snapshots.

---

## 7. Exams ↔ Exam Mode ↔ Scheduling workflow

### 7.1 One lifecycle

Add a derived `pipeline` to the exam DTO (computed, not a second source of truth):

```
DRAFT
  → PAPER_SUBMITTED → PAPER_APPROVED
  → SCHEDULED (≥1 confirmed sitting; mode requirements met)
  → READY (seats/cards when physical; proctors checked in; mode config final)
  → LIVE (first attempt/paper sitting started)
  → AWAITING_GRADES → GRADES_RELEASED → ARCHIVED
CANCELLED is terminal from SCHEDULED/READY.
```

Each stage exposes `blockers[]` and `warnings[]` with links to the fixing action. Scheduling can be prepared early but **confirmation** warns when the paper is not approved or mode requirements are missing (overridable per §3.3).

### 7.2 Mode requirements matrix

| Requirement | ONLINE | OFFLINE | HYBRID |
| :--- | :--- | :--- | :--- |
| Sitting start/end | Required | Required | Required |
| Paper approved | Warn until approved | Warn | Warn |
| Venue | Optional (recommended lab) | **Required** | Required for offline leg |
| Proctor(s) | Required when `proctorLevel != OFF` | Required | Required per leg |
| Seating + admit cards | Optional (digital credential) | **Required** | Required for offline leg |
| Attempt window | Sitting window, per student | n/a | Only `leg = ONLINE` students |
| Kiosk config | Applied | n/a | Applied to online leg |
| Paper PDF / print | Optional | Required | Required for offline leg |

### 7.3 Sitting-scoped Exam Mode

- `resolveStudentWindow` must pick **the student's sitting**, not a union: match by class, then by seat allocation/venue/stream or roster flag leg; if more than one sitting matches and no discriminator exists, return `SITTING_AMBIGUOUS` (block) instead of a union. The attempt is capped by that sitting's end.
- `ExamAttempt` gains `examScheduleId String?` (+ index) so an attempt is tied to its sitting; start sets it.
- Proctor console routes become sitting-first: `/exams/:examId/schedule/:scheduleId/proctor` (keep the exam-scoped page as an aggregate read-only view). The console shows sitting time, room/venue, roster, and only that sitting's attempts.
- Proctor authorization = assigned to that sitting (`ExamProctorAssignment`) **or** admin/leadership. Subject teaching remains a fallback only when no proctor assignment exists, and is shown as such.
- Check-in: `POST /api/exam-schedules/:id/proctor-check-in`; assignments get status.
- Live attempt list includes `examScheduleId`, venue, seat, and check-in state.
- **Persist proctor interventions:** warnings and flags become rows (or fields on the attempt) so the console can show them across refreshes and a student's record keeps the trail. `TakePage` subscribes to its attempt room so warnings, extensions and force-submit arrive live; the heartbeat's `endsAt` updates the timer without a reload.
- **One live transport:** keep Socket.IO, remove the shadowed SSE route, and document the event contract.
- **One mode source of truth:** `Exam.deliveryMode` is canonical; `isOnline` and package mode are derived (or dropped). `School.examDeliveryDefault` is validated in the school PATCH and used as the create default. `kioskConfig.allowReconnect` is either implemented in the socket/finalize logic or removed.

### 7.4 Collaboration

- **Handoff strip** on ExamDetails: Author → Reviewer → Scheduler → Proctor → Admissions → Results, each with owner, state, and primary action.
- Schedule change log (create/update/cancel/override/proctor change) visible in the drawer and `SystemLog`.
- In-app notifications to assigned proctors, class teachers, and the scheduler when a sitting changes or a conflict is overridden.
- Sitting notes (`note`) + a threaded comment field if needed; keep it simple (append-only log).
- Optimistic-lock sittings with `updatedAt`/version to avoid silent overwrite when two staff edit.

### 7.5 ExamDetails information architecture

Tabs/sections (role aware): **Overview · Schedule & Rooms · Exam Mode · Paper · Proctors · Seating & Cards · Grades & Results**.
- Overview: pipeline strip, blockers, next action.
- Schedule & Rooms: the drawer (below) + calendar/list.
- Exam Mode: delivery mode, duration, proctoring level, kiosk policy, auto-post, results visibility, retake policy, and mode-readiness checks.
- Paper: status, revisions, deadline, approve/return.
- Proctors: per-sitting assignment board.
- Seating & Cards: existing engine.
- Grades & Results: existing.

### 7.6 Schedule drawer UX

- Header: exam title, mode badge, sitting count, conflict/unscheduled counts.
- Views: List (default) · Day/Week time grid · Room view · Proctor view.
- Sitting row: class, time (school TZ + instant), venue(s) with capacity, session, proctors with roles, status, seats/cards state, actions (edit, duplicate, cancel, proctors).
- Create/edit form: class, start/end (with timezone), venues (multi, capacity preview), proctors (multi, with availability badges), session, note. Live conflict panel grouped by severity; each conflict has "Override" when permitted. Save disabled only for non-overridable conflicts.
- Override dialog: list, mandatory reason, capability check, confirmation, and a note that it is audited.
- Auto-plan wizard: inputs → proposal cards → alternatives → select → diff → apply.
- All async previews carry a request token to discard stale responses.

---

## 8. API surface

Keep existing routes; add/extend:

| Method | Path | Purpose |
| :--- | :--- | :--- |
| POST | `/api/exams/:id/schedule/conflicts` | Extend to `{ classId, startAt, endAt, venueIds, proctors, durationMinutes }`; return conflicts with severity/overridable/checked |
| POST | `/api/exams/:id/schedule` | Accept `overrides: [{ code, reason }]`; return created sitting + remaining warnings |
| PATCH | `/api/exam-schedules/:scheduleId` | Same; optimistic lock (`version`) |
| PUT | `/api/exam-schedules/:scheduleId/proctors` | Availability + conflicts + overrides |
| POST | `/api/exams/:id/schedule/auto-plan` | Plan-level proposals (multi-class) |
| POST | `/api/exams/:id/schedule/auto-plan/apply` | `{ planId, selectedKeys, overrides, idempotencyKey }` |
| GET | `/api/schools/:schoolId/exam-schedule-board?from&to&classId&proctorId&venueId` | Board/list data with resources |
| GET | `/api/exams/:id/pipeline` | Derived lifecycle + blockers |
| GET | `/api/exams/:id/mode-readiness` | Mode requirements and missing items |
| PATCH | `/api/exams/:id/online-config` | Existing; extend validation and return readiness |
| GET | `/api/schools/:schoolId/exam-scheduling-config` / PATCH | Rest/load/override policy |
| POST | `/api/exam-schedules/:id/proctor-check-in` | Proctor check-in |
| GET | `/api/exam-schedules/:id/live-attempts` | Sitting-scoped live attempts (proctor console) |
| PATCH | `/api/exam-venues/:venueId` | Existing; accept attributes |
| GET | internal staff availability | New client contract (Staff service) |

All are tenant-scoped with `requireResourceTenant`; mutations use `SCHEDULE_WRITE_ROLES` plus capabilities.

---

## 9. Permissions

| Capability | Default roles | Used for |
| :--- | :--- | :--- |
| `action.exams.schedule.manage` | School Admin, Principal, VPI, VPA | Create/edit/cancel sittings |
| `action.exams.schedule.override` | School Admin, Principal, VPI | Override conflicts |
| `action.exams.proctor.assign` | School Admin, Principal, VPI, VPA | Assign proctors |
| `action.exams.proctor.console` | Assigned proctors + leadership | Proctor console |
| `action.exams.mode.manage` | School Admin, Principal, VPI | Exam Mode config |
| `action.exam_venues.manage` | School Admin, Principal, VPI, VPA (existing) | Venues |
| `action.exam_admission.manage` | Existing roles | Seats/cards |

Registrar scheduling is an **open question** (see §14); if approved, add REGISTRAR to schedule manage but not override by default.

---

## 10. Validation and error catalog

Zod refinements in `services/academic/src/validation/schemas.ts`:

- `startAt < endAt`; duration 1–600; venueIds ≤ 20 unique; proctor payload ≤ 50 unique; overrides ≤ 20 with code + reason 10–500 chars.
- `idempotencyKey` UUID optional.
- Optimistic-lock `version` integer optional.

Stable codes (superset of today):

```
INVALID_WINDOW, INVALID_DURATION, INVALID_RANGE,
OUTSIDE_AVAILABILITY_WINDOW, OUTSIDE_COMPONENT_WINDOW, OUTSIDE_SCHOOL_HOURS, HOLIDAY, NON_INSTRUCTIONAL_DAY,
CLASS_OVERLAP, SCHOOL_WIDE_OVERLAP, STUDENT_OVERLAP, VENUE_OVERLAP, ROOM_OVERLAP,
PROCTOR_OVERLAP, PROCTOR_TEACHING_OVERLAP, PROCTOR_REST_GAP, PROCTOR_CONSECUTIVE_LIMIT,
PROCTOR_DAILY_LOAD, PROCTOR_LEAVE, PROCTOR_LEAVE_UNVERIFIED, PROCTOR_NOT_ELIGIBLE, PROCTOR_ROLE_REQUIRED,
CAPACITY_EXCEEDED, VENUE_CAPACITY_EXCEEDED, VENUES_REQUIRED, INVALID_VENUES, INVALID_PROCTORS,
PAPER_NOT_APPROVED, MODE_REQUIREMENT_MISSING, DURATION_EXCEEDS_WINDOW, STUDENT_BACK_TO_BACK,
SCHEDULE_CONFLICT, OVERRIDE_NOT_PERMITTED, OVERRIDE_REASON_REQUIRED, STALE_SCHEDULE, SCHEDULE_RETRY,
SITTING_HAS_SEATS, SITTING_HAS_HISTORY, SITTING_AMBIGUOUS, CANCELLED_SITTING
```

Every rejection includes safe details: conflicting sitting ID, exam title, time, resource label. Never include student/finance data beyond what the actor may see.

---

## 11. Concurrency and data integrity

1. All writes run in one transaction: load overlapping context → evaluate → write sitting + venues + proctors + reservations.
2. `ExamResourceReservation` exclusion constraint (or advisory locks + retry) guarantees no overlap under concurrency.
3. Retry `P2034` up to 3 times with jitter; then return `SCHEDULE_RETRY` with a "try again" message.
4. Proctor replacement, venue replacement and time changes recompute reservations atomically (delete/reinsert within the same tx).
5. Optimistic version on `ExamSchedule` for UI edits.
6. Idempotency key table or unique `autoPlanId + selectedKeys` for auto-apply.
7. Tests spawn concurrent create requests for the same proctor/venue/class and assert exactly one succeeds.
8. Venue capacity updates reconcile or refuse when sittings/seat allocations already snapshot the old capacity; never silently leave stale seat math.

---

## 12. Testing strategy

Use the real stack (`tsx tests/*.test.ts`, Postgres where available, Playwright in `e2e/`).

### 12.1 Pure unit tests (no DB)
- `tests/exam-scheduling-rules.test.ts`: overlap boundary (adjacent ok), each conflict code, severity/overridable matrix, rest gap boundaries (exactly 15 min ok), consecutive/daily load, holiday and school-hours, unverified resource → warning, mode requirements, duplicate code dedupe.
- `tests/exam-auto-plan.test.ts`: candidate generation (weekend/holiday exclusion, timezone, duration+buffer), deterministic ordering, scoring, most-constrained-first, proctor matching fairness, venue allocation, no proposal when a hard constraint fails, plan explanation completeness, golden snapshot for a fixed school fixture.
- Extend `tests/exam-schedule.test.ts` with room↔venue normalization.

### 12.2 Service integration (test DB)
- concurrent create (same proctor / venue / class) → one success, one `SCHEDULE_CONFLICT`/retry;
- override persists the audit snapshot and is re-flagged after a proctor change;
- proctor set replacement validates availability;
- capacity per venue and aggregate;
- update with seats → `SITTING_HAS_SEATS`;
- auto-apply atomicity (inject a conflict in the middle of a batch → nothing written);
- idempotent apply;
- tenant isolation (cross-school IDs rejected).

### 12.3 API contract
- role gates per endpoint;
- validation codes;
- preview vs write parity (preview says ok then a concurrent write makes it fail with 409 and details);
- sitting-scoped live attempts and proctor check-in authorization.

### 12.4 SPA
- conflict panel severity rendering and override flow (component tests);
- stale preview discard (mock delayed responses);
- proctor draft preserves non-teacher assignees;
- auto proposals cleared when inputs change;
- edit-sitting round trip;
- mode-readiness blockers.

### 12.5 E2E (Playwright)
Happy path: create exam → paper approve → schedule with conflict → override with reason → auto-plan → assign proctors → proctor check-in → student takes online attempt in the correct sitting → proctor sees the sitting-scoped attempt → push grades.

### 12.6 Manual QA matrix
ONLINE/OFFLINE/HYBRID × (single sitting / multi-sitting / multi-class) × (no streams / Arts-Science streams) × (school-wide / class-scoped) × (holiday, back-to-back, rest, overload, leave, double-book) × (override allowed/denied) × (concurrent tabs) × timezone boundary.

### 12.7 Legacy safety
Golden tests: a school with no streams, one sitting and no proctors resolves exactly the same columns/entries/windows as before; timetable tests remain green.

---

## 13. Phased delivery

| Phase | Scope | Effort |
| :--- | :--- | :--- |
| **P0 – Correctness hotfixes** | Sitting-specific student window (M1); proctor draft filter (U4); stale preview token (U3); clear auto proposals on input change (A7); capability source (U8); preview includes proctors (S11); edit-sitting UI (U1); persist proctor warnings (M10); remove shadowed SSE route (M12); live extension/heartbeat (M16) | 1 week |
| **P1 – Rule engine v2 + override** | Pure evaluator; rest/load; timetable; holidays; leave client; room↔venue; severity/override policy + audit; DB reservations; service integration + tests | 2–3 weeks |
| **P2 – Auto-plan v2** | Candidate generation, scoring, multi-class assignment, proctor matching, venue allocation, plan preview/diff/apply, idempotency, deterministic tests | 2–3 weeks |
| **P3 – Mode & workflow integration** | Pipeline derivation, mode matrix, one mode source + school default (M13/M14), sitting-scoped attempts/console, proctor check-in, ExamDetails IA, notifications | 2 weeks |
| **P4 – Hardening** | Venue attributes, board/calendar views, performance, i18n, docs, e2e, concurrency soak | 1–2 weeks |

Total: **8–11 weeks** for one full-stack engineer; P0 can ship immediately.

Each phase must keep `tsc`, `vite build`, `inventory:check`, `i18n:check` and the touched test suites green.

---

## 14. Open product questions

1. Should **Registrar** be able to schedule sittings? Override?
2. Rest defaults (15 min gap, 2 consecutive, 3/day, 300 min/day) and whether schools can edit them.
3. Are class/student overlaps overridable, or only staff/venue?
4. For ONLINE exams, is a computer-lab venue required or recommended?
5. Can one exam have multiple sittings for the same class (streams, retakes, split cohorts)? If yes, how is a student's sitting resolved (seat allocation, stream, roster flag)? *(M1 needs this answer; the plan defaults to "block when ambiguous".)*
6. Is the legacy free-text `room` deprecated after migration, or kept for external venues?
7. Should scheduling be blocked until the paper is approved (current: warn + override) in production?
8. Do proctors need a dedicated role, or are teachers/VPI/IT staff assigned per sitting (current model)?
9. Should the exam-week planner schedule across multiple exams at once in v1?
10. What happens to an in-progress online attempt when its sitting is rescheduled or cancelled? (Proposal: block reschedule while attempts exist, or extend the attempt and audit.)
11. Is `Exam.duration` ever confirmed independently, and who owns it (exam, paper, or sitting)? The planner needs an authoritative value.
12. Proctor staffing ratios (1 per 30 students? per venue? IT support required?).
13. Should the proctor-subject-teaching fallback stay after rollout, or be removed once proctor assignments are mandatory?

---

## 15. Risks

| Risk | Mitigation |
| :--- | :--- |
| Rule engine becomes a second timetable system | Reuse `availabilityHelpers` primitives; keep exam rules in Academic; no cross-service ownership |
| Overrides become the norm | Report override rate per conflict type; default overridable set limited; audit review |
| Auto-plan produces a legally/operationally bad timetable | Hard constraints are non-negotiable; plan is advisory until apply; staff sees explanations |
| Performance on large schools | Batch queries, request cache, bounded candidate ranges (≤ 31 days), indexes |
| DB exclusion constraint unavailable | Advisory locks + retries documented; constraint is preferred |
| Concurrent SPA edit overwrites | Optimistic version + stale token |
| Mode/proctor integration drift | One sitting-centric source of truth and DTO; console reads assignments |
| Legacy schools break | Enforcement-free golden tests; all new rules behind config defaults that preserve old behavior when no proctors/venues are set |

---

## 16. Acceptance criteria

- [ ] A teacher assigned as proctor while teaching that class gets `PROCTOR_TEACHING_OVERLAP`, and can be overridden only with capability + reason, which is audited.
- [ ] A proctor with < 15 min between sittings, > 2 consecutive, or > 3 sittings/day is flagged; overrides are recorded per sitting.
- [ ] Two overlapping sittings cannot be created concurrently for the same proctor, venue, class or student (DB-enforced), verified by a concurrency test.
- [ ] A sitting on a holiday, outside school hours, or outside the availability window is flagged with the right severity.
- [ ] Room "Main Hall" and venue "Main Hall" conflict with each other.
- [ ] Preview, manual create, proctor assignment and auto-apply all return the same conflict set for the same inputs.
- [ ] Auto-plan proposes distinct, spread, explainable slots across classes with per-venue headcounts and fair proctor assignment; applying is atomic and idempotent.
- [ ] A student with two sittings can only start in their own sitting; attempts are capped by that sitting's end, and an ambiguous sitting is blocked.
- [ ] The proctor console is sitting-scoped, authorized by assignment, shows check-in and only that sitting's attempts.
- [ ] Exam Mode requirements are visible per delivery mode and block/warn in the pipeline.
- [ ] No override can bypass tenant scoping, invalid windows, or capacity.
- [ ] Legacy behavior for schools without streams/proctors/venues is unchanged (golden tests).
- [ ] All new and touched suites pass; build, inventory and i18n checks pass.

---

## 17. Plan self-audit (revision 2)

Every section was re-read against the code and against the other sections. What changed after the audit:

| # | Issue found in the plan | Correction |
| :-- | :--- | :--- |
| 1 | The reservation model used Prisma `Unsupported("tstzrange")`, which forces raw SQL for every write and cannot be read through the client. | Replaced with ordinary `startAt`/`endAt DateTime` fields and a SQL exclusion constraint over `tstzrange(startAt, endAt, '[)')`. |
| 2 | The planner assumed `Exam.duration` is authoritative, but it defaults to 60 and is documented as a placeholder. | Added an explicit rule: unconfirmed duration must be supplied by staff before proposals. |
| 3 | The plan required proctors but never defined how many or which roles. | Added a configurable staffing rule (1 per sitting/venue, 1 LEAD, 1 per N students, IT support for screen-share online sittings). |
| 4 | Venue capacity snapshots could silently go stale. | Added to data-integrity rules and tests. |
| 5 | Proctor warnings/flags were not addressed even though the console loses them on refresh. | Added M10 and a persistence requirement to §7.3. |
| 6 | Sitting resolution assumed a stream discriminator that `ExamSchedule` does not have. | Clarified the resolution order (class → seat allocation/venue → roster flag leg) and the "block when ambiguous" default; stream-based sitting remains an open question. |
| 7 | Role inconsistencies (VPA schedule vs console, SUPER_ADMIN socket) were not captured. | Added P9 and a phase-4 action. |
| 8 | The P0 phase line contained a contradictory "no-override quick wins" label. | Renamed and the override work stays in P1. |
| 9 | A late Exam Mode review found dead/divergent mode state (M13–M16) not yet captured. | Added to findings; §7.3 now includes the single-mode-source and heartbeat rules. |

Cross-section consistency checks:

- **Findings → phases:** every P0 finding appears in Phase P0; P1 findings in P1/P2; P2 findings are in P2–P4. S1/S2/S3 (rule engine + override) drive P1; A1–A4 drive P2; M1–M3 drive P0/P3; V9/V10/V11 are P4 or open questions.
- **Override policy → acceptance:** the non-overridable set (`INVALID_WINDOW`, tenant, capacity) matches the acceptance criterion "no override can bypass tenant scoping, invalid windows, or capacity". Rest/teacher/proctor overlaps are explicitly overridable, matching the product requirement.
- **Mode matrix → data model:** hybrid requires reading `ExamPaperRosterFlag.leg`; no schema change is needed for the flag itself, only for `ExamAttempt.examScheduleId`. Attempt backfill for in-progress attempts must be addressed in migration (see below).
- **Rule engine → all write paths:** create, update, proctor replacement and auto-apply are all listed as callers; preview uses the same evaluator, so preview/write parity is testable.
- **API → SPA flows:** every UI action in §7.6 has an endpoint in §8.
- **Permissions → UI:** the override dialog, proctor console, venue management and mode panel each map to a capability in §9.

Residual caveats (must be resolved in implementation, not hidden):

1. **Auto-plan quality is heuristic.** The objective weights need product sign-off; golden snapshot tests pin behavior so tuning is deliberate.
2. **The exclusion constraint needs `btree_gist`.** If the deployment cannot enable it, the fallback (advisory locks + retries) is weaker; the plan documents this rather than pretending otherwise.
3. **Staff leave is a new cross-service dependency.** Fail-closed behavior is intentional but needs an override and a clear message.
4. **`ExamAttempt.examScheduleId` backfill:** in-progress attempts may not map to a sitting. Proposal: leave them null, resolve by exam window, and never auto-attribute them; new attempts always get a sitting.
5. **Multi-sitting resolution** depends on open question 5; until answered, the system blocks ambiguous starts instead of guessing (safe default).
6. **Line numbers** were accurate at the time of review and will drift; file paths are the stable reference.

Definition of done for **this plan**: every acceptance criterion in §16 is either implemented or explicitly deferred with a product decision recorded in §14, and every P0/P1 finding has a corresponding test in §12.

---

## 18. Implementation log

Implemented in the first pass (all verified by `tsc`, the exam test group and the SPA build):

| Plan item | Code |
| :--- | :--- |
| **M1** sitting-specific student window (no union; ambiguous blocks) | `services/academic/src/lib/examSchedule.ts` `resolveStudentWindow` + `onlineExamService.startAttempt`/list + tests |
| **M12** shadowed SSE route removed | `services/academic/src/routes/onlineExamRoutes.ts` |
| **M16** proctor extension reflected in the running timer | `src/features/online-exam/TakePage.tsx` heartbeat |
| **M10** persisted proctor warnings/flags | `ExamAttempt.warningCount/flagged/flagNote`, manual SQL `2026-12-09_exam_proctor_interventions.sql`, `onlineExamService`, `ProctorPage` |
| **U1** edit-sitting UI | `src/features/exams/components/ExamScheduleModal.tsx` (`beginEdit`/`cancelEdit`/PATCH) |
| **U3** stale conflict-preview guard | same file (`previewTokenRef`) |
| **U4** proctor draft no longer drops non-teacher assignees | same file (`proctorOptions`) |
| **A7** auto proposals cleared when inputs change | same file |
| **U8** capability read from the auth store | same file |
| **S11/U5** preview accepts proctors; proctor save previews | `examScheduleConflictPreviewSchema`, `previewConflicts`, SPA `saveProctors(row)` |
| **P1 core** pure rule engine: teaching overlap, rest gap, consecutive limit, daily load, leave, holidays, school hours, severity/override summary | `services/academic/src/lib/examSchedulingRules.ts` + `tests/exam-scheduling-rules.test.ts` |
| **P1 integration** rule engine wired into every conflict evaluation | `examScheduleService.findScheduleConflicts` |
| **S3** override policy (role-gated, reason ≥ 10 chars, immutable override rows, audited on the sitting) | `ExamScheduleOverride` + manual SQL `2026-12-09_exam_schedule_overrides.sql`, `assertNoScheduleConflict`, `createForExam`/`updateFor`, controller, SPA override panel |
| **S4** room ↔ venue cross-matching | `getScheduleConflictReasons` + loader |
| **Auto Fill** bell-period candidates, weekend exclusion, one proposal per day, roster cache, holiday exclusion, proctor teaching/rest filtering | `generateExamSlotCandidates` / `spreadExamSlotProposals` in `lib/examSchedule.ts` + `proposeAutoSchedule` |
| **Holiday policy** working holidays vs national/school closures, shared by the calendar and the scheduler | `lib/holidayPolicy.ts`; provider holidays loaded via `holidayProvider` + `School.holidayEnabled/holidayTypes`; manual events: "Working Holiday" stays open, other holiday categories close |

Still open from this plan: staff-leave client, database exclusion reservations, multi-class plan-level auto-scheduling with proctor/venue matching, sitting lifecycle status, proctor console sitting scoping, mode-source consolidation, and the remaining P2 items. The plan stays the source of truth for those.

---

## Appendix A — Primary files

**Backend**
- `services/academic/src/services/examScheduleService.ts`
- `services/academic/src/lib/examSchedule.ts` (+ new `examSchedulingRules.ts`, `staffClient.ts`)
- `services/academic/src/lib/availabilityHelpers.ts`
- `services/academic/src/services/onlineExamService.ts`
- `services/academic/src/services/examService.ts`, `calendarService.ts`
- `services/academic/src/routes/{examRoutes,onlineExamRoutes,academicRoutes}.ts`
- `services/academic/src/controllers/{examController,onlineExamController}.ts`
- `services/academic/src/validation/schemas.ts`
- `services/academic/prisma/schema.prisma` + `prisma/manual/*.sql`

**SPA**
- `src/features/exams/components/{ExamScheduleModal,ScheduleExamModal,EditExamModal}.tsx`
- `src/features/exams/{api.ts,types.ts,scheduleExamValidation.ts}`
- `src/features/exam-details/{Page.tsx,components/ExamSeatingModal.tsx}`
- `src/features/online-exam/{ProctorPage.tsx,TakePage.tsx,api.ts,useExamSocket.ts}`
- `src/features/class-schedule/Page.tsx` (shared availability concepts)
- `src/store/authStore.ts`, `src/constants/navByRole.ts`, `src/App.tsx`

**Tests**
- `tests/exam-schedule.test.ts`, `tests/exam-hardening.test.ts`, `tests/schedule-exam-form.test.ts`
- new: `tests/exam-scheduling-rules.test.ts`, `tests/exam-auto-plan.test.ts`, `tests/exam-schedule-service.test.ts`, `tests/exam-schedule-contract.test.ts`
- `e2e/` Playwright exam flow
