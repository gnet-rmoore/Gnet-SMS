# Class Schedule & Auto-Fill — Production-Readiness Plan

> **Status:** Implemented (v1) — see §17 Implementation log  
> **Date:** 2026-12-09  
> **Scope:** Bell schedules, weekly timetable entries, conflict detection, teacher rest/workload rules, Auto-fill, admin/teacher views, data integrity and audit  
> **Non-goals (this plan):** Replacing the Academic Calendar terms (`AcademicPeriod`), ad-hoc `ClassroomMeeting`, lesson-plan content generation, payroll integration, full operations room-booking (phase 4 only)  
> **Companion:** `docs/CLASS_SCHEDULE_PLAN.md`, `docs/CLASS_SCHEDULE_SLOT_AVAILABILITY_PLAN.md`, `docs/LESSON_PLAN_SCHEDULE_AUTOFILL_PLAN.md`, `docs/EXAM_SCHEDULING_AND_EXAM_MODE_INTEGRATION_PLAN.md`, `docs/ARTS_SCIENCE_STREAMS_AND_GRADEBOOK_PLAN.md`  
> **UI:** `/{slug}/schedules` (admin/Principal/VPI) · `/{slug}/my-schedule` (read-only) · School Calendar derivations  
> **Owning services:** Academic (bell schedules, timetable, conflict engine), Classroom (class membership), Identity (teachers, roles), SPA, API gateway

---

## 0. Executive summary

The class schedule feature works as an MVP but is not production-ready. Today it can:

- create bell periods and a weekly grid per classroom;
- block two entries that share a teacher **and** have overlapping period times, but only inside one bell schedule and only when the request includes `classroomId`;
- show workload warnings (back-to-back streak, overloaded day) after save;
- fill one classroom's empty cells with a **greedy, single-class** Auto-fill that has no preview, undo, backtracking, break-period awareness, or guarantee of a feasible result.

It cannot reliably answer the questions a real timetable must answer:

1. Is this teacher in two places at the same time **anywhere in the school**, including another bell schedule or another effective date range?
2. Is this class group, student or room double-booked?
3. Does this assignment leave the teacher with an impossible day (no rest, no lunch, 8 lessons in a row, too many days in a row, oversized week)?
4. Can the scheduler still find a complete feasible timetable, or has greedy filling painted itself into a corner?
5. Can an organizer deliberately override a warning, and can anyone see who overrode what and why?

This plan defines a shared constraint engine, a real Auto-fill pipeline, missing data model pieces, override semantics, UI, tests, and a phased rollout. It is written so each phase can ship independently.

**Recommended defaults (see §4.5):**

- Teacher/class double-booking is a **hard block by default**, but the organizer can override it with an explicit reason (per the product requirement).
- Rest/workload issues are **warnings** that never block, but Auto-fill must not create them when a clean alternative exists.
- Auto-fill never saves and never silently overwrites a manually edited cell.
- Every conflict is returned with a stable code, severity, affected cells, and an explanation.

---

## 1. Goals, non-goals, success metrics

### 1.1 Goals

| # | Goal |
| :-- | :--- |
| G1 | No silent double-booking of a **teacher**, **class group**, **student**, or (phase 4) **physical room**. |
| G2 | Overlaps are evaluated by real time windows **and** effective date ranges, across all bell schedules of a school. |
| G3 | Teacher rest/workload rules are configurable per school and surfaced everywhere (manual entry, save, Auto-fill, health report, teacher view). |
| G4 | The organizer can override a flagged issue deliberately, with a reason, and the override is auditable and visible. |
| G5 | Auto-fill becomes a deterministic, explainable, whole-school or per-class planner that respects hard constraints, respects curriculum demand, produces partial results with reasons, and is previewed/undoable. |
| G6 | Data integrity is enforced at the database and service layers, not only by a pre-save check in one endpoint. |
| G7 | Teacher/student/parent views show the timetable **effective today**, scoped to the viewer, with conflict markers when data is inconsistent. |
| G8 | All new behavior is covered by pure unit tests, property tests, service tests and at least one end-to-end flow. |

### 1.2 Non-goals

- Optimal mathematical scheduling (the target is "good and explainable", not a proof of global optimum).
- Generative AI for schedules.
- Payroll or attendance automation from timetable entries.
- Replacing `AcademicPeriod` (grading terms) with bell periods.
- Full facilities management; physical rooms are a phase-4 extension of `locationOverride`.

### 1.3 Success metrics

- **Zero** teacher overlaps in saved data after phase 2 (measured by a nightly integrity job and the DB exclusion constraint).
- Auto-fill for a typical school (≤ 40 class groups, ≤ 120 teachers, 8 periods × 5 days) returns a solution or a fully explained partial solution in **< 5 s**.
- 100% of save-time conflicts include a code, human message, and affected cell list.
- No regression in `npm run test:schedules`; new test count > 3× current.

---

## 2. Current implementation map (verified)

### 2.1 Frontend

| File | Responsibility |
| :--- | :--- |
| `src/features/class-schedule/Page.tsx` | Admin grid, cell modal, bell editor, copy modal, Auto-fill, health panel, PDF |
| `src/features/class-schedule/MySchedulePage.tsx` | Read-only weekly view for teacher/student/parent |
| `src/features/class-schedule/api.ts` | Bell/timetable/availability/health/suggest calls |
| `src/features/class-schedule/types.ts` | DTOs, `GRID_DAYS = [1..5]`, cell key |
| `src/features/class-schedule/access.ts` | Role/capability write check |
| `src/features/class-schedule/lib/schedulePdf.ts` | Week PDF |

### 2.2 Backend (Academic)

| File | Responsibility |
| :--- | :--- |
| `services/academic/src/services/scheduleService.ts` | Bell CRUD, `replacePeriods`, `listTimetable`, `validateTimetable`, `putTimetable`, `deleteEntry`, copy, availability, health, suggest, calendar expansion |
| `services/academic/src/lib/scheduleHelpers.ts` | `timesOverlap`, `findScheduleConflicts`, `findBellPeriodOverlaps`, effective-date helper |
| `services/academic/src/lib/availabilityHelpers.ts` | Teacher day profile, slot availability, workload warnings, occupancy, greedy `suggestAssignments` |
| `services/academic/src/controllers/scheduleController.ts` | HTTP mapping and error envelope |
| `services/academic/src/routes/scheduleRoutes.ts` | Role-gated routes |

### 2.3 Data model (`services/academic/prisma/schema.prisma`)

```text
BellSchedule   id, schoolId, schoolYearId?, name, isActive, createdById, timestamps
SchedulePeriod id, bellScheduleId, schoolId, periodNumber, label, shortCode,
               startTime "HH:mm", endTime "HH:mm", orderIndex
TimetableEntry id, schoolId, bellScheduleId, classroomId, classroomName,
               teacherId, teacherName, subjectId?, subjectName?, dayOfWeek 1–7,
               schedulePeriodId, effectiveFrom "", effectiveTo "",
               locationOverride?, createdById, timestamps
               @@unique([bellScheduleId, classroomId, dayOfWeek, schedulePeriodId, effectiveFrom])
```

### 2.4 Current conflict flow

```text
Admin grid Save
  → PUT /api/schools/:schoolId/timetable
  → scheduleService.putTimetable
      → validateTimetable
          → findScheduleConflicts(candidates)
              CLASSROOM_DOUBLE   same classroomId + same schedulePeriodId
              TEACHER_DOUBLE     same teacherId + overlapping period times
              INVALID_DAY / INVALID_TIME
      → block TEACHER_DOUBLE / CLASSROOM_DOUBLE when saving a single classroom
  → transaction: delete stale rows, unlink lesson plans, update/create rows
```

Auto-fill:

```text
Auto-fill button (one classroom)
  → POST /timetable/suggest { bellScheduleId, classroomId }
  → suggestAssignments()
      for each day, for each free period:
          computeTeacherSlotAvailability()  (uses DB entries only)
          pick highest score that passes hard filters
          append to working copy
  → frontend merges all suggestions into the draft (only empty cells)
  → organizer must Save; save re-validates
```

Health:

```text
GET /timetable/health
  → computeWorkloadWarnings (LONG_STREAK, OVERLOADED)
  → computeClassroomOccupancy
```

### 2.5 Tests today

`tests/class-schedule.test.ts` covers pure helpers only: time overlap, basic teacher/class conflicts, availability, rest gaps, workload warnings, occupancy, greedy suggestions. There are **no** service-level, API-level, DB-integrity, effective-date, cross-bell, override, or end-to-end tests.

---

## 3. Findings register

Severity: **P0** = data corruption / wrong person in two places; **P1** = production blocker for trust/auto-fill; **P2** = significant UX/consistency; **P3** = polish.

### 3.1 P0 — Integrity and correctness

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| C1 | Teacher double-booking is **not** a database constraint; it is checked only in `putTimetable` before an async transaction. Two concurrent saves or a direct API call can create it. | `TimetableEntry` has no teacher-related unique/exclusion index (`schema.prisma` 1099–1129); check at `scheduleService.ts` 682–704 | A teacher can be in two classes at once with no warning. |
| C2 | When saving a whole-school payload (`classroomId` absent), existing DB entries are **not** included in validation. | `includeExisting: Boolean(input.classroomId)` (`scheduleService.ts` 691) | New entries can collide with already saved ones. |
| C3 | Teacher overlap is checked **only inside one bell schedule**. | `validateTimetable` loads entries `where { bellScheduleId }` (`scheduleService.ts` 596–600) | Two bell schedules (e.g. different terms/cycles) can double-book a teacher. |
| C4 | Effective date ranges are **ignored** by conflict detection. | `findScheduleConflicts` never reads `effectiveFrom/To` | False positives (disjoint ranges) and false negatives (overlapping ranges across bell schedules). |
| C5 | Class double-booking only compares the **same period id**, not overlapping time windows. | `scheduleHelpers.ts` 88–95 | Two different periods that overlap in time can double-book a class. |
| C6 | **Student** double-booking is never checked. | No student conflict code exists | A student in two classes at the same time is invisible. |
| C6b | `putTimetable` replaces a classroom's entire grid; a stale client can wipe newer entries (last write wins, no version/ETag). | `scheduleService.ts` 760–853 | Concurrent organizers lose work. |
| C7 | `@@unique(..., effectiveFrom)` allows the same class/day/period twice with different effective ranges; overlapping ranges are not prevented. | `schema.prisma` 1123 | Duplicate lessons, double counting, confusing grid. |
| C8 | The grid draft is keyed by `day|period`, so duplicate rows collapse on load and the extras are deleted on save. | `entriesToDraft` (`Page.tsx` 1114–1128), `slotKey` | Silent data deletion of duplicate effective ranges. |

### 3.2 P1 — Rest, workload and Auto-fill

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| R1 | Rest rules exist only as post-save warnings; manual entry has no per-cell warning and no block. | `computeWorkloadWarnings`; health panel | Organizer only finds out after saving. |
| R2 | `teacherDayProfile` ignores the caller's preferences and always uses `DEFAULT_SCHEDULING_PREFS`. | `availabilityHelpers.ts` 95–118 | Per-school rest settings would not affect streaks. |
| R3 | Rest model is only "gap ≥ 10 min between adjacent lessons"; no lunch break, min/max weekly load, max days, arrival/departure, or fairness. | `SchedulingPrefs` 51–67 | "Almost impossible to rest" is not actually detected. |
| R4 | Auto-fill is **greedy and irreversible**: it never backtracks, so an early pick can make later slots infeasible. | `suggestAssignments` 448–555 | Incomplete or unrealistic results with no explanation. |
| R5 | Auto-fill is **single-class only** and has no curriculum demand. It fills *every* empty period instead of the required weekly periods per subject. | `Page.tsx` 323–366; no requirement model exists | Produces 40 lessons of the same subject instead of a real timetable. |
| R6 | Auto-fill works from the DB snapshot and ignores unsaved draft cells (teachers already placed in the draft). | frontend filters only occupied cells; backend loads DB entries | Suggestions can conflict with the current draft. |
| R7 | Bell periods have **no type**. Breaks, lunch, assembly and exam periods are treated as teachable slots by Auto-fill and the grid. | `SchedulePeriod` model | Lessons scheduled during lunch/break. |
| R8 | Auto-fill has **no preview, accept/reject, undo or per-day limits**; all suggestions land in the draft at once. | `Page.tsx` 343–360 | Hard to review, impossible to undo except clearing cells manually. |
| R9 | Auto-fill ignores effective dates, cross-bell entries, student conflicts, rooms and the stream/class-subject constraints beyond a subject list. | `suggestClassSchedule` 1063–1116 | Unsafe proposals. |
| R10 | `maxTeacherDayLoad` is only a suggestion filter; manual entry allows unlimited daily load. | `suggestAssignments` 507; `putTimetable` has no workload rule | Overload is easy. |
| R11 | The grid is hard-coded Mon–Fri in the frontend and health, while the backend accepts 1–7. | `GRID_DAYS = [1..5]` (`types.ts` 142), `gridDays = [1..5]` (`scheduleService.ts` 1048) | Saturday/Sunday lessons are invisible and uneditable in the grid. |
| R12 | Auto-fill has no break-aware "free period" logic and no notion of double periods/labs or subject frequency per day. | `suggestAssignments` | Low-quality timetables that ignore pedagogy. |
| R13 | Workload warnings are only computed for the active bell schedule and only after save; they are not part of the save response or the Auto-fill preview. | `getScheduleHealth` 1022–1055 | No early feedback. |

### 3.3 P2 — UX, consistency, access

| ID | Finding | Evidence | Impact |
| :-- | :--- | :--- | :--- |
| U1 | Save errors show only `conflicts[0].message` in a toast; no conflict list, no cell highlighting, no override path. | `Page.tsx` 311–317 | Organizer cannot see all problems or proceed deliberately. |
| U2 | There is no teacher-centric admin view; only the class grid and each user's My Schedule. | `Page.tsx`, `MySchedulePage.tsx` | Cannot audit one teacher's week or resolve their clashes. |
| U3 | My Schedule does not filter by effective date (shows expired/future entries) and only loads the active bell schedule. | `MySchedulePage.tsx` 57–71 | Teacher sees a misleading week. |
| U4 | "Publish" language exists, but entries are visible immediately; there is no draft/published state. | i18n `viewOnlyBanner`; no status field | No review gate before teachers/students see changes. |
| U5 | `ensureBellSchedule` is open to read roles but the service requires write to create; a read-only user gets a 404 when no bell exists. | `scheduleRoutes.ts` 39–45; `scheduleService.ts` 300–308 | Broken empty state for teachers. |
| U6 | Access is split: routes check roles, services check capabilities. A capability-only user is blocked by the route; a role-only user may pass the route and fail in the service. | `scheduleRoutes.ts` 21; `scheduleService.ts` 241–246 | Inconsistent permissions. |
| U7 | No audit trail for timetable changes beyond `createdById`/`updatedAt`; no undo. | `TimetableEntry` model | Cannot investigate "who moved my lesson". |
| U8 | Copy-to-classroom assigns the target's owner teacher to every copied period, discarding source teachers. | `scheduleService.ts` 874–908 | A departmentalized schedule becomes one teacher's overload. |
| U9 | `effectiveRangeDirty` reads only `entries[0]`, so mixed effective ranges display the first row's range. | `Page.tsx` 1144–1151 | Wrong range shown/saved. |
| U10 | `replacePeriods(force)` deletes **all** timetable entries for the bell schedule, not just changed periods; the confirm mentions entries and plans but not affected teachers/students. | `scheduleService.ts` 451–483 | Large accidental loss. |
| U11 | Many hard-coded English strings in the schedule UI (Auto-fill toasts, warnings, hints), bypassing the i18n catalogs. | `Page.tsx` 337–360, 764, etc. | Untranslated product. |
| U12 | `subjectsForClassroom` returns `[]` when a grade has no offerings while `allowedSubjectIdsForClassroom` returns `null` ("any"), so the UI and suggestions disagree. | `scheduleService.ts` 147–184 | Confusing subject options. |

### 3.4 P3 — Polish

- Bell editor does not validate times client-side; errors only after save.
- Health warnings are truncated to 8 with no "view all".
- No CSV/print of conflicts or a teacher's timetable.
- No loading distinction between "no timetable" and "no bell schedule" in some states.
- The copy modal has no preview of resulting conflicts.
- No success feedback after deleting a cell entry from the API.
- Occupancy is only shown for the selected class.

---

## 4. Target behavior: the constraint model

### 4.1 Resources and conflict identity

A timetable entry occupies:

- one **teacher**,
- one **class group** (`classroomId`),
- all **students** who are members of that class group,
- optionally one **physical room** (`locationOverride` / future `roomId`),
- one **weekday** and one **time window** (period start/end, which may differ across bell schedules),
- one **effective date range** (`effectiveFrom`/`effectiveTo`, open-ended by default).

Two entries conflict when:

```text
same weekday
AND effective ranges overlap (inclusive; empty = open)
AND time windows overlap (start < otherEnd && otherStart < end)
AND they share a resource (teacher | class | student | room)
```

This replaces the current "same period id" shortcut and works across bell schedules.

### 4.2 Hard constraints (default: block, overridable by an organizer)

| Code | Rule | Override default |
| :--- | :--- | :--- |
| `TEACHER_OVERLAP` | Same teacher, overlapping time and effective range | Yes, with reason |
| `CLASS_OVERLAP` | Same class group, overlapping time and effective range | Yes, with reason |
| `STUDENT_OVERLAP` | Same student (via class membership), overlapping time | Yes (phase 4) |
| `ROOM_OVERLAP` | Same physical room, overlapping time (phase 4) | Yes |
| `DUPLICATE_SLOT` | Same class + day + period + overlapping effective range | No (must merge/delete) |
| `INVALID_PERIOD` | Period does not belong to the bell schedule | No |
| `INVALID_DAY` | `dayOfWeek` outside 1–7 | No |
| `OUTSIDE_BELL` | Period time outside bell order / invalid HH:mm | No |
| `UNKNOWN_TEACHER` | Teacher id missing / wrong school / not TEACHER | No |
| `TEACHER_NOT_MEMBER` | Teacher is not owner/co-teacher of the class (policy choice) | Yes, if policy allows |
| `CROSS_TENANT` | Any entity from another school | No |

`DUPLICATE_SLOT` stays non-overridable because it is a write-shape error, not a pedagogical choice.

### 4.3 Soft constraints (warn only; Auto-fill avoids when possible)

| Code | Rule | Default threshold |
| :--- | :--- | :--- |
| `NO_REST_BEFORE` / `NO_REST_AFTER` | Gap to adjacent lesson < `restGapMinutes` | 10 min |
| `LONG_STREAK` | Consecutive lessons > `maxConsecutive` | 3 |
| `DAILY_OVERLOAD` | Lessons/day > `maxLessonsPerDay` | 6 |
| `WEEKLY_OVERLOAD` | Lessons/week > `maxLessonsPerWeek` | 25 |
| `NO_LUNCH_BREAK` | No free period ≥ lunch window on a day with ≥ 4 lessons | 30 min |
| `EARLY_START` / `LATE_END` | Outside teacher availability window | per teacher |
| `MANY_CONSECUTIVE_DAYS` | Consecutive teaching days > cap | 5 |
| `SUBJECT_MISMATCH` | Teacher does not own/teach the subject | - |
| `SAME_SUBJECT_STACK` | Same class subject > N in one day | 2 |
| `TOO_MANY_GAPS` | Idle windows > N or total idle > M minutes | 2 / 120 |
| `CLASS_DAILY_LOAD` | Class has > N lessons in one day | 8 |
| `UNBALANCED_LOAD` | Teacher load differs from school median by > X | 3 lessons |
| `PREFERENCE_MISS` | Teacher marked the slot unavailable / prefers another | - |

Thresholds live in a school-level profile, not constants.

### 4.4 Severity and response contract

Every finding:

```ts
type ScheduleFinding = {
  code: string;
  severity: "BLOCK" | "WARN" | "INFO";
  overrideable: boolean;
  message: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  entryIds: string[];        // entries involved (existing and/or payload)
  classroomIds: string[];
  teacherIds: string[];
  studentIds?: string[];
  details?: Record<string, unknown>; // gap minutes, streak, load, effective ranges
};
```

API responses:

- `POST /timetable/validate` → `{ ok, findings, summary: { block, warn, info } }`.
- `PUT /timetable` → on unoverridden BLOCK: `409 { code: "SCHEDULE_CONFLICTS", findings }`.
- Successful save returns `{ entries, findings, overrides }` so remaining warnings can be shown.

### 4.5 Override semantics

The product requirement is: **the scheduler flags everything, the organizer can still override**.

- The Save flow opens a **conflict drawer** listing every finding, grouped by severity and cell.
- BLOCK findings require:
  1. an explicit checkbox per finding (or "override all blocks in this save"),
  2. a free-text reason (≥ 10 chars),
  3. a confirmation that names the affected teacher/class,
  4. the `action.schedules.manage` capability (optionally a stricter `action.schedules.override` for teacher overlaps).
- Overrides are stored in `TimetableOverride` (entry id, code, `findingKey`, reason, actor, timestamp, resolved when the conflict disappears) and written to the schedule audit log. The affected entry also gets the code in `overrideCodes` so the DB exclusion constraint can allow exactly that row.
- An override applies **only to the exact finding it was given for** (`findingKey` = code + resources + day + period + effective range). If the organizer changes a teacher, period or range, the key changes and the override must be confirmed again. The API rejects overrides that do not match a finding in the evaluated set, so a client cannot pre-authorize future conflicts.
- Overridden entries keep a visible badge (`Override: teacher overlap`) in the grid and in the teacher view. They are **not** hidden from reports, health checks or exports.
- School policy controls whether hard overrides are allowed at all (`allowTimetableOverrides`, default `true` per requirement), whether a reason is required, and which roles may override teacher overlaps.
- Soft findings never block and do not need an override record; they can be acknowledged per session.

---

## 5. Data model changes (Academic schema)

All changes are additive and idempotent; production uses `db push` + manual SQL (see `EXAM_MANAGEMENT_IMPLEMENTATION_PLAN.md` for the deployment convention).

### 5.1 `SchedulePeriod`

```prisma
/// LESSON | BREAK | LUNCH | ASSEMBLY | EXAM
periodType     String  @default("LESSON")
isInstructional Boolean @default(true)
```

- Auto-fill and grid only assign LESSON/EXAM periods.
- Break/lunch periods render differently and are excluded from "free periods".
- Existing rows backfill to `LESSON/true`.

### 5.2 `TimetableEntry`

```prisma
status          String   @default("PUBLISHED") // DRAFT | PUBLISHED | ARCHIVED
version         Int      @default(1)
startMinute     Int      @default(0) // denormalized from the period, for DB constraints
endMinute       Int      @default(0)
/// Codes explicitly overridden for this row (mirrors TimetableOverride).
/// The DB exclusion constraint skips rows whose code is listed here.
overrideCodes   String[] @default([])
roomId          String?  // phase 4
updatedById     String?
```

- `startMinute`/`endMinute` are computed from `SchedulePeriod.startTime/endTime` on every write, **and** whenever a period's times change (`updatePeriod` must update dependent entries in the same transaction and re-check overlaps).
- `status` supports a review/publish gate.
- `version` is a per-row guard, but a grid save replaces many rows: the client must also send a **grid revision** (see §6.3), otherwise per-row versions do not prevent lost updates.
- `overrideCodes` is written only together with a `TimetableOverride` row and an audit record. It is what lets an organizer override a hard conflict without disabling the database guard for everyone else.

### 5.3 New tables

```prisma
model TimetableOverride {
  id               String   @id @default(uuid())
  schoolId         String
  timetableEntryId String?
  code             String
  /// Stable hash of code + resources + day + period + effective range.
  /// An override only applies while the current finding has the same key.
  findingKey       String
  reason           String
  overriddenById   String
  createdAt        DateTime @default(now())
  resolvedAt       DateTime?
  @@unique([schoolId, findingKey])
  @@index([schoolId, code])
  @@schema("academic")
}

model ScheduleAudit {
  id          String   @id @default(uuid())
  schoolId    String
  actorId     String
  action      String   // CREATE | UPDATE | DELETE | PERIOD_REPLACE | PUBLISH | OVERRIDE | FORK
  entityType  String   // TimetableEntry | BellSchedule | SchedulePeriod
  entityId    String?
  before      Json?
  after       Json?
  createdAt   DateTime @default(now())
  @@index([schoolId, createdAt])
  @@schema("academic")
}

model TeacherSchedulingProfile {
  id              String  @id @default(uuid())
  schoolId        String
  teacherId       String
  maxLessonsPerDay Int    @default(6)
  maxLessonsPerWeek Int   @default(25)
  maxConsecutive   Int    @default(3)
  minRestMinutes   Int    @default(10)
  lunchStartMinute Int    @default(720)
  lunchMinutes     Int    @default(30)
  maxConsecutiveDays Int  @default(5)
  unavailable      Json?  // [{ dayOfWeek, startMinute, endMinute }]
  updatedAt        DateTime @updatedAt
  @@unique([schoolId, teacherId])
  @@schema("academic")
}

/// Weekly demand that Auto-fill must satisfy (e.g. Math 5 periods for class A).
model ClassSubjectRequirement {
  id             String  @id @default(uuid())
  schoolId       String
  classroomId    String
  subjectId      String
  teacherId      String?
  periodsPerWeek Int
  maxPerDay      Int     @default(2)
  doublePeriods  Int     @default(0)
  preferredDays  Json?   // [1..7]
  isActive       Boolean @default(true)
  @@index([schoolId, classroomId])
  @@schema("academic")
}
```

`TeacherSchedulingProfile` is optional: defaults apply when absent. It can be edited in Settings → Grading/Schedules (admin only) or in the staff profile.

### 5.4 Database integrity

The database is the last line of defense, but it must **not** remove the organizer's ability to override. The constraint is therefore override-aware: it skips only rows that explicitly carry the overridden code.

1. **Columns and backfill** (idempotent):

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE academic."TimetableEntry" ADD COLUMN IF NOT EXISTS "startMinute" int NOT NULL DEFAULT 0;
ALTER TABLE academic."TimetableEntry" ADD COLUMN IF NOT EXISTS "endMinute"   int NOT NULL DEFAULT 0;
ALTER TABLE academic."TimetableEntry" ADD COLUMN IF NOT EXISTS "overrideCodes" text[] NOT NULL DEFAULT '{}';

-- Derive minutes from the period ("HH:mm").
UPDATE academic."TimetableEntry" e
SET "startMinute" = split_part(p."startTime", ':', 1)::int * 60 + split_part(p."startTime", ':', 2)::int,
    "endMinute"   = split_part(p."endTime",   ':', 1)::int * 60 + split_part(p."endTime",   ':', 2)::int
FROM academic."SchedulePeriod" p
WHERE p.id = e."schedulePeriodId";

ALTER TABLE academic."TimetableEntry"
  ADD CONSTRAINT timetable_valid_window CHECK ("startMinute" < "endMinute");
ALTER TABLE academic."TimetableEntry"
  ADD CONSTRAINT timetable_valid_dates
  CHECK ("effectiveFrom" = '' OR "effectiveTo" = '' OR "effectiveFrom" <= "effectiveTo");
```

2. **Override-aware exclusion constraints**:

```sql
ALTER TABLE academic."TimetableEntry"
  ADD CONSTRAINT timetable_teacher_no_overlap
  EXCLUDE USING gist (
    "schoolId"  WITH =,
    "teacherId" WITH =,
    "dayOfWeek" WITH =,
    int4range("startMinute", "endMinute", '[)') WITH &&,
    daterange(NULLIF("effectiveFrom", '')::date,
              NULLIF("effectiveTo", '')::date, '[]') WITH &&
  )
  WHERE ("status" <> 'ARCHIVED'
         AND NOT ('TEACHER_OVERLAP' = ANY ("overrideCodes")))
  DEFERRABLE INITIALLY IMMEDIATE;
```

- `::date` casts are required; `daterange(text, text)` does not exist.
- `[)` for minutes matches `start < otherEnd && otherStart < end`; `[]` for dates because `effectiveTo` is inclusive.
- `DEFERRABLE` matters: a bulk save can `SET CONSTRAINTS timetable_teacher_no_overlap DEFERRED` inside its transaction so row swaps or re-creations do not fail transiently.
- Apply the same shape for `"classroomId"` (class overlap). Room overlap is phase 4.
- An override disables the DB guard **only for that row/code**; the service still reports the conflict, the UI still badges it, and the audit records it. Two explicitly overridden rows may overlap by design.

3. **Cleanup before creating the constraint.** Exclusion constraints cannot be added `NOT VALID`, so a cleanup pass is mandatory first:

   - Group existing overlaps by resource + day + overlapping range.
   - Keep the row with the most linked lesson plans, then the newest `updatedAt`.
   - Mark the others `ARCHIVED` (never delete), unlink/keep lesson plans readable, and write an audit row.
   - Produce a CSV report for the school and a rollback list.

4. **Deployment / Prisma caveat.** `prisma db push` does not manage exclusion constraints. Keep this SQL in `services/academic/prisma/manual/`, apply it in a maintenance window, and verify the constraints exist after every schema deploy (a startup/integrity check should fail loudly if they are missing). Creating them takes a table lock; plan for a low-traffic window.

5. **Rollback**: documented `ALTER TABLE … DROP CONSTRAINT …` statements plus the archived-row report; no data is deleted.

### 5.5 Indexes

- `(schoolId, teacherId, dayOfWeek)`
- `(schoolId, classroomId, dayOfWeek)`
- `(schoolId, bellScheduleId, dayOfWeek)`
- `(schoolId, status, effectiveFrom)`

---

## 6. Constraint engine design

### 6.1 Module layout

```text
services/academic/src/lib/scheduling/
  types.ts             ScheduleFinding, ResourceKey, TimeRange, EffectiveRange
  time.ts              parse HH:mm, overlap, range overlap, gaps, streaks
  conflicts.ts         evaluateConflicts(entries, options) -> findings
  workload.ts          evaluateWorkload(entries, periods, prefs) -> findings
  override.ts          applyOverrides(findings, overrides) -> { blocking, overridden }
  solver.ts            autoSchedule(request) -> proposal
  scoring.ts           soft-score weights for solver
```

The pure engine is reused by:

- `scheduleService.validateTimetable` / `putTimetable`,
- `getSlotAvailability` (single-slot preview),
- `getScheduleHealth` (school-wide report),
- `suggestClassSchedule` / new `autoSchedule`,
- exam proctoring (`examScheduleService` already reads timetable for proctor commitments).

### 6.2 Evaluation API

```ts
evaluateSchedule({
  entries,                 // existing + payload, normalized
  periodsByBell,           // id -> period
  classroomMembers?,       // for student conflicts (lazy, batched)
  prefs,                   // school thresholds
  ignoreEntryIds?,         // entries being replaced
  effectiveRange?,         // limit to a date window
}): {
  findings: ScheduleFinding[];
  summary: { block: number; warn: number; info: number };
}
```

Normalization attaches period times and `startMinute/endMinute`; entries with the same slot and overlapping effective ranges are `DUPLICATE_SLOT`.

### 6.3 Transactional save

```text
putTimetable:
  1. acquire transaction-scoped advisory lock per school
     (pg_advisory_xact_lock(hashtextextended(schoolId, 0)))
  2. load existing entries (all bell schedules, overlapping effective range)
  3. compare the client's gridRevision with a hash of the classroom's
     current rows → 409 STALE_SCHEDULE before doing any work
  4. build candidate set = existing − replaced + payload
  5. evaluate; map each requested override to an exact current finding key;
     reject overrides that do not match a finding
  6. if unoverridden BLOCK → 409 with findings
  7. SET CONSTRAINTS timetable_*_no_overlap DEFERRED
  8. persist in batches (not one statement per row): delete/archive stale,
     update changed, create new; write overrides + audit; same transaction
  9. return saved entries + remaining findings
```

Additional requirements:

- **Grid revision, not just row version.** Add a `revision` to `BellSchedule` (or compute an ETag from the classroom's rows). A per-row `version` cannot protect a replace-all save.
- **Batching**: use `createMany`/`updateMany`/chunked `$transaction` statements; a 2,000-row school save with one statement per row will hold the lock too long.
- **Timeouts**: set `SET LOCAL statement_timeout` and `lock_timeout` for the save transaction.
- **Lock key**: `hashtextextended` avoids collisions that plain `hashtext` can produce.
- **The DB exclusion constraint is the final guard** for concurrent writers outside this service; the service still performs the full evaluation for good messages and overrides.

---

## 7. Auto-fill / auto-scheduler v2

### 7.1 Product definition

Auto-fill answers: **"Given these classes, subjects, teachers and weekly demands, propose a complete timetable that satisfies every hard rule and minimizes soft penalties."**

It is not "fill every empty cell".

### 7.2 Inputs

```ts
type AutoScheduleRequest = {
  schoolId: string;
  bellScheduleId: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  scope: { classroomIds?: string[]; teacherIds?: string[] }; // empty = whole school
  requirements?: ClassSubjectRequirementInput[]; // defaults from stored requirements
  lockedEntries?: TimetableEntryInput[];          // manual cells to keep
  options?: {
    respectRest: boolean;        // default true
    maxTeacherDayLoad?: number;
    seed?: number;               // deterministic
    nodeLimit?: number;          // reproducible cut-off (tests)
    timeBudgetMs?: number;       // default 10s (runtime cut-off)
    allowPartial: boolean;       // default true
  };
};
```

If no `ClassSubjectRequirement` rows exist, derive a default demand from the class structure: each active subject gets `ceil(totalLessonPeriods / subjectCount)` or a configurable default, and the response clearly states the assumption. The UI must let the organizer review the demand before running.

### 7.3 Output

```ts
type AutoScheduleProposal = {
  seed: number;
  solved: boolean;
  score: number;
  assignments: Array<{
    classroomId: string;
    subjectId: string;
    teacherId: string;
    dayOfWeek: number;
    schedulePeriodId: string;
    requirementId?: string;
    reasons: string[];
  }>;
  unplaced: Array<{
    classroomId: string;
    subjectId: string;
    teacherId?: string;
    remaining: number;
    reason: "NO_TEACHER" | "NO_SLOT" | "REST_LIMIT" | "TIME_BUDGET" | "LOCKED_CELLS";
    triedSlots: number;
  }>;
  metrics: {
    teacherLoad: Record<string, number>;
    maxStreak: number;
    minRestMinutes: number;
    hardViolations: 0;
    softPenalty: number;
    filledSlots: number;
  };
  findings: ScheduleFinding[]; // soft issues that remain in the proposal
};
```

### 7.4 Algorithm

Use a hybrid, deterministic pipeline:

1. **Demand expansion** – one token per required lesson (`MATH-G5-A × 5`).
2. **Domain reduction** – for each token, candidate slots = class-free ∧ teacher-free ∧ instructional period ∧ within effective range ∧ teacher availability ∧ subject/day limits.
3. **Most-constrained-first construction** – pick the token with the fewest candidates; place it in the best-scoring slot; maintain teacher/class occupancy incrementally.
4. **Bounded backtracking** – on dead ends, backtrack up to N nodes or until the time budget; use conflict-directed backjumping.
5. **Local search** – if partially filled, run min-conflicts swaps (move a lesson to another slot, swap two lessons) to improve soft score without breaking hard constraints.
6. **Deterministic seed** – a seeded PRNG so the same input returns the same proposal; the seed is returned and can be re-run.

Soft score weights (configurable):

```text
-1000  unplaced lesson
-40    rest gap violation
-25    streak over cap
-20    daily overload
-15    same subject stacked
-10    subject mismatch
-8     idle gap
-5     class daily overload
+10    teacher-subject fit
+5     preferred day
+5     balanced load
```

Hard constraints are filters, never penalties.

### 7.5 Guarantees and runtime constraints

- The solver **never** returns a proposal containing a hard conflict.
- If it cannot place everything, it returns the best partial solution plus per-token reasons.
- It respects locked/manual entries.
- It is **deterministic given the same seed and the same node/time limits**. With a wall-clock budget the cut-off point can differ between machines, so the response records `stoppedBy: "COMPLETE" | "TIME_BUDGET" | "NODE_LIMIT"` and the same seed is reproducible only for the same stopping reason. Tests must use a node limit, not a time limit.
- It respects a time budget and reports `TIME_BUDGET` instead of pretending to be complete.
- It never saves; the frontend applies the accepted subset to the draft.
- **It must not run on the HTTP event loop.** The solve runs in a `worker_threads` worker (or a BullMQ job). The endpoint either returns `202 { jobId }` for school-wide runs or a bounded synchronous result for one class, with a server-enforced maximum budget. Cancellation aborts the worker, not just the HTTP request.
- Rate-limit the endpoint; it is CPU-expensive and write-gated.
- The demand table is reviewed by the organizer before running; if requirements are derived, the response labels them as assumptions.
- Double periods are placed as adjacent pairs when `doublePeriods > 0`, and never across a break/lunch period.

### 7.6 Auto-fill UI (replaces the current one-click button)

```text
Auto-fill
  → modal
      Scope         [This class] [Whole school]
      Days          [Mon..Fri] (from bell schedule)
      Demand        table: class · subject · teacher · periods/week  (editable, prefilled)
      Keep          [x] locked/manual cells
      Options       respect rest, max daily load, seed (advanced)
      [Run]         progress + cancel
  → results
      summary: 92 placed · 3 unplaced · 0 hard conflicts · max streak 3 · min rest 10
      teacher load histogram / worst days
      suggestion table grouped by class/day with per-row checkboxes (all on by default)
      unplaced list with reasons
      soft warnings (amber)
      [Apply selected to draft] [Undo] [Close]
```

Applying only touches the draft; the existing Save flow then runs full validation.

### 7.7 Incremental / repair mode

After a manual change, offer **"Repair schedule"**: keep all cells, move only the minimum number of lessons needed to resolve new conflicts, respecting locks. This is a smaller optimization window (local search) and is much more useful than a full re-run.

---

## 8. Frontend / UX plan

### 8.1 Admin Class Schedules page

1. **Resource lens:** Class | Teacher | Room (phase 4). A teacher lens shows that teacher's week and inline conflicts.
2. **Cell badges:** red dot for BLOCK, amber for WARN, blue for override. Click opens the conflict drawer.
3. **Conflict drawer:** all findings for the current draft, grouped by day/period; each shows the code, message, affected teacher/class, and an override checkbox + reason when allowed.
4. **Save flow:** Save → validate → if BLOCK findings, drawer with "Save with overrides" (disabled until reasons are provided) or "Go back".
5. **Break/lunch styling:** non-instructional periods rendered as muted, non-clickable rows; not included in free-slot counts.
6. **Grid days from the bell schedule** (or a school setting), not hard-coded Mon–Fri.
7. **Effective range per cell:** show a small range badge when it differs from the page range; block conflicting ranges.
8. **Teacher load sidebar:** per-day load, streak, rest, weekly load; click a teacher to filter the grid.
9. **Auto-fill modal** as in §7.6.
10. **Undo:** keep a bounded stack of draft snapshots (per action: auto-fill apply, cell edit, clear day, copy) with Ctrl+Z and a visible Undo button. Undo does not touch saved data.
11. **Publish gate (phase 5):** Draft → Preview as teacher → Publish; teachers see the last published version until then.
12. **Health panel:** conflicts + workload + occupancy with filters and an "export CSV" action.

### 8.2 My Schedule

- Filter to entries effective **today** (or a selected week), across all bell schedules, with the bell schedule name per entry.
- Week navigation and a "today" button.
- Conflict banner if the viewer has overlapping entries (defensive, should be impossible after phase 2).
- Teacher view shows rest gaps and daily load subtly; student/parent view stays simple.
- Empty states distinguish "no bell schedule" from "no lessons this week".

### 8.3 Accessibility and i18n

- All strings through `t()` with catalog keys in `en` and the six complete locales.
- Keyboard grid navigation already partially exists in the cell modal; add arrow-key grid navigation and focus management in the conflict drawer.
- Do not rely on color alone for severity (icon + label).

---

## 9. Access, policy and audit

- One authority: `action.schedules.manage` with role fallback (`SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`). Route middleware and service must use the same helper.
- Optional `action.schedules.override` for hard teacher-overlap overrides; default to `manage` when absent.
- Read roles stay as today (`REGISTRAR`, `VPA`, `COUNSELOR`, `IT_ADMIN`, teacher/student/parent scoped).
- Every save writes `ScheduleAudit` with before/after for changed entries.
- Overrides write audit + `TimetableOverride` rows.
- Publish writes audit.
- A nightly integrity job (or admin "Run integrity check") reports DB-level overlaps that bypassed the app.

---

## 10. Phased delivery

### Phase 0 — Foundations and safety net (1–2 days)

- Extract the conflict engine into `lib/scheduling/*` with no behavior change.
- Add `ScheduleFinding` types and normalized entry helpers (effective ranges, minute windows).
- Add tests for both legacy behavior and the new normalization.
- Add an integrity query + cleanup report (`scripts/schedule-integrity.ts`) that lists existing teacher/class overlaps, the keep/archive recommendation, and a rollback CSV.
- Document the timezone assumption (school-local `HH:mm`) and that overnight periods are unsupported.
- **Acceptance:** existing `test:schedules` still passes; integrity report runs on a school and changes nothing.

### Phase 1 — Hard-conflict integrity and override (3–5 days)

- Cross-bell, effective-range-aware conflict evaluation for teacher and class.
- `putTimetable` always includes existing entries; transactional save with advisory lock, grid revision, batching and timeouts.
- Run the cleanup, then add `startMinute/endMinute`, `overrideCodes`, CHECK constraints and the **override-aware, deferrable** exclusion constraints. Verify the constraints exist after deploy.
- Return all findings; add override records (finding-key matched), audit, and the conflict drawer.
- `POST /timetable/validate` returns findings; `PUT /timetable` accepts `overrides` and `gridRevision`; overrides that do not match a current finding are rejected.
- Student overlap: evaluate in phase 4 (needs batched membership).
- **Acceptance:** concurrent save cannot double-book; an override is the only way to save a hard overlap and is recorded/visible; no false positive for disjoint effective ranges; the DB constraint is present after a fresh deploy.

### Phase 2 — Rest/workload rules and teacher view (3–5 days)

- `TeacherSchedulingProfile` + school defaults.
- Soft rules in the engine (rest, streak, daily/weekly load, lunch, consecutive days, subject mismatch).
- Availability and health use the same engine.
- `SchedulePeriod.periodType` (+ `isInstructional`); break/lunch rows styled and excluded from free periods and suggestions; grid days come from the bell schedule instead of hard-coded Mon–Fri.
- Cell modal shows full context and warnings; teacher lens on the admin page.
- My Schedule effective-date filtering and conflict banner.
- Add i18n catalog keys for every new string (continuous, not deferred).
- **Acceptance:** a 4-in-a-row teacher gets a warning before save; thresholds configurable; teacher view shows today only; a Saturday period can be scheduled if the bell defines it; Auto-fill never fills lunch.

### Phase 3 — Auto-scheduler v2 (5–8 days)

- `ClassSubjectRequirement` CRUD (Settings → Grading/Schedules or class page).
- Solver with demand expansion, MRV construction, bounded backtracking, local search, deterministic seed, node limit, time budget.
- Solver runs in a worker thread / job with cancellation and rate limiting.
- Proposal API + preview modal with accept/reject, unplaced reasons, metrics, undo.
- Repair mode.
- **Acceptance:** on a seeded fixture school the solver produces a hard-valid timetable; repeated runs with the same seed **and node limit** are identical; no hard conflicts in the proposal; apply → save works; the HTTP event loop stays responsive during a solve.

### Phase 4 — Student/room conflicts, publish and audit (3–5 days)

- Batched student membership conflicts.
- Optional `Room` model and `roomId`; room conflicts and availability.
- Draft/published status + preview-as-teacher + publish.
- Audit viewer and integrity job.
- **Acceptance:** a student in two classes is flagged; publishing gates visibility.

### Phase 5 — Polish and performance (2–3 days)

- i18n audit of any remaining schedule strings.
- CSV export, print of conflicts, "view all warnings".
- Bell editor validation, copy preview.
- Performance pass: incremental indexes, batched identity/classroom calls, solver benchmark.
- **Acceptance:** i18n check clean for new keys; P95 solver time within budget.

---

## 11. Testing strategy

### 11.1 Unit (pure)

- Time helpers: boundary cases (`end == start` is not overlap), invalid times, overnight (not supported; document), minute conversion.
- Effective ranges: open start/end, same day, disjoint, fully containing.
- Conflict pairs: teacher/class/student/room × overlap × day × range.
- Workload: streak exactly at cap vs over, lunch break, weekly load, unused prefs.
- Override resolution: overridden BLOCK becomes non-blocking but stays in the report.
- Solver invariants: no hard violation in output; deterministic seed; respects locks; partial reasons.

### 11.2 Property-based

Generate random schools/teachers/classes/entries and assert:

- `evaluateSchedule` never reports an overlap for a pair with disjoint ranges or times.
- If the solver places a lesson, no teacher/class has another lesson at that time.
- Applying a proposal to an empty school yields no hard conflicts.
- Same seed **and node limit** ⇒ same output.

The repo has no property-testing library; either add `fast-check` as a devDependency (preferred, it shrinks failures) or write a small seeded generator. Document the choice.

### 11.3 Service/integration

- These tests need PostgreSQL for the exclusion constraints and transactions. Use the existing Docker Postgres test setup (or a disposable schema per run); do not mock the constraints away.
- `putTimetable` with an existing conflicting entry and no `classroomId` → 409 (regression for C2).
- Two concurrent saves (simulated with a transaction barrier) → one succeeds, one retries or gets 409 (C1).
- Save with an override reason → persisted, returned, audited; the DB constraint accepts exactly that row and still rejects a second unoverridden overlap.
- A stale `gridRevision` → 409 before any writes.
- An override for a finding that no longer exists → rejected.
- Replace periods with entries → force confirm count and unlink lesson plans.
- Copy schedule → teacher assignment policy.

### 11.4 API/contract

- Schemas for validate/save/proposal responses (golden JSON).
- Error codes and HTTP statuses.

### 11.5 End-to-end (Playwright)

- Admin creates bell, grid, gets a conflict, overrides it, saves, teacher sees the entry.
- Auto-fill preview → reject one row → apply → undo.
- Teacher My Schedule shows only effective entries.
- Two bell schedules: teacher conflict still caught.

### 11.6 Performance

- Fixture: 40 classes, 120 teachers, 8 periods, 5 days, 2000 existing entries.
- `evaluateSchedule` < 300 ms; solver < 5 s; `putTimetable` < 1 s.
- Track in a benchmark test with a generous CI threshold.

### 11.7 Regression matrix

Run `npm run test:schedules` plus the gradebook/exam suites affected by shared helpers (`test:gradebook`, `test:exam-hardening`, `test:lesson-plans`).

---

## 12. Acceptance checklist (production-ready definition)

- [ ] No way to save a teacher or class overlap without an explicit, recorded override.
- [ ] Overlaps across bell schedules and effective ranges are detected.
- [ ] DB constraints prevent unmarked overlaps from concurrent writers / direct API calls (marked overrides remain possible and audited).
- [ ] Rest/workload warnings are shown before save, configurable, and never silently ignored by Auto-fill.
- [ ] Auto-fill produces a preview with per-row accept/reject, reasons, unplaced list, metrics, undo, and never saves.
- [ ] Auto-fill respects breaks/lunch, effective dates, locks, curriculum demand and all hard constraints.
- [ ] Teacher view shows the effective week and flags inconsistencies.
- [ ] Every schedule change and override is audited.
- [ ] All new strings are translated or explicitly listed as pending.
- [ ] Unit, property, service, API, e2e and performance tests pass.
- [ ] `docs/CLASS_SCHEDULE_PLAN.md` and `CLASS_SCHEDULE_SLOT_AVAILABILITY_PLAN.md` are marked superseded/extended by this plan.

---

## 13. Risks and open decisions

| # | Decision / risk | Recommendation |
| :-- | :--- | :--- |
| 1 | Block or warn on teacher overlap by default | Block with override (matches the requirement and prevents silent harm) |
| 2 | Student conflicts require classroom membership | Phase 4; batch membership calls and cache per request |
| 3 | DB exclusion constraints need denormalized minutes | Add `startMinute/endMinute`, rebuild on period edits in one transaction |
| 4 | Effective ranges as strings vs dates | Keep strings for the API, use `daterange` in SQL; validate format |
| 5 | Curriculum demand source | `ClassSubjectRequirement` first; later derive from syllabus if available |
| 6 | Solver complexity / performance | Bounded time, MRV + local search; benchmark on the fixture school |
| 7 | Multiple bell schedules in the UI | Add a bell schedule selector; default to active |
| 8 | Publish semantics | Default to current immediate behavior until phase 4, then gate |
| 9 | Overrides policy | School setting; default allow with reason; stricter capability for teacher overlap |
| 10 | Timezone | Period times are school-local `HH:mm`; keep that and document it; never mix with UTC |
| 11 | DB exclusion constraint would block the required override | Use `overrideCodes` in the constraint predicate; never disable the guard globally |
| 12 | Historical/inactive bell schedules with open effective ranges cause false conflicts | Backfill effective ranges from the bell's school year; evaluate only overlapping ranges; show the bell year in findings |
| 13 | A school-wide solve can block the Node event loop | Worker thread / BullMQ job, server-enforced budget, cancellation, rate limit |
| 14 | Determinism with a wall-clock budget | Record `stoppedBy`; tests use a node limit, not time |
| 15 | `prisma db push` may not own the exclusion constraints | Keep SQL in `prisma/manual/`, re-apply/verify after deploy, fail the integrity check if missing |
| 16 | Cleaning existing overlaps may archive real lessons | Keep/archive report first, never delete, keep lesson plans readable, audited rollback list |
| 17 | Per-entry effective ranges vs one timetable per class | Define the grid range selector and enforce no overlapping ranges per slot; consider timetable versions if this gets complex |
| 18 | Integration tests need a real Postgres | Use the existing Docker test DB or a disposable schema; mock only pure logic |

---

## 14. Appendix A — Conflict code catalog

```text
Hard/block:
TEACHER_OVERLAP, CLASS_OVERLAP, STUDENT_OVERLAP, ROOM_OVERLAP,
DUPLICATE_SLOT, INVALID_DAY, INVALID_PERIOD, OUTSIDE_BELL,
UNKNOWN_TEACHER, TEACHER_NOT_MEMBER, CROSS_TENANT

Soft/warn:
NO_REST_BEFORE, NO_REST_AFTER, LONG_STREAK, DAILY_OVERLOAD,
WEEKLY_OVERLOAD, NO_LUNCH_BREAK, EARLY_START, LATE_END,
MANY_CONSECUTIVE_DAYS, SUBJECT_MISMATCH, SAME_SUBJECT_STACK,
TOO_MANY_GAPS, CLASS_DAILY_LOAD, UNBALANCED_LOAD, PREFERENCE_MISS
```

## 15. Appendix B — Target API sketch

```http
GET  /api/schools/:schoolId/timetable?bellScheduleId=&classroomId=&teacherId=&studentId=&from=&to=
POST /api/schools/:schoolId/timetable/validate
     { bellScheduleId, entries, includeExisting, ignoreEntryIds, effectiveRange }
     -> { ok, findings, summary }

PUT  /api/schools/:schoolId/timetable
     { bellScheduleId, classroomId?, effectiveFrom?, effectiveTo?,
       entries, gridRevision,
       overrides: [{ code, findingKey, reason }] }
     -> { entries, findings, overrides } | 409 SCHEDULE_CONFLICTS | 409 STALE_SCHEDULE

GET  /api/schools/:schoolId/timetable/availability?...
     -> { teachers: [...], freePeriodIds, subjectsForClass, findings }

GET  /api/schools/:schoolId/timetable/health?bellScheduleId=&from=&to=
     -> { findings, workload, occupancy, summary }

POST /api/schools/:schoolId/timetable/auto-schedule
     AutoScheduleRequest
     -> 200 AutoScheduleProposal (class scope)
      | 202 { jobId } (school scope; poll GET /timetable/jobs/:jobId)

POST /api/schools/:schoolId/timetable/repair
     { bellScheduleId, lockedEntryIds, options } -> AutoScheduleProposal

POST /api/schools/:schoolId/timetable/publish
     { bellScheduleId, gridRevision } -> { publishedAt, gridRevision }

GET  /api/schools/:schoolId/timetable/audit?entityType=&entityId=
```

## 16. Appendix C — Files expected to change

```text
services/academic/prisma/schema.prisma
services/academic/prisma/manual/<date>_schedule_integrity.sql
services/academic/src/lib/scheduleHelpers.ts            (kept, wrapped)
services/academic/src/lib/availabilityHelpers.ts        (refactored into scheduling/)
services/academic/src/lib/scheduling/*                  (new)
services/academic/src/services/scheduleService.ts
services/academic/src/controllers/scheduleController.ts
services/academic/src/routes/scheduleRoutes.ts
services/academic/src/services/examScheduleService.ts  (consume shared conflict types)
src/features/class-schedule/Page.tsx
src/features/class-schedule/MySchedulePage.tsx
src/features/class-schedule/api.ts
src/features/class-schedule/types.ts
src/features/class-schedule/access.ts
src/features/class-schedule/lib/schedulePdf.ts
src/features/settings/components/GradingSettingsTab.tsx (teacher profiles / policy) or a new Schedules settings tab
tests/class-schedule.test.ts
tests/class-schedule-service.test.ts                    (new)
tests/class-schedule-solver.test.ts                     (new)
e2e/schedules.spec.ts                                  (new)
```

---

## 17. Implementation log (2026-12-09)

### Shipped

| Phase | What landed | Key files |
| :-- | :--- | :--- |
| 0 | Shared constraint engine (time/effective ranges, conflicts, workload, overrides), legacy helper wrappers, conflict/workload/solver tests | `services/academic/src/lib/scheduling/*`, `tests/class-schedule-conflicts.test.ts` |
| 1 | Cross-bell + effective-range conflicts, override-aware deferrable DB constraints (manual SQL), transactional save with advisory lock/grid revision/audit, conflict + override drawer | `scheduleService.ts`, `2026-12-09_class_schedule_integrity.sql`, `class-schedule/Page.tsx` |
| 2 | Bell period types, teaching days, per-teacher scheduling limits (+ settings modal), rest/workload findings in availability and health, teacher lens, My Schedule effective-date filtering and week navigation | `scheduleService.ts`, `MySchedulePage.tsx`, `GradingSettingsTab`-adjacent limits UI in `Page.tsx` |
| 3 | Demand-driven solver (MRV + bounded backtracking + deterministic seed + node/time limits), Auto-fill preview/accept/undo into draft, and Repair preview (moves conflicting lessons, scoped to one class) | `lib/scheduling/solver.ts`, `tests/class-schedule-solver.test.ts` |
| 4 | Student overlap, room overlap from `locationOverride`, publish endpoint + button, schedule audit log + history viewer | `scheduleService.ts`, `Page.tsx` |
| 5 | CSV export of findings, show-all warnings, bell-editor validation, occupied-cell safeguards | `Page.tsx` |

### Deliberately deferred (documented, not silently skipped)

- **Worker-thread isolation** for very large solves: the solver is bounded by node/time limits and the endpoint is write-gated; moving it to a worker/BullMQ job is a deployment hardening step.
- **Full demand editor / persisted `ClassSubjectRequirement` CRUD UI**: the API accepts explicit requirements and derives demand when omitted; the modal currently shows the derived demand note.
- **Complete i18n of every new schedule string**: new strings use English defaults until translated (the existing catalog keys are used where available).
- **Physical `Room` entity**: room conflicts use the existing `locationOverride` text; a first-class room model remains optional.

### Verification

- `tsc --noEmit` (SPA) passes.
- `tests/class-schedule.test.ts`, `tests/class-schedule-conflicts.test.ts`, `tests/class-schedule-solver.test.ts` pass.
- `vite build` passes.
- The academic service's own `tsc` still reports pre-existing unrelated errors (stale generated Prisma client, missing `date-holidays` types); the changed schedule files add no new errors.
