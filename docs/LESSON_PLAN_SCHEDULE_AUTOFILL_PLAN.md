# Lesson Plan ↔ Class Schedule Integration & Auto-fill — Implementation Plan

> **Status:** Draft (plan only — no code changed)  
> **Date:** 2026-11-30  
> **Scope:** Link Teacher Lesson Plan creation to the weekly class timetable and bell periods; add safe, deterministic auto-fill for fields that can be derived from schedule, classroom, syllabus, templates, or a prior plan  
> **Non-goals:** AI-generated lesson content; auto-submit or auto-approval; generating one plan for every future class; redesigning the admin timetable grid; student-facing lesson plans  
> **Companion:** `docs/LESSON_PLANS_PLAN.md`, `docs/CLASS_SCHEDULE_PLAN.md`, `docs/CLASS_SCHEDULE_SLOT_AVAILABILITY_PLAN.md`, `docs/SYLLABUS_CALENDAR_ALIGNMENT_PLAN.md`, `docs/TEACHER_SYLLABUS_SCOPING_PLAN.md`, `docs/CURRICULUM_CLASSROOMS_PLAN.md`, `docs/I18N_PLAN.md`  
> **UI:** `/{slug}/lesson-plans` (primary) · optional quick action from `/{slug}/my-schedule`  
> **Owning services:** Academic (lesson plans, timetable, bell periods), frontend-spa (lesson-plans feature), api-gateway (existing academic routes)

---

## 0. Executive decision

The lesson plan should be a **snapshot of one scheduled teaching occurrence**, not a second copy of the timetable.

A Teacher should be able to open Lesson Plans, choose a date, see the classes they are scheduled to teach that day, and start a plan from the correct timetable slot. The plan then keeps:

- the **date** of that occurrence;
- the optional **timetable entry** that recurs weekly;
- the **bell period** and its start/end time;
- the **subject**, **grade level**, **classroom**, and **teacher** resolved from authoritative school data;
- the duration derived from the bell period;
- a denormalized label so the plan remains readable if the timetable later changes.

Auto-fill is **deterministic and reviewable**. It never invents lesson content, never silently overwrites typed work, and never auto-submits a plan.

### Locked decisions

1. **One lesson plan per linked timetable occurrence per date.** `timetableEntryId + lessonDate` is unique when the link exists.
2. **New-from-schedule opens a prefilled editor; it does not create an empty draft immediately.** Rows are only written on Save draft / Save and submit.
3. **Schedule wins for identity and timing.** When a plan is linked, the server derives period, duration, subject, classroom, grade, and teacher instead of trusting the client.
4. **Lesson plans are historical snapshots.** Deleting a timetable entry or replacing bell periods must not delete lesson plans; it removes the live link and preserves readable labels.
5. **Auto-fill fills blank fields by default.** Replacing non-empty content requires an explicit preview and confirmation.
6. **No generative AI in v1.** The feature is rule-based prefill with source labels and warnings.
7. **Bell periods are not academic terms.** All copy and API names use “bell period” / “schedule period”.

---

## 1. Current state (honest)

| Area | Current reality | Gap |
| :--- | :--- | :--- |
| `LessonPlan.schedulePeriodId` | Exists as an optional scalar reference | No `timetableEntryId`; no ownership, date, weekday, or effective-range validation |
| Lesson Plan builder | Shows an active bell schedule period picker and derives duration when a period is selected | Does not show the Teacher’s scheduled classes; does not select a timetable slot |
| Lesson Plan subject/classroom | Chosen manually in the builder; Teacher option scoping is partly client-side | Server accepts client-supplied names and IDs without checking them against the timetable |
| Timetable | `TimetableEntry` stores teacher, classroom, subject, weekday, period, and effective range | No link back to a specific lesson plan occurrence |
| Auto-fill | Local draft restore plus a small duration derivation from a chosen bell period | No server prefill; no syllabus/template/prior-plan prefill; no field-level review |
| Duplicate plans | Multiple plans can be created for the same class, date, and period | No conflict or “open existing plan” path |
| Bell period edits | Replacing periods deletes timetable entries | Linked lesson plan references can become dangling with no warning or cleanup |
| Templates / syllabus seeding | Can seed content, but not a schedule slot, date, period, or linked timetable entry | Content can be created without the correct class/period context |

The useful foundation is already present: `SchedulePeriod`, `BellSchedule`, `TimetableEntry`, `LessonPlan.schedulePeriodId`, the bell period picker, and the existing syllabus/template draft flows. This plan connects them instead of adding a parallel scheduling system.

---

## 2. Product intent and rules

### Concepts

| Concept | What it is | What it is not |
| :--- | :--- | :--- |
| **Bell period** (`SchedulePeriod`) | Reusable time slot, e.g. Period 2 = 08:50–09:35 | Not an `AcademicPeriod` (term/semester) |
| **Timetable entry** (`TimetableEntry`) | Recurring weekly class: teacher + classroom + subject + weekday + period + effective range | Not a single calendar date |
| **Lesson plan occurrence** (`LessonPlan`) | One teaching session on one date, optionally linked to a timetable entry | Not the school timetable; not a recurring entry |
| **Auto-fill** | Deterministic field suggestions with source labels | Not generated instructional content or an approval shortcut |

### Hard product rules

1. **Schedule is the source of truth for scheduled classes.** A linked plan copies schedule facts at save time.
2. **The date is the occurrence.** A timetable entry can generate many lesson-plan dates; editing one plan must not edit the timetable.
3. **Teachers plan their own classes.** A Teacher can only link a plan to a timetable entry where they are the teacher. Reviewers may view the link but do not gain timetable-edit rights from this feature.
4. **Do not silently overwrite.** Auto-fill must show what will change and respect existing text.
5. **Honest empty states.** If no schedule exists, say so and keep the manual bell-period path. If no reliable content source exists, leave content blank.
6. **No fake intelligence.** No quality score, generated “AI lesson”, or unexplained suggestion. Every prefilled field names its source.
7. **Snapshot, not live join.** Old plans remain readable when the timetable changes.
8. **Tenant and membership checks server-side.** Schedule options and prefill are scoped by school and role; do not return all entries and filter in the browser.

---

## 3. Target Teacher experience

### 3.1 New lesson on a scheduled day

```text
Lesson Plans → select date → New lesson
  → "Scheduled classes on Monday, 30 Nov"
      [P2 08:50–09:35 · Mathematics · Grade 5 · Room 5]
      [P4 10:40–11:25 · Science · Grade 5 · Lab 1]
    or "No scheduled class — start with a bell period or manually"
  → choose a scheduled class
  → builder opens prefilled:
      date, timetable link, P2, 08:50–09:35, 45 min,
      Mathematics, Grade 5, Room 5, teacher
  → Auto-fill (optional) suggests content from a chosen syllabus unit,
      template, or prior plan; Teacher reviews and applies
  → Save draft / Save and submit
```

### 3.2 Auto-fill preview

The builder has an **Auto-fill** action near the top. It opens a review panel, not a one-click blind overwrite.

The panel shows:

- **Schedule fields** that are exact and safe: period label, times, duration, subject, grade, classroom, teacher.
- **Content fields** only when a reliable source exists.
- A source badge for each field: `Schedule`, `Classroom`, `Syllabus unit`, `Template`, `Previous plan`.
- The count of blank fields that will be filled and filled fields that will be skipped.
- Warnings such as “This class already has a plan for this date,” “This date is not a school day,” or “The linked schedule entry changed.”

Actions:

- **Fill blank fields** (default).
- **Replace selected fields** (requires confirmation when any field already has content).
- **Cancel**.
- **Undo auto-fill** after applying, restoring the pre-apply form snapshot.

### 3.3 Linked plan behavior

When a plan is linked, the builder shows a compact schedule banner:

```text
Monday · P2 08:50–09:35 · Mathematics · Grade 5 · Room 5   [Change class] [Unlink]
```

- Changing the date to another occurrence with the same weekday and effective range keeps the link.
- Changing the date to a different weekday shows: “This class is scheduled on Monday. Save without the schedule link?” and requires an explicit choice.
- Unlink keeps all current field values as snapshots.
- Existing drafts for the same linked slot/date show **Open existing plan** instead of creating a duplicate.

### 3.4 My Schedule quick action (optional Phase 4)

In `My Schedule`, a Teacher can open the class for a specific date and choose **Create lesson plan** or **Open lesson plan**. The plan page remains the primary creation surface; this is only a shortcut.

---

## 4. Data model changes

### 4.1 `LessonPlan`

Add one optional scalar reference and supporting indexes.

```prisma
model LessonPlan {
  // existing fields unchanged
  /// Recurring timetable slot this plan occurrence belongs to.
  /// Snapshot fields stay denormalized; this link may be removed if the timetable changes.
  timetableEntryId String?

  @@index([schoolId, timetableEntryId, lessonDate])
  @@unique([schoolId, timetableEntryId, lessonDate])
}
```

Notes:

- `schedulePeriodId` already exists and remains the period snapshot reference.
- Do **not** add a hard database FK/cascade to `TimetableEntry`. The plan keeps historical data if the timetable is deleted. Service code clears the link instead of deleting the plan.
- The unique constraint is safe for existing rows because every current row has `timetableEntryId = NULL`; PostgreSQL allows multiple `NULL` values in a unique index.
- No `bellScheduleId` column is required for v1. The linked entry resolves the bell schedule; `periodLabel`, `durationMinutes`, and `schedulePeriodId` remain the readable snapshot.
- `LessonPlanTemplate` does not need a timetable link. Templates are reusable content, not scheduled occurrences.

### 4.2 Form and DTO changes

Add `timetableEntryId: string` to:

- `src/features/lesson-plans/types.ts` — `LessonPlan`, `LessonPlanForm`.
- `src/features/lesson-plans/utils.ts` — `emptyForm`, `formFromPlan`, `formToPayload`, `hasLessonPlanDraftContent`.
- Server create/update/duplicate payload mapping.
- Lesson Plan detail display and PDF metadata (optional but useful).

The client should never send authoritative subject/classroom names for a linked entry as the final source of truth. The server overwrites them from the timetable/classroom lookup.

### 4.3 Backfill (optional, non-destructive)

Do not guess links during the first migration. After the feature ships, run a one-time report/backfill that only links an existing plan when **all** of these match uniquely:

- same `schoolId`;
- same `teacherId`;
- timetable `dayOfWeek` equals the plan date’s ISO weekday;
- plan date is inside `effectiveFrom` / `effectiveTo`;
- same `schedulePeriodId`;
- same `classroomId` when both are set;
- exactly one timetable entry matches.

Everything else remains unlinked. The backfill must be dry-run first and report skipped/ambiguous rows.

---

## 5. API contract

All routes sit under the existing Academic routes and gateway mapping. They use the existing `authenticate`, `requireTenant`, role, and entitlement middleware.

### 5.1 Schedule options

```http
GET /api/schools/:schoolId/lesson-plans/schedule-options?date=YYYY-MM-DD
```

Who: `ACADEMIC_STAFF` (Teacher plans their own entries; reviewers may still view their own teaching slots if they teach).

Response:

```json
{
  "date": "2026-11-30",
  "dayOfWeek": 1,
  "bellSchedule": { "id": "bell-1", "name": "Default bell schedule" },
  "slots": [
    {
      "timetableEntryId": "entry-1",
      "bellScheduleId": "bell-1",
      "schedulePeriodId": "period-2",
      "periodLabel": "Period 2",
      "periodShortCode": "P2",
      "startTime": "08:50",
      "endTime": "09:35",
      "durationMinutes": 45,
      "classroomId": "room-5",
      "classroomName": "Room 5",
      "subjectId": "math-5",
      "subjectName": "Mathematics",
      "gradeLevelId": "grade-5",
      "gradeLevelName": "Grade 5",
      "teacherId": "user-1",
      "teacherName": "A. Doe",
      "existingLessonPlanId": null,
      "existingLessonPlanStatus": null
    }
  ],
  "manualPeriods": [
    { "id": "period-1", "label": "Period 1", "shortCode": "P1", "startTime": "08:00", "endTime": "08:45" }
  ],
  "warnings": []
}
```

Rules:

- Scope to the acting Teacher’s entries for new-plan creation.
- Date must be `YYYY-MM-DD`.
- Include entries effective on that date and matching that ISO weekday.
- Include the active bell schedule periods for manual fallback.
- If the date is a weekend or a non-instruction day, return warnings but do not hide the teacher’s scheduled slot. A Teacher may need to plan ahead; the UI must warn.
- If an existing plan is linked to the slot/date, include its ID/status so the UI can offer **Open existing**.
- Do not expose other teachers’ schedules to a Teacher.

### 5.2 Prefill

```http
POST /api/schools/:schoolId/lesson-plans/prefill
```

Body:

```json
{
  "lessonDate": "2026-11-30",
  "timetableEntryId": "entry-1",
  "schedulePeriodId": "period-2",
  "subjectId": "math-5",
  "gradeLevelId": "grade-5",
  "classroomId": "room-5",
  "contentSource": {
    "type": "syllabus_unit",
    "syllabusPlanId": "syllabus-1",
    "unitIndex": 2
  }
}
```

All fields except `lessonDate` are optional. `timetableEntryId` is the preferred schedule input. `contentSource` is optional and explicit; if omitted, only schedule/context and safe stable fields are returned.

Response:

```json
{
  "context": {
    "lessonDate": "2026-11-30",
    "dayOfWeek": 1,
    "timetableEntryId": "entry-1",
    "schedulePeriodId": "period-2",
    "bellScheduleId": "bell-1",
    "periodLabel": "P2 · Period 2",
    "startTime": "08:50",
    "endTime": "09:35",
    "durationMinutes": 45,
    "subjectId": "math-5",
    "subjectName": "Mathematics",
    "gradeLevelId": "grade-5",
    "gradeLevelName": "Grade 5",
    "classroomId": "room-5",
    "classroomName": "Room 5",
    "teacherId": "user-1",
    "teacherName": "A. Doe"
  },
  "fields": {
    "schedulePeriodId": { "value": "period-2", "source": "schedule", "certainty": "exact" },
    "periodLabel": { "value": "P2 · Period 2", "source": "bell_period", "certainty": "exact" },
    "durationMinutes": { "value": 45, "source": "bell_period", "certainty": "exact" },
    "subjectId": { "value": "math-5", "source": "schedule", "certainty": "exact" },
    "gradeLevelId": { "value": "grade-5", "source": "classroom", "certainty": "exact" },
    "classroomId": { "value": "room-5", "source": "schedule", "certainty": "exact" },
    "title": { "value": "Equivalent fractions", "source": "syllabus_unit", "certainty": "suggested" },
    "objectives": { "value": ["Compare unit fractions"], "source": "syllabus_unit", "certainty": "suggested" },
    "standards": { "value": "Cambridge International", "source": "syllabus", "certainty": "derived" },
    "activities": { "value": [{ "title": "Fractions sort", "minutes": 20, "description": "" }], "source": "syllabus_unit", "certainty": "suggested" },
    "materials": { "value": ["Fraction cards"], "source": "previous_plan", "certainty": "derived" }
  },
  "sources": [
    { "type": "schedule", "id": "entry-1", "label": "Mathematics · Room 5 · P2" },
    { "type": "syllabus_unit", "id": "syllabus-1:2", "label": "Equivalent fractions" },
    { "type": "previous_plan", "id": "plan-1", "label": "Previous Math lesson" }
  ],
  "warnings": [],
  "existingPlan": null
}
```

Response rules:

- `exact` fields are copied from schedule/classroom/bell data.
- `derived` fields are stable context copied from a syllabus or prior plan.
- `suggested` fields need Teacher review; they are never applied silently.
- `existingPlan` returns `{ id, title, status }` when a plan already exists for the same `timetableEntryId + lessonDate`.
- The endpoint must not write to the database.

### 5.3 Create / update

Extend the existing `POST /api/schools/:schoolId/lesson-plans` and `PATCH /api/lesson-plans/:id` bodies with `timetableEntryId`.

Server behavior:

1. Load and validate the entry.
2. Confirm `entry.schoolId === schoolId`.
3. Confirm the acting Teacher is `entry.teacherId` for a new plan.
4. Confirm `lessonDate` is an effective occurrence:
   - ISO weekday matches `entry.dayOfWeek`;
   - date is inside `effectiveFrom` / `effectiveTo`;
   - date is a valid `YYYY-MM-DD`.
5. Confirm the entry’s period belongs to the same bell schedule and school.
6. Fetch the classroom to resolve subject/grade when the entry does not carry them.
7. Overwrite these fields from authoritative data:
   `schedulePeriodId`, `periodLabel`, `durationMinutes`, `subjectId`, `subjectName`, `gradeLevelId`, `gradeLevelName`, `classroomId`, `classroomName`.
8. Preserve Teacher-authored content fields.
9. Reject a duplicate linked plan with `409 { code: "LESSON_ALREADY_PLANNED", existingPlan }`.

When only `schedulePeriodId` is supplied (no timetable entry):

- Validate the period belongs to the school.
- Derive `periodLabel` and `durationMinutes`.
- Leave classroom/subject editable.
- This is the supported path for tutoring, make-up classes, or manual unscheduled lessons.

When neither is supplied:

- Preserve the current manual behavior.
- Do not write a fake schedule link.

### 5.4 Reschedule / duplicate

`POST /api/lesson-plans/:id/reschedule`:

- If the plan is linked and the new date is still a valid occurrence of the same weekly entry, keep the link.
- If the new date is a different weekday or outside the effective range, return `409 { code: "SCHEDULE_LINK_MISMATCH" }` unless the caller explicitly sends `unlinkSchedule: true`.
- Never silently keep a link that no longer matches the date.

`POST /api/lesson-plans/:id/duplicate`:

- Resolve a matching timetable entry for the target date when the source plan was linked and exactly one entry matches.
- Otherwise clear `timetableEntryId` on the copy.
- The duplicate remains a `DRAFT`.

### 5.5 Bell period lifecycle

Extend existing schedule lifecycle responses:

- `PUT /api/bell-schedules/:id/periods` — when periods are in use, include both `entries` and `lessonPlans` counts in the `409 PERIODS_IN_USE` response.
- `DELETE /api/timetable-entries/:id` — clear `timetableEntryId` on linked plans before deleting the entry; keep plan content and denormalized labels.
- `DELETE /api/bell-schedules/:id` — same nulling behavior for plans linked to entries in that bell schedule.
- A forced period replacement may clear `schedulePeriodId` and `timetableEntryId` on affected plans, but must keep `periodLabel`, `durationMinutes`, subject, classroom, and all content.
- No schedule mutation deletes a `LessonPlan`.

---

## 6. Auto-fill contract

### 6.1 Field matrix

| Field | Can auto-fill? | Source | Behavior |
| :--- | :--- | :--- | :--- |
| `lessonDate` | Preselected | Builder date | Never overwritten by integration |
| `timetableEntryId` | Yes, exact | Selected schedule slot | Sets the occurrence link |
| `schedulePeriodId` | Yes, exact | Timetable entry or selected bell period | Server validates |
| `periodLabel` | Yes, exact | Bell period `shortCode` + `label` | Stored as snapshot |
| `durationMinutes` | Yes, exact | Bell period end − start | Overrides the 45-minute default |
| `subjectId` / `subjectName` | Yes, exact | Timetable entry, then classroom | Server authoritative when linked |
| `gradeLevelId` / `gradeLevelName` | Yes, exact | Classroom lookup | Never guessed from subject name |
| `classroomId` / `classroomName` | Yes, exact | Timetable entry | Required for linked plans |
| `teacherId` / `teacherName` | Yes, exact | Acting Teacher / timetable entry | Must match ownership |
| `title` | Suggested only | Selected syllabus unit, template, or prior plan | Not derived from schedule alone |
| `syllabusPlanId` | Yes, derived | Matching approved syllabus | Only when one clear match exists |
| `standards` | Yes, derived | Syllabus / prior plan | Stable context |
| `objectives` | Suggested | Syllabus unit, template, or prior plan | Requires source selection |
| `warmUp` | Suggested | Template or prior plan | Requires source selection |
| `activities` | Suggested | Syllabus unit, template, or prior plan | Requires source selection |
| `materials` | Derived / suggested | Syllabus, template, or prior plan | Safe stable field |
| `assessment` | Suggested | Syllabus unit, template, or prior plan | Requires source selection |
| `differentiation` | Derived | Syllabus or prior plan | Stable context |
| `homework` | Suggested | Template or prior plan | Requires source selection |
| `reflection` | Never | Teacher only | Never auto-filled |

### 6.2 Content source precedence

Auto-fill does not guess a unit from an arbitrary date. Content comes from an explicit or unambiguous source:

1. **Explicit source selected by the Teacher** — syllabus plan + unit, template, or prior plan.
2. **Prior plan for the same timetable entry** — prefer the most recent draft/approved/returned plan; copy stable fields only by default.
3. **Most recent template matching subject + grade level** — used when no prior entry plan exists.
4. **Approved syllabus matching subject + grade level** — holds `syllabusPlanId`, standards, materials, differentiation; unit-specific content requires the Teacher to choose a unit.
5. **Nothing reliable** — leave content blank and show “No content source found. Fill in the lesson yourself or choose a source.”

The review panel must list all considered sources, including sources that were rejected as ambiguous.

### 6.3 Merge rules

Pure merge function semantics:

```text
for each suggested field:
  if current field is blank:
      select it by default
  else if suggestion is exact schedule data:
      require confirmation before replacing
  else:
      leave unselected by default

Apply:
  only selected fields change
  schedule link fields are applied first
  content fields are applied after
  produce a pre-apply snapshot for Undo
```

- Arrays (`objectives`, `materials`) are replaced as a whole, never appended silently.
- Activities are replaced as structured rows, not concatenated.
- Empty suggestions are omitted from the panel.
- Applying auto-fill does not persist until Save draft / Save and submit.

### 6.4 Refresh and stale links

When the Teacher edits an existing linked plan:

- Load the current form from the plan snapshot.
- Fetch prefill only when the Teacher asks for **Refresh from schedule** or **Auto-fill**.
- If the timetable entry no longer exists or no longer matches, show a warning and allow saving the snapshot with the link removed. Do not block editing historical content.

---

## 7. Backend implementation

### 7.1 New pure helper module

Create `services/academic/src/lib/lessonSchedulePrefill.ts` with testable functions:

- `deriveScheduleContext({ entry, period, classroom })` — maps authoritative schedule data into Lesson Plan fields.
- `validateScheduleOccurrence({ lessonDate, entry })` — weekday, effective range, and format checks.
- `buildPrefillFields({ context, contentSource, previousPlan })` — returns field suggestions plus source labels.
- `mergePrefill({ current, fields, overwrite })` — optional if merge is kept server-side for contract tests.
- `resolvePeriodDuration(startTime, endTime)` — returns minutes, with a safe fallback.
- `periodDisplayLabel(period)` — canonical `shortCode · label` snapshot.

Small, pure helpers keep the rules testable without spinning up every service.

### 7.2 Service methods

Extend `lessonPlanService` or add a focused `lessonScheduleService` that imports the pure helpers:

- `listScheduleOptions(schoolId, actor, date)` — teacher-scoped timetable entries, active bell periods, existing plan IDs.
- `buildPrefill(schoolId, actor, body)` — no writes; resolves schedule context, content source, and warnings.
- `validateAndApplyScheduleLink(schoolId, actor, payload, existing?)` — shared by create, update, duplicate, and reschedule.
- `clearScheduleLinksForTimetableEntry(entryId)` — called before entry deletion.
- `clearScheduleLinksForBellSchedule(bellScheduleId)` — called before forced period replacement / bell deletion.
- `countLessonPlansForPeriods(periodIds)` — used by `replacePeriods`.

Use existing `getClassroomById`, `getClassroomsByMember`, and schedule helpers; do not duplicate the classroom client.

### 7.3 Duplicate handling

Preferred v1:

- Database unique index on `[schoolId, timetableEntryId, lessonDate]`.
- Service catches the unique violation and returns the existing plan.
- For a friendlier path, query first and return `409` with `existingPlan`.
- On the frontend, `LESSON_ALREADY_PLANNED` opens a dialog: “A plan already exists for this class on this date” → **Open existing plan** / **Cancel**.

Do not merge or overwrite an existing plan automatically.

### 7.4 Validation order

For create:

```text
auth + tenant
→ subjectId present (existing rule)
→ lessonDate present and valid
→ if timetableEntryId: load entry + period + classroom
→ ownership and effective-occurrence checks
→ duplicate check
→ derive schedule fields
→ apply teacher-authored content
→ create DRAFT
```

For update:

```text
load existing
→ ownership / editable status
→ if link changed or date changed: revalidate occurrence
→ derive schedule fields if linked
→ update editable content
```

For historical invalid links, allow content edits and preserve snapshot values; only block newly introduced invalid links.

---

## 8. Frontend implementation

### 8.1 API client

Add to `src/features/lesson-plans/api.ts`:

- `scheduleOptions(schoolId, date)`
- `prefill(schoolId, body)`

Reuse the existing `lessonPlansApi.create`, `update`, etc. Extend their payload types with `timetableEntryId`.

### 8.2 Lesson Plans page

`src/features/lesson-plans/Page.tsx`:

- When the builder opens for a new plan, request schedule options for the selected date.
- If options exist, show a **Scheduled class** picker above the builder or in the first builder section.
- If the user picks a slot, call prefill and apply exact schedule fields.
- If the user starts blank, keep the current manual path.
- Preserve the existing localStorage draft restore. If a restored draft exists and a schedule slot is chosen, keep the restored content and only fill blank schedule fields after confirmation.
- On builder date change, refresh schedule options when the date changes.
- On save, surface `LESSON_ALREADY_PLANNED` and `SCHEDULE_LINK_MISMATCH` as actionable dialogs.

### 8.3 LessonPlanBuilder

`src/features/lesson-plans/components/LessonPlanBuilder.tsx`:

Add:

- `ScheduledClassPicker` (new component).
- Linked schedule banner with **Change class** and **Unlink**.
- **Auto-fill** button with a count/source summary.
- `LessonPlanPrefillPanel` (new component or drawer) for field review.
- Optional field-level source hint after applying.
- Date-change mismatch warning.
- Disable Save until an invalid schedule link is resolved.

Keep all existing manual fields and the current bell-period fallback. Do not remove the free-text `periodLabel` support; old plans and unscheduled lessons still need it.

### 8.4 Prefill panel

Suggested component: `src/features/lesson-plans/components/LessonPlanPrefillPanel.tsx`.

Requirements:

- Group fields into **Schedule** and **Lesson content**.
- Show source badges and certainty labels.
- Checkboxes for fields; default selection follows blank-only rules.
- Show “Will fill X fields; Y already have content.”
- Show warnings and rejected sources.
- Render long activity lists in a scrollable preview, not one huge block.
- Use the existing `DetailDrawerShell` / `FeatureModalShell` patterns and Executive Slate visual language.
- Keyboard accessible: Escape closes, focus trap, buttons have labels.

### 8.5 My Schedule quick action (optional)

`src/features/class-schedule/MySchedulePage.tsx`:

- For Teachers, add **Create lesson plan** / **Open lesson plan** on a dated class occurrence.
- Pass `date`, `timetableEntryId`, and the relevant schedule context to `/lesson-plans` via route state or query parameters.
- Do not duplicate creation logic in this page.

---

## 9. Lifecycle and orphan handling

| Schedule action | Lesson Plan effect | UI |
| :--- | :--- | :--- |
| Bell period time/label edited | Existing linked plans keep their saved snapshot | Detail can show “Schedule updated since this plan was saved” (optional v1.1) |
| Timetable entry deleted | Clear `timetableEntryId`; keep period label, duration, subject, classroom, content | Plan remains readable; link badge disappears |
| Forced bell period replacement | Clear `timetableEntryId` and `schedulePeriodId`; keep denormalized label/duration | Confirm dialog lists affected lesson plan count |
| Bell schedule deleted | Clear links to its entries/periods; keep plan snapshots | Confirm dialog lists affected plans |
| Timetable entry moved to another period/day | Existing plan snapshots do not move automatically | Teacher can **Refresh from schedule** or unlink |
| Plan date changed | Revalidate link or require unlink | Actionable dialog |
| Plan duplicated | Resolve link for target date or copy without link | New draft only |

The principle is: **never delete instructional work because a timetable changed**.

---

## 10. Permissions, i18n, and accessibility

### Permissions

- `ACADEMIC_STAFF` remains the existing lesson-plan route role.
- Only the Teacher owning the timetable entry can link a new plan to it.
- Reviewers can view schedule-link data on submitted plans.
- Reviewers do not gain timetable edit rights.
- Schedule option/prefill endpoints apply tenant and visibility filters server-side.
- Entitlements remain `lesson_plans` and `schedules`; this feature does not bypass them.

### i18n

Add keys under `pages.lessonPlans.prefill` (and builder keys as needed) for:

- scheduled classes heading/empty state;
- auto-fill action, panel title, source labels;
- fill blank / replace / undo;
- duplicate-plan dialog;
- linked schedule banner;
- date mismatch / unlink warning;
- schedule changed / no content source warnings.

Add all supported locale catalogs (`en`, `fr`, `es`, `ar`, `de`, `zh-Hans`, `hi`). Do not leave hardcoded English in the new UI.

### Accessibility

- Auto-fill review is a labelled dialog/drawer with focus trap and Escape.
- Source badges have text, not color alone.
- Checkbox groups use fieldset/legend semantics.
- Date and period changes announce warnings with `role="status"` or `role="alert"`.
- Minimum 44px touch targets for row actions.

---

## 11. Phases

| Phase | Deliverable | Status |
| :--- | :--- | :--- |
| **0 — Plan** | This document; companion links; acceptance | **Done (this file)** |
| **1 — Contract + data** | Add `timetableEntryId`; form/DTO changes; pure helpers; unit tests for occurrence and merge rules | Pending |
| **2 — Backend** | Schedule-options + prefill endpoints; create/update validation; duplicate conflict; lifecycle link cleanup | Pending |
| **3 — Frontend** | Scheduled-class picker; linked banner; auto-fill panel; draft/date-change handling; i18n | Pending |
| **4 — Polish** | My Schedule quick action; optional refresh-from-schedule; backfill report; docs/status updates | Pending |

Each phase should leave the previous flow working. Do not ship a phase that makes manual unscheduled lesson plans uneditable.

---

## 12. Test plan

### 12.1 New automated tests

Add `tests/lesson-plan-schedule.test.ts` and `npm run test:lesson-plan-schedule`.

Cover pure rules:

- `deriveScheduleContext` maps period, duration, subject, grade, classroom, teacher.
- Duration calculation for normal periods and safe fallback.
- ISO weekday derivation and effective-from/to checks.
- Holiday/weekend warnings do not hide a scheduled class.
- A period-only payload derives label/duration but leaves class fields editable.
- A linked payload overrides client-supplied subject/classroom names.
- Duplicate detection for same `timetableEntryId + lessonDate`.
- Date change to same weekday keeps link; different weekday requires unlink.
- Merge: blank-only default, exact schedule replacement requires confirmation, arrays replaced not appended.
- Content source precedence and ambiguity fallback.
- Orphan cleanup preserves content and labels.

### 12.2 Existing tests to extend

- `tests/lesson-plans.test.ts`: form round-trip includes `timetableEntryId`; draft detection; payload serialization.
- `tests/class-schedule.test.ts`: period duration, weekday/effective helpers, lifecycle count helpers.
- `tests/teacher-teaching-scope.test.ts`: teacher ownership still consistent.
- Add source-contract assertions for the new API routes in the existing route/gateway tests where applicable.

### 12.3 Commands

```powershell
npm.cmd run lint
npm.cmd run test:lesson-plans
npm.cmd run test:lesson-plan-schedule
npm.cmd run test:schedules
npm.cmd run test:teacher-teaching-scope
npm.cmd run test:i18n
```

### 12.4 Manual smoke

1. Admin creates a bell schedule and a Monday P2 class for Teacher A in Room 5.
2. Teacher A opens Lesson Plans on a Monday → sees `P2 · Mathematics · Room 5`.
3. Choosing the class opens a builder with date, period, duration, subject, grade, classroom, and teacher filled.
4. Auto-fill with no content source fills schedule fields only; content stays blank.
5. Auto-fill with a syllabus unit previews content; “Fill blank” applies only selected fields; Undo restores.
6. Save draft → list/detail shows the linked schedule; refresh preserves it.
7. Create another plan for the same slot/date → blocked with Open existing.
8. Change the date to a Tuesday → mismatch dialog; save without link succeeds.
9. Admin replaces bell periods → warning includes linked lesson plan count; plans remain readable after force.
10. Admin deletes the timetable entry → plan remains, link is gone, labels remain.
11. Teacher B cannot see Teacher A’s schedule options or link to A’s entry.
12. No schedule / no syllabus / no prior plan → honest empty states; manual creation still works.

---

## 13. Acceptance criteria

### Integration

- [ ] A Teacher can create a lesson plan directly from a scheduled class for a selected date.
- [ ] The plan stores an optional `timetableEntryId` and a valid `schedulePeriodId`.
- [ ] Linked plans derive period, duration, subject, grade, classroom, and teacher from school data.
- [ ] Manual unscheduled plans and bell-period-only plans still work.
- [ ] Date/weekday/effective-range mismatch cannot silently create an invalid link.
- [ ] Duplicate linked plans for the same occurrence/date are blocked with an open-existing path.
- [ ] Existing plans remain readable after timetable deletion or bell-period replacement.
- [ ] No cross-school or cross-teacher schedule leakage.

### Auto-fill

- [ ] Auto-fill preview shows fields, sources, and warnings before applying.
- [ ] Default behavior fills blank fields only.
- [ ] Replacing non-empty fields requires explicit confirmation.
- [ ] Undo restores the pre-apply form.
- [ ] Content is never generated; ambiguous sources leave fields blank.
- [ ] `reflection` is never auto-filled.
- [ ] Auto-fill does not submit or approve the plan.

### Quality

- [ ] `npm run lint` passes.
- [ ] `test:lesson-plans`, `test:lesson-plan-schedule`, and `test:schedules` pass.
- [ ] New i18n keys exist in every supported locale.
- [ ] WCAG basics: labelled dialog, focus trap, Escape, keyboard-selectable fields, text source labels.
- [ ] Plans and docs are updated in `LESSON_PLANS_PLAN.md`, `CLASS_SCHEDULE_PLAN.md`, and the project status/change log when shipped.

---

## 14. Risks and mitigations

| Risk | Mitigation |
| :--- | :--- |
| Existing plans have no timetable link | Keep link optional; dry-run backfill only exact matches; no forced guessing |
| Duplicate constraint conflicts with old behavior | All existing links are `NULL`; unique index allows multiple nulls; service returns actionable 409 |
| Timetable changes orphan references | Clear links, preserve snapshots, never delete plans; warn with counts before destructive period changes |
| Auto-fill overwrites thoughtful work | Blank-only default, preview panel, explicit replace confirmation, Undo |
| Wrong syllabus unit suggested | Do not guess a unit; require explicit source or return ambiguity warning |
| Teacher lacks schedule data | Manual fallback with bell periods and free-text label remains first-class |
| Timezone/date drift | Continue using school-local `YYYY-MM-DD` strings; derive weekday from the date string, not browser time |
| Multiple bell schedules | Resolve through the selected timetable entry; manual fallback uses the active bell |
| Large prefill payloads | Return only non-empty suggestions; render activity previews in a scroll area |
| Low test coverage around lifecycle | Pure helper tests plus route/source contracts; manual smoke for admin period replacement/deletion |

---

## 15. Files expected to change

### Backend

- `services/academic/prisma/schema.prisma` — `timetableEntryId`, indexes, optional unique.
- `services/academic/src/lib/lessonSchedulePrefill.ts` — new pure helpers.
- `services/academic/src/services/lessonPlanService.ts` — schedule options, prefill, create/update validation, duplicate/reschedule, cleanup.
- `services/academic/src/controllers/lessonPlanController.ts` — new handlers.
- `services/academic/src/routes/academicRoutes.ts` — schedule-options and prefill routes.
- `services/academic/src/services/scheduleService.ts` — lifecycle counts/cleanup for periods and entries.
- `services/academic/src/controllers/scheduleController.ts` — lifecycle response enrichment.
- `services/academic/src/routes/scheduleRoutes.ts` — only if lifecycle payloads need route changes.

### Frontend

- `src/features/lesson-plans/types.ts` — `timetableEntryId`.
- `src/features/lesson-plans/api.ts` — schedule options + prefill.
- `src/features/lesson-plans/utils.ts` — form/payload/draft handling.
- `src/features/lesson-plans/Page.tsx` — schedule options loading, prefill flow, conflict dialogs.
- `src/features/lesson-plans/components/LessonPlanBuilder.tsx` — schedule picker/banner/auto-fill action.
- `src/features/lesson-plans/components/ScheduledClassPicker.tsx` — new.
- `src/features/lesson-plans/components/LessonPlanPrefillPanel.tsx` — new.
- `src/features/lesson-plans/components/LessonPlanDetail.tsx` — linked schedule display.
- `src/features/class-schedule/MySchedulePage.tsx` — optional quick action.
- `src/i18n/catalogs/translations.ts` and locale catalogs — new copy.

### Tests and docs

- `tests/lesson-plan-schedule.test.ts` — new pure/contract tests.
- `tests/lesson-plans.test.ts` — extend form/payload tests.
- `tests/class-schedule.test.ts` — extend schedule helper/lifecycle tests.
- `package.json` — add `test:lesson-plan-schedule` and include it in `test:unit`.
- `docs/LESSON_PLANS_PLAN.md`, `docs/CLASS_SCHEDULE_PLAN.md` — companion link/status after implementation.
- `docs/IMPLEMENTATION_STATUS.md` or project status equivalent — only if it tracks this module.

---

## 16. Deferred / not in v1

- AI-generated objectives, activities, or feedback.
- Auto-creating lesson plans for an entire week or term.
- Automatically syncing existing plan times when bell periods change.
- Substitute-teacher or cancelled-class workflow.
- Sharing the linked schedule/lesson plan to students or parents.
- Attaching the lesson plan to a Classroom MATERIAL post automatically (sharing remains explicit).
- Multiple plans for the same timetable occurrence/date.

---

## 17. Change log

### 2026-11-30 — Initial plan

- **Change:** Documented the Lesson Plan ↔ Class Schedule integration, bell-period validation, duplicate handling, lifecycle rules, and deterministic auto-fill design.  
- **Services:** Academic, api-gateway, frontend-spa.  
- **UI / API:** `/{slug}/lesson-plans`; `schedule-options`, `prefill`; linked plan badges and review panel.  
- **Status:** draft (plan only).  
- **Verify:** N/A until Phase 1.
